"""Windows capture and recognition worker. The WASAPI callback and PCM conversion
adapt jt-live-whisper's _WasapiLoopbackStream and _resample_pcm (Apache-2.0).
Only finalized text is emitted. Both capture streams stay open while ASR runs.
"""
import argparse
import base64
import collections
import json
import os
import queue
import re
import sys
import threading
import time
import wave
import zipfile
from pathlib import Path
from xml.etree import ElementTree

sys.stdout.reconfigure(encoding="utf-8")
out_lock = threading.Lock()
asr_clock = threading.local()


def emit(kind, **data):
    with out_lock:
        print(json.dumps(dict(type=kind, **data), ensure_ascii=False), flush=True)


def document(path):
    if path.stat().st_size > 20_000_000:
        raise ValueError("文件超過 20 MB")
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        from pypdf import PdfReader
        text = "\n".join(page.extract_text() or "" for page in PdfReader(path).pages)
    elif suffix == ".html":
        import importlib.util
        spec = importlib.util.spec_from_file_location("desk_web_document", Path(__file__).with_name("web_document.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        text = module.extract_html(path.read_bytes())
    elif suffix == ".docx":
        with zipfile.ZipFile(path) as z:
            if z.getinfo("word/document.xml").file_size > 20_000_000:
                raise ValueError("文件內容過大")
            root = ElementTree.fromstring(z.read("word/document.xml"))
        ns = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        text = "\n".join("".join(t.text or "" for t in p.iter(ns+"t")) for p in root.iter(ns+"p"))
    else:
        text = path.read_text(encoding="utf-8-sig")
    if not text.strip() or len(text) > 100_000:
        raise ValueError("請提供含可讀文字且低於十萬字元的文件")
    emit("document", text=text)


def devices(pa, api):
    host = pa.get_host_api_info_by_type(api.paWASAPI)
    options = [d for d in (pa.get_device_info_by_index(i) for i in range(pa.get_device_count()))
               if d["hostApi"] == host["index"] and d["maxInputChannels"] > 0]
    return options


def repetitive_transcript(text):
    # Reject decoder loops, not ordinary hesitation or emphasis. Do not silently
    # turn an unreliable hypothesis into something the candidate supposedly said.
    compact = re.sub(r"[\W_]+", "", text, flags=re.UNICODE).lower()
    if len(compact) < 24:
        return False
    for width in range(1, min(60, len(compact)//5)+1):
        for start in range(len(compact)-width*5+1):
            unit = compact[start:start+width]
            count = 1
            while compact.startswith(unit, start+count*width):
                count += 1
            if count >= (8 if width == 1 else 5) and count*width >= len(compact)*.65:
                return True
    return False


def stable_mixed_clause(text, alternative, metadata, cut, last, restore_prefix):
    """Accept a stable cross-script boundary only when the streaming tokens align to the recorded pause."""
    if not metadata or metadata["stable_ms"]<250:
        return None
    tokens,times,scores=(metadata[k] for k in ("tokens","times","scores"))
    if not tokens or len(times)!=len(tokens) or len(scores)!=len(tokens):return None
    match=re.fullmatch(r"([\u3400-\u9fff，、。\s]+)\s+([a-z][a-z' -]+)",alternative.strip(),re.I)
    if not match:return None
    pivot=next((i for i,t in enumerate(tokens) if re.search("[a-z]",t,re.I)),len(tokens))
    if not 0<pivot<len(tokens) or not cut-.25<=times[pivot]<=cut+.65:return None
    prefix,english=match[1].strip(),match[2].strip().lower()
    if restore_prefix:
        words=re.findall("[a-z]+",text.lower())
        tail=english.split()
        if len(tail)<2 or words[-len(tail):]!=tail or min(scores[:pivot])< -1.15:return None
        return prefix+" "+text
    if re.sub(r"[^\u3400-\u9fff]","",prefix)!=re.sub(r"[^\u3400-\u9fff]","",text):return None
    if not re.match(r"^(?:how|what|where|when|why|which) (?:did|do|does|can|could|would|will|is|was|are|were|should|have|many|much) ",english):return None
    if len(english.split())<5 or re.search(r"\b(?:and|or|the|to|of|a|with|for|because|if)$",english):return None
    if min(scores[pivot:])< -2 or sum(scores[pivot:])/len(scores[pivot:])< -1.10 or last-times[-1]>.70:return None
    return text+" "+english.capitalize()+"?"


def recover_question_tail(model, pcm, text, alternative, metadata=None):
    """Check a plausible language switch against a separate decode of the actual audio."""
    import numpy as np
    han=r"[\u3400-\u9fff]"
    en_ask=r"\b(?:how|what|who|when|why|where|which|can|could|would|will|do|did|does|is|are|was|were|have|tell me|describe|explain|walk me through)\b"
    confirmation=re.match(r"^((?:(?:我想|先|再)?確認一下|我確認一下|是這樣嗎)[，,。\s]*)so you\b",alternative,re.I)
    reported=r"^(?:my (?:manager|colleague)|the (?:customer|client)) (?:asked|said)\b"
    zh_ask=r"怎麼|怎么|為什麼|为什么|為何|如何|多少|什麼|什么|誰|谁|哪[種个個]|[嗎吗呢]"
    english=set(re.findall(r"[a-z]{3,}",alternative.lower()))-{"the","and","you","are","how","what","was","did","for","with","your"}
    chinese={word[i:i+2] for word in re.findall(han+"{2,}",alternative) for i in range(len(word)-1)}
    primary_zh=bool(re.search(han,text))
    english_question=bool(re.search(en_ask,text,re.I))
    english_opener=bool(re.search(r"(?:i (?:want|wanted) to (?:know|ask) is|my question is|let me rephrase(?: the question)?)\W*$",text,re.I))
    restore_prefix=not primary_zh and not english_opener and english_question and bool(chinese)
    if primary_zh and not english_question and not re.search(zh_ask,text) and (english or len(text.strip())<=26):
        language="en";anchors=english
    elif restore_prefix or (not primary_zh and not english_question and chinese):
        language="zh";anchors=chinese
    elif not primary_zh and english_opener:
        language="zh";anchors=chinese
    else:
        return text
    frames=np.asarray(pcm[:len(pcm)//160*160]).reshape(-1,160)
    voiced=np.flatnonzero(np.mean(frames**2,axis=1)>=.003**2)
    if len(voiced)<50:return text
    first,last=int(voiced[0]),int(voiced[-1])
    # Trim the tail at a real pause, avoiding an arbitrary mid-word cut.
    pauses=[(b-a, a,b) for a,b in zip(voiced,voiced[1:]) if b-a>=7 and
            first+(last-first)*.2 <= b <= first+(last-first)*.75 and 60<=last-b<=650]
    if not pauses:return text
    # A comma inside the first clause can outlast the actual switch. Try the
    # last two viable boundaries and require an independently supported match.
    for _,a,b in reversed(pauses[-2:]):
        cut=int((a+b)//2)*160
        fast=stable_mixed_clause(text,alternative,metadata,cut/16000,last/100,restore_prefix)
        if fast:return fast
        clip=pcm[:cut] if restore_prefix else pcm[cut:(last+8)*160]
        parts,info=model.transcribe(clip,language=language if anchors and not restore_prefix else None,
                                    beam_size=1,best_of=1,temperature=0.,condition_on_previous_text=False,
                                    without_timestamps=True,max_new_tokens=90)
        acoustic=not anchors or restore_prefix
        if acoustic and (info.language!=language or info.language_probability<.72):continue
        clause="".join(p.text for p in parts if p.no_speech_prob<.6 and p.avg_logprob>(-.75 if acoustic else -1.)).strip()
        if not clause or repetitive_transcript(clause):continue
        if restore_prefix:
            if any(pair in clause for pair in anchors):
                return clause+" "+text
        elif language=="en":
            words=set(re.findall(r"[a-z]+",clause.lower()))
            # A declarative confirmation can sound like a statement in isolation.
            # Require a confirmation lead and agreement between both decoders on
            # the entire English clause before using it as an interviewer question.
            if confirmation and re.match(r"^so you\b",clause,re.I):
                heard=re.findall(r"[a-z]+",clause.lower())
                streamed=re.findall(r"[a-z]+",alternative[confirmation.end(1):].lower())
                if len(heard)>=5 and heard==streamed:
                    return confirmation.group(1).strip()+" "+clause.rstrip(".?!")+"?"
            if re.match(reported,clause,re.I) and (acoustic or len(words&english)>=2):
                return text+" "+clause
            if re.match(en_ask,clause,re.I) and (not anchors or words&anchors):
                return text+" "+clause
        elif re.search(zh_ask,clause) and (not anchors or any(pair in clause for pair in anchors)):
            return text+" "+clause
    return text


def verified_mixed_question(model, pcm, alternative, metadata, convert):
    """Verify a complete English tail at its recorded switch before decoding the whole mixed clip."""
    import numpy as np
    if not metadata or metadata["stable_ms"] < 250:
        return None
    match = re.fullmatch(r"(?P<lead>(?:(?:我想|先|再)?確認一下|我確認一下|是這樣嗎|(?:等一下)?我改問|回到做法|換個角度|最後想確認|我想了解))(?P<extra>[\u3400-\u9fff]{0,2})[，,。\s]+(?P<tail>[a-z][a-z' -]+)", alternative.strip(), re.I)
    if not match:
        return None
    lead=match["lead"]
    correction=lead.endswith("我改問")
    if match["extra"] and not correction:
        return None
    expected = match["tail"].lower().split()
    if len(expected) < (3 if correction else 5) or expected[-1] in {"the","to","if","because","and","or","of","with"}:
        return None
    tokens, times, scores = (metadata[k] for k in ("tokens","times","scores"))
    pivot = next((i for i,t in enumerate(tokens) if re.search("[a-z]",t,re.I)),0)
    lead_end=len(lead)-1
    if not pivot or len(tokens)!=len(times) or len(tokens)!=len(scores) or lead_end>=pivot:
        return None
    if convert("".join(tokens[:lead_end+1]).strip())!=lead:
        return None
    if not correction and (min(scores[:pivot]) < -2 or sum(scores[:pivot])/pivot < -1.15):
        return None
    frames = pcm[:len(pcm)//160*160].reshape(-1,160)
    voiced = np.flatnonzero(np.mean(frames**2,axis=1)>=.003**2)
    pauses = [(abs(a/100-times[lead_end]),(a+b)//2) for a,b in zip(voiced,voiced[1:]) if b-a>=7
              and times[lead_end]-.12 <= a/100 <= times[lead_end]+.45 and b/100 <= times[lead_end+1]+.25]
    if not pauses or voiced[-1]/100-times[-1]>.70:
        return None
    cut = min(pauses)[1]*160
    def decode(audio,lang):
        parts,_=model.transcribe(audio,language=lang,beam_size=1,best_of=1,temperature=0.,
            condition_on_previous_text=False,without_timestamps=True,max_new_tokens=90)
        parts=list(parts)
        if not parts or any(p.avg_logprob < -.75 or p.no_speech_prob >= .6 for p in parts):
            return ""
        return "".join(p.text for p in parts).strip()
    if correction and re.sub(r"[\W_]+","",convert(decode(pcm[:cut],"zh")))!=lead:
        return None
    clause = decode(pcm[cut:(voiced[-1]+9)*160],"en")
    words = re.sub(r"[,.?!]"," ",clause.lower()).split()
    # A correction may include a named topic BEFORE the streaming recognizer's
    # final question. Keep the entire acoustically decoded tail, including that topic.
    if not words or (words!=expected and not (correction and words[-len(expected):]==expected
            and re.fullmatch(r"(?:going back to|regarding) (?:the )?[a-z][a-z -]{0,40}", " ".join(words[:-len(expected)])))):
        return None
    if words[:2]==["so","you"] and ("確認" in lead or lead=="是這樣嗎"):
        return lead+" "+clause.rstrip(".?!")+"?"
    if not re.search(r"\b(?:who|what|how|when|where|why)\b",clause,re.I):
        return None
    return lead+" "+clause


def transcriber(model_path, langs, live=False, compact_live=True):
    from faster_whisper import WhisperModel
    from opencc import OpenCC
    convert = OpenCC("s2twp").convert
    threads=min(3 if live else 8, os.cpu_count() or 2)
    mode=threading.local()
    class LiveWhisperModel(WhisperModel):
        def encode(self, features):
            # faster-whisper pads every request to 30 seconds of mel frames.
            # CTranslate2 accepts shorter encodings. Keep all actual features
            # plus a second of silence and an eight-second minimum context.
            if getattr(mode,"compact",False) and features.ndim==2:
                import numpy as np
                cols=np.flatnonzero(np.any(features!=0,axis=0))
                if len(cols):
                    width=max(800,(int(cols[-1])+102)//2*2)
                    features=features[...,:width]
            return super().encode(features)

    model_class=LiveWhisperModel if live and compact_live else WhisperModel
    model = model_class(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=threads, num_workers=2 if live else 1, local_files_only=True)

    def recognize(role, pcm, start_ms, alternative="", caption_tokens=None):
        lang = langs[role]
        # The independent bilingual streaming decoder can supply a language
        # hint for clean, monolingual speech. Keep auto on mixed or short text.
        if live and lang=="auto" and alternative:
            han=sum("\u3400" <= c <= "\u9fff" for c in alternative)
            latin=re.findall(r"[A-Za-z]+", alternative)
            if han>=5 and not latin: lang="zh"
            elif len(latin)>=4 and not han: lang="en"
        decode = {"beam_size": 1, "best_of": 1, "temperature": 0.0, "without_timestamps":True,
                  "max_new_tokens": min(256, max(48, round(len(pcm)/16000*18)))} if live else {"beam_size": 3}
        is_question_track=live and role in ("interviewer","unknown")
        modes=(True,False) if is_question_track and compact_live else (False,)
        for compact in modes:
            mode.compact=compact
            try:
                if compact and lang=="auto" and role=="interviewer":
                    text=verified_mixed_question(model,pcm,alternative,caption_tokens,convert)
                    if text:
                        # The question itself is English; translate it for the Chinese lane.
                        output_language="en"
                        break
                parts, info = model.transcribe(pcm, language=None if lang == "auto" else lang, **decode,
                                               condition_on_previous_text=False, vad_filter=live,
                                               vad_parameters={"min_silence_duration_ms": 300, "speech_pad_ms": 150} if live else None,
                                               hotwords=alternative[:180] if sum("\u3400" <= c <= "\u9fff" for c in alternative) > len(alternative)/2 else None)
                parts=list(parts)
                output_language=info.language
            except (RuntimeError,ValueError):
                if mode.compact:continue
                raise
            text="".join(p.text for p in parts).strip()
            if mode.compact and (not text or repetitive_transcript(text) or any(getattr(p,"avg_logprob",0)<-.92 for p in parts)):
                continue
            if is_question_track and text:
                try:
                    text=recover_question_tail(model,pcm,convert(text),convert(alternative),caption_tokens)
                except Exception:
                    if mode.compact:continue
                    emit("warning",role=role,ms=start_ms,message="部分混語問題待確認 / Check the mixed-language question.")
            if mode.compact and re.search(r"[\u3400-\u9fff]",text) and not re.search("[a-z]",text,re.I) and re.search(r"[a-z]{3,}\s+[a-z]{2,}",alternative,re.I):
                continue
            break
        if repetitive_transcript(text):
            emit("warning", role=role, ms=start_ms, message="偵測到不可靠的重複辨識，這段未列為實答。請確認麥克風並重說。 / Repetitive recognition rejected; check the microphone and repeat.")
            emit("gap", role=role, ms=start_ms, endMs=start_ms+round(len(pcm)/16), reason="repetitive_asr")
            return
        if text:
            # Windowed RMS matches the capture gate. Keep the actual trailing
            # silence out of the question endpoint used in latency reports.
            end_ms=start_ms+round(len(pcm)/16)
            if live:
                import numpy as np
                frames=np.asarray(pcm[:len(pcm)//160*160]).reshape(-1,160)
                voiced=np.flatnonzero(np.mean(frames**2,axis=1)>=.003**2)
                if len(voiced):end_ms=start_ms+int(voiced[-1]+1)*10
            timing={}
            started=getattr(asr_clock,"started",None)
            if started is not None:
                timing={"queueMs":round((started-asr_clock.enqueued)*1000),"decodeMs":round((time.monotonic()-started)*1000)}
            emit("segment", role=role, ms=start_ms, endMs=end_ms, lang=output_language, alternative=alternative,**timing,
                 text=convert(text) if output_language == "zh" else text)
        else:
            emit("clipEmpty", role=role, ms=start_ms, endMs=start_ms+round(len(pcm)/16))
    return recognize


def to_16k(x, rate):
    import numpy as np
    if rate == 16000:
        return x
    size = max(1, round(len(x) * 16000 / rate))
    return np.interp(np.arange(size) * rate / 16000, np.arange(len(x)), x).astype(np.float32)

def realtime_pcm(x, rate, ms):
    import numpy as np
    if rate != 24000:
        count = max(1, round(len(x) * 24000 / rate))
        x = np.interp(np.arange(count) * rate / 24000, np.arange(len(x)), x)
    pcm = np.clip(x * 32768, -32768, 32767).astype("<i2").tobytes()
    emit("pcm", role="interviewer", ms=ms, pcm=base64.b64encode(pcm).decode("ascii"))


def realtime_fixture(args, recognize):
    """Pace the packaged WAVs on distinct source tracks using their meeting offsets."""
    import numpy as np
    fixture = Path(args.fixture)
    clips = []
    for row in json.loads(fixture.read_text("utf-8-sig")):
        with wave.open(str(fixture.parent / row["file"]), "rb") as wav:
            if wav.getsampwidth() != 2:
                raise ValueError("Fixture must be PCM16")
            raw = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32)
            samples = to_16k(raw.reshape(-1,wav.getnchannels()).mean(axis=1) / 32768, wav.getframerate())
        start = round(row["ms"] / 50)
        clips.append((start, start + (len(samples)+799)//800, samples, row))
    jobs = queue.Queue()
    stop = threading.Event()
    def worker():
        while True:
            job = jobs.get()
            if job is None:
                return
            try:
                recognize(*job)
            except Exception as exc:
                emit("warning",message="辨識失敗："+str(exc))
    def listen_stop():
        # The fixture can end before Desk closes stdin; avoid holding a buffered
        # reader lock during CPython shutdown on natural EOF of the WAV list.
        os.read(sys.stdin.fileno(), 1)
        stop.set()
    threading.Thread(target=listen_stop,daemon=True).start()
    asr = threading.Thread(target=worker)
    asr.start()
    try:
        origin = time.monotonic()
        active = {}
        last_voice = {}
        emit("ready")
        for frame in range(max(end for _,end,_,_ in clips)+25):
            if stop.wait(max(0, origin+frame*.05-time.monotonic())):
                break
            tracks = {role:np.zeros(800,np.float32) for role in ("interviewer","candidate")}
            for start,end,samples,row in clips:
                if start<=frame<end:
                    offset=(frame-start)*800
                    window=samples[offset:offset+800]
                    tracks[row["role"]][:len(window)] += window
                if frame==end:
                    jobs.put((row["role"], samples, row["ms"]))
                    emit("clip",durationMs=round(len(samples)/16))
            for role,block in tracks.items():
                if np.mean(block*block)>=.003**2:
                    last_voice[role]=frame
                speaking=frame-last_voice.get(role,-10)<3
                if active.get(role,False)!=speaking:
                    active[role]=speaking
                    emit("speechActivity",role=role,active=speaking,ms=50*frame)
            realtime_pcm(tracks["interviewer"],16000,frame*50)
    finally:
        jobs.put(None)
        asr.join()


def wav_test(args, recognize):
    import numpy as np
    for row in json.loads(Path(args.fixture).read_text(encoding="utf-8-sig")):
        with wave.open(str(Path(args.fixture).parent / row["file"]), "rb") as wav:
            if wav.getsampwidth() != 2:
                raise ValueError("Fixture must be PCM16")
            pcm = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype("float32") / 32768
            pcm = pcm.reshape(-1, wav.getnchannels()).mean(axis=1)
            recognize(row["role"], to_16k(pcm, wav.getframerate()), row["ms"])
            emit("clip",durationMs=round(1000*wav.getnframes()/wav.getframerate()))


class Utterance:
    def __init__(self, rate):
        self.rate = rate
        self.prefix = collections.deque(maxlen=4)
        self.frames = []
        self.silence = 0
        self.count = 0
        self.start = 0

    def push(self, x, loud, ms):
        if not self.frames:
            if not loud:
                self.prefix.append(x)
                return
            self.frames = list(self.prefix)
            self.prefix.clear()
            self.count = sum(len(a) for a in self.frames)
            self.start = max(0, ms - round(1000*self.count/self.rate))
        self.frames.append(x)
        self.count += len(x)
        self.silence = 0 if loud else self.silence + len(x)
        if self.silence >= self.rate * .55 or self.count >= self.rate * 13:
            return self.flush()

    def flush(self):
        import numpy as np
        packet = None
        if self.frames and self.count - self.silence >= self.rate * .16:
            packet = (to_16k(np.concatenate(self.frames), self.rate), self.start)
        self.frames = []
        self.count = self.silence = 0
        return packet


def capture(args, pa, api, recognize, on_ready=None, shared=None):
    import numpy as np
    captions=None
    if getattr(args,"model",None):
        try:
            import importlib.util
            spec=importlib.util.spec_from_file_location("desk_streaming",Path(__file__).with_name("streaming.py"))
            module=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            captions=module.CaptionStream(args.model.parent/"stream-zh-en")
        except Exception as exc:
            emit("warning",message="Live preview unavailable: "+str(exc))
    if not shared and args.loop < 0:
        args.loop = pa.get_default_wasapi_loopback()["index"]
    if args.mic < 0:
        args.mic = pa.get_host_api_info_by_type(api.paWASAPI)["defaultInputDevice"]
    stop = threading.Event()
    panel = bool(shared and getattr(args, "panel", False))
    panel_voices = (shared[1]["interviewer"],) if panel and "interviewer" in shared[1] else ()
    # EOF also stops acquisition when the desktop exits.
    def wait_stop():
        nonlocal panel_voices
        try:
            while True:
                line = sys.stdin.readline()
                if not isinstance(line, str) or not line.strip() or not shared:
                    break
                command = json.loads(line)
                if "confirmInterviewer" in command:
                    if panel:
                        if len(panel_voices) < 4:
                            panel_voices += (command["confirmInterviewer"],)
                    else:
                        shared[1].setdefault("interviewer", command["confirmInterviewer"])
        finally:
            stop.set()
    threading.Thread(target=wait_stop, daemon=True).start()
    origin = time.monotonic()
    streams, segments = [], {}
    packets = queue.Queue(maxsize=800)
    # Candidate ASR must never hold up interviewer ASR on two separate devices.
    queues = {role:queue.Queue(maxsize=4) for role in (["candidate"] if shared else ["candidate","interviewer"])}
    dropped = {}
    drop_lock = threading.Lock()
    last_packet, outage, restart_at = {}, {}, {}
    devices_by_role = {}
    def gap_role(role):
        return "unknown" if shared else role
    def finish_gap(role, end):
        started = outage.pop(role)
        emit("gap",role=gap_role(role),ms=started,endMs=max(started,end),reason="device_disconnect")
    def health(now):
        # Inspect each callback even if the other device keeps the queue busy.
        with drop_lock:
            heartbeats = dict(last_packet)
        for role, stream in devices_by_role.items():
            last = heartbeats.get(role,0)
            try:
                active = stream.is_active()
            except Exception:
                active = False
            label = "共用麥克風 / Shared microphone" if shared else ("系統音訊 / System audio" if role=="interviewer" else "麥克風 / Microphone")
            if active and now-last<1200:
                if role in outage and last>outage[role]:
                    finish_gap(role,last)
                    emit("warning",role=gap_role(role),ms=last,message=label+" 已恢復 / Signal restored")
                continue
            if role not in outage:
                outage[role]=last
                segment=segments[role]
                if segment.frames:
                    emit("clipEmpty",role=gap_role(role),ms=segment.start,endMs=last)
                    emit("gap",role=gap_role(role),ms=segment.start,endMs=last,reason="incomplete_audio")
                segments[role]=Utterance(segment.rate)
                if captions and (shared or role=="interviewer"):
                    captions.reset()
                last_voice.pop(role,None)
                if speaking.pop(role,False):
                    emit("speechActivity",role=gap_role(role),active=False,ms=last)
                emit("warning",role=gap_role(role),ms=last,message=label+" 未收到音訊 / No audio packets")
            if not active and now>=restart_at.get(role,0):
                restart_at[role]=now+2000
                try:
                    stream.start_stream()
                except Exception:
                    pass  # Keep monitoring this device while the other continues.
    def run_asr(jobs):
        while True:
            job = jobs.get()
            if job is None:
                return
            asr_clock.enqueued,item=job
            asr_clock.started=time.monotonic()
            try:
                if shared:
                    _, pcm, ms, alternative, *meta = item
                    matcher, refs = shared
                    proposal = None
                    if panel:
                        role, proposal = matcher.panel_turn(pcm, refs["candidate"], panel_voices)
                    elif "interviewer" in refs:
                        role = matcher.role(pcm, refs)
                    else:
                        role, proposal = matcher.compare_with_me(pcm, refs["candidate"])
                    if proposal is not None:
                        emit("voiceProposal", ms=ms, vector=proposal)
                    if role=="unknown":
                        emit("reviewAudio",role=role,ms=ms,rate=16000,
                             pcm=base64.b64encode((np.clip(pcm,-1,1)*32767).astype("<i2").tobytes()).decode("ascii"))
                    recognize(role, pcm, ms, alternative,*meta)
                else:
                    recognize(*item)
            except Exception as exc:
                role, pcm, ms, *_ = item
                emit("gap", role="unknown" if shared else role, ms=ms, endMs=ms+round(len(pcm)/16), reason="asr_failed")
                emit("warning", message="辨識失敗：" + str(exc))
    threads = [threading.Thread(target=run_asr,args=(jobs,)) for jobs in queues.values()]
    for thread in threads:
        thread.start()
    def enqueue(role, utterance, alternative="", caption_tokens=None):
        if utterance is not None:
            jobs = queues[role]
            item=(role,*utterance,alternative)
            if caption_tokens:item+= (caption_tokens,)
            job=(time.monotonic(),item)
            try:
                jobs.put_nowait(job)
            except queue.Full:
                # Keep acquisition current instead of processing minutes of old
                # audio. Surface the loss; never pretend the transcript is complete.
                try:
                    _,discarded = jobs.get_nowait()
                    lost_role, pcm, ms, *_ = discarded
                    emit("gap", role="unknown" if shared else lost_role, ms=ms, endMs=ms+round(len(pcm)/16), reason="asr_backlog")
                except queue.Empty:
                    pass
                jobs.put_nowait(job)
                emit("warning", message="辨識跟不上收音，已略過最舊的待辨識片段；請核對逐字稿。 / Recognition backlog: oldest pending audio skipped.")
    def build_stream(role, idx):
        d = pa.get_device_info_by_index(idx)
        if bool(d.get("isLoopbackDevice")) != (role == "interviewer"):
            raise ValueError("請為對方選系統音源，為自己選錄音裝置")
        channels, rate = int(d["maxInputChannels"]), int(d["defaultSampleRate"])
        segments[role] = Utterance(rate)
        def callback(data, frames, timing, status):
            ms = max(0, round((time.monotonic()-origin-frames/rate)*1000))
            with drop_lock:
                last_packet[role]=ms+round(frames*1000/rate)
            lost = bool(status)
            try:
                packets.put_nowait((role, data, channels, ms))
            except queue.Full:
                lost = True
            if lost:
                with drop_lock:
                    first, _ = dropped.get(role, (ms, ms))
                    dropped[role] = (first, ms+round(frames*1000/rate))
            return None, api.paContinue
        return pa.open(format=api.paFloat32, channels=channels, rate=rate, input=True,
                       input_device_index=idx, frames_per_buffer=max(160,rate//20),
                       start=False, stream_callback=callback)
    try:
        for role, idx in ([("candidate", args.mic)] if shared else [("interviewer", args.loop), ("candidate", args.mic)]):
            devices_by_role[role]=build_stream(role, idx)
            streams.append(devices_by_role[role])
        for stream in streams:
            stream.start_stream()
        emit("ready", ms=round((time.monotonic()-origin)*1000))
        if on_ready:
            on_ready(stop)
        last_meter = {}
        last_voice = {}
        speaking = {}
        next_health=0
        while True:
            now=round((time.monotonic()-origin)*1000)
            if not stop.is_set() and now>=next_health:
                health(now)
                next_health=now+200
            if stop.is_set():
                for stream in streams:
                    if stream.is_active():
                        stream.stop_stream()
                if packets.empty():
                    break
            try:
                role, data, channels, ms = packets.get(timeout=.2)
            except queue.Empty:
                continue
            with drop_lock:
                losses = list(dropped.items())
                dropped.clear()
            for lost_role, (first, end) in losses:
                emit("gap", role="unknown" if shared else lost_role, ms=first, endMs=end, reason="audio_buffer")
            block = np.frombuffer(data, np.float32).reshape(-1, channels)
            if role == "candidate" and channels > 1:
                # Array microphones can expose channels with opposite phase.
                x = block[:, int(np.argmax(np.mean(block * block, axis=0)))]
            else:
                x = block.mean(axis=1)
            rms = float(np.sqrt(np.mean(x*x)))
            loud = rms >= .003
            if loud:
                last_voice[role] = ms
            active = ms-last_voice.get(role,-1000) < 150
            if active != speaking.get(role,False):
                speaking[role] = active
                emit("speechActivity",role="unknown" if shared else role,active=active,ms=ms)
            if getattr(args,"realtime",False) and role=="interviewer":
                realtime_pcm(x, segments[role].rate, ms)
            if ms-last_meter.get(role,-1000) >= 400:
                emit("level", role=role, rms=round(rms,5))
                last_meter[role] = ms
            segment=segments[role]
            was_active=bool(segment.frames)
            packet=segment.push(x,loud,ms)
            if not was_active and segment.frames:
                emit("clipPending", role="unknown" if shared else role, ms=segment.start)
            elif was_active and not segment.frames and packet is None:
                emit("clipEmpty", role="unknown" if shared else role, ms=segment.start, endMs=ms)
            alternative=""
            caption_tokens=None
            if captions and (role=="interviewer" or shared) and (was_active or segment.frames):
                try:
                    audio=x if was_active else np.concatenate(segment.frames)
                    value=captions.push(to_16k(audio,segment.rate))
                    if value and not shared:
                        emit("partial",role=role,ms=segment.start,text=value)
                    if packet:
                        alternative=captions.text
                        if alternative:caption_tokens=captions.final_tokens()
                        if alternative and not shared:
                            emit("captionEnd",role=role,ms=packet[1],text=alternative)
                        captions.reset()
                except Exception as exc:
                    emit("warning",message="Live preview unavailable: "+str(exc))
                    captions=None
            enqueue(role, packet, alternative,caption_tokens)
    finally:
        for role in list(outage):
            finish_gap(role,round((time.monotonic()-origin)*1000))
        for stream in streams:
            stream.close()
        for role, segment in segments.items():
            enqueue(role, segment.flush(), captions.text if captions and (shared or role=="interviewer") else "")
        for jobs in queues.values():
            jobs.put(None)
        for thread in threads:
            thread.join()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["devices","document","live","fixture","probe","transcribe","voiceSample"])
    p.add_argument("--panel", action="store_true")
    p.add_argument("--shared", action="store_true")
    p.add_argument("--path", type=Path)
    p.add_argument("--model", type=Path)
    p.add_argument("--fixture")
    p.add_argument("--mic", type=int, default=-1)
    p.add_argument("--loop", type=int, default=-1)
    p.add_argument("--them", choices=["en","zh","auto"], default="en")
    p.add_argument("--realtime", action="store_true")
    p.add_argument("--me", choices=["en","zh","auto"], default="zh")
    args = p.parse_args()
    if args.mode == "document":
        return document(args.path)
    if args.mode == "transcribe":
        from faster_whisper.audio import decode_audio
        pcm = decode_audio(str(args.path), sampling_rate=16000)
        if not 0 < len(pcm) <= 16000 * 130:
            raise ValueError("Recording must be between 0 and 130 seconds.")
        recognize = transcriber(args.model, {"candidate": args.me})
        recognize("candidate", pcm, 0)
        emit("clip", durationMs=round(len(pcm) / 16))
        return
    import pyaudiowpatch as api
    if args.mode == "devices":
        with api.PyAudio() as pa:
            emit("devices", items=[dict(index=d["index"],name=d["name"],loop=bool(d.get("isLoopbackDevice")))
                                   for d in devices(pa,api)])
        return
    shared = None
    if args.shared or args.mode == "voiceSample":
        import importlib.util
        spec = importlib.util.spec_from_file_location("speaker_roles", Path(__file__).with_name("speaker_roles.py"))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        matcher = module.VoiceMatcher(args.model.parent/"speaker"/"resnet34.onnx")
        if args.mode == "voiceSample":
            import numpy as np
            with api.PyAudio() as pa:
                idx = args.mic if args.mic >= 0 else pa.get_host_api_info_by_type(api.paWASAPI)["defaultInputDevice"]
                device = pa.get_device_info_by_index(idx)
                if device.get("isLoopbackDevice"):
                    raise ValueError("Select a microphone")
                hz, channels = int(device["defaultSampleRate"]), int(device["maxInputChannels"])
                stream = pa.open(format=api.paFloat32, channels=channels, rate=hz, input=True, input_device_index=idx)
                try:
                    emit("sampleReady")
                    raw = stream.read(hz*5, exception_on_overflow=False)
                finally:
                    stream.close()
                samples = np.frombuffer(raw, np.float32).reshape(-1,channels)
                audio = samples[:,np.argmax(np.mean(samples**2,axis=0))]
                emit("voiceSample", vector=matcher.enroll(to_16k(audio,hz)))
            return
        refs = json.loads(sys.stdin.readline())
        shared = matcher, refs
    recognize = transcriber(args.model, {"interviewer":args.them,"candidate":args.me,"unknown":"auto"}, live=args.mode=="live")
    if args.mode == "fixture":
        if args.realtime:
            return realtime_fixture(args, recognize)
        return wav_test(args, recognize)
    with api.PyAudio() as pa:
        if args.mode != "probe":
            return capture(args, pa, api, recognize, shared=shared)
        def start_probe(stop):
            def play_and_prompt():
                try:
                    import numpy as np
                    chosen = args.loop
                    host = pa.get_host_api_info_by_type(api.paWASAPI)
                    for i in range(pa.get_device_count()):
                        d = pa.get_device_info_by_index(i)
                        if d["hostApi"] != host["index"] or not d["maxOutputChannels"]:
                            continue
                        paired = pa.get_wasapi_loopback_analogue_by_dict(d)
                        if paired and paired["index"] == chosen:
                            break
                    else:
                        raise ValueError("找不到配對的播放裝置")
                    with wave.open(str(args.path),"rb") as w:
                        y=np.frombuffer(w.readframes(w.getnframes()),"<i2").astype(np.float32)/32768
                        src=w.getframerate()
                    hz=int(d["defaultSampleRate"])
                    y=np.interp(np.arange(round(len(y)*hz/src))*src/hz,np.arange(len(y)),y).astype(np.float32)
                    channels=int(d["maxOutputChannels"])
                    out=pa.open(format=api.paFloat32,channels=channels,rate=hz,output=True,output_device_index=i)
                    try:
                        out.write(np.repeat(y[:,None],channels,axis=1).tobytes())
                    finally:
                        out.stop_stream()
                        out.close()
                    emit("prompt",message="現在請說：我使用相同的影片，測試每一個階段的速度。說完稍停兩秒。")
                    stop.wait(35)
                except Exception as exc:
                    emit("warning",message=str(exc))
                finally:
                    stop.set()
            threading.Thread(target=play_and_prompt,daemon=True).start()
        capture(args, pa, api, recognize,start_probe)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        emit("error", message=str(exc))
        sys.exit(1)
