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


def recover_question_tail(model, pcm, text, alternative):
    """Recover a missing second-language clause only with independent acoustic and lexical evidence."""
    import numpy as np
    opener = text.strip().rstrip(" ,，.。?？…").lower()
    if re.search(r"(?:想(?:了解|確認|知道|問)的是|我想問|請問|关于|關於)$", opener):
        language = "en"
        anchors = set(re.findall(r"[a-z]{3,}", alternative.lower())) - {"the","and","you","are","how","what","was","did","for","with","your"}
    elif re.search(r"(?:what i (?:want|wanted) to (?:know|ask) is|my question is|let me rephrase(?: the question)?)$", opener):
        language = "zh"
        anchors = {pair for word in re.findall(r"[\u3400-\u9fff]{2,}",alternative) for pair in (word[i:i+2] for i in range(len(word)-1))}
    else:
        return text
    if not anchors:
        return text
    frames=np.asarray(pcm[:len(pcm)//160*160]).reshape(-1,160)
    voiced=np.flatnonzero(np.mean(frames**2,axis=1)>=.003**2)
    if len(voiced)<50:return text
    first,last=int(voiced[0]),int(voiced[-1])
    # Trim the tail at a real pause, avoiding an arbitrary mid-word cut.
    pauses=[(b-a, a,b) for a,b in zip(voiced,voiced[1:]) if b-a>=7 and
            first+(last-first)*.2 <= b <= first+(last-first)*.75 and 60<=last-b<=650]
    if not pauses:return text
    _,a,b=max(pauses)
    suffix=pcm[int((a+b)//2)*160:(last+8)*160]
    parts,_=model.transcribe(suffix,language=language,beam_size=1,best_of=1,temperature=0.,
                             condition_on_previous_text=False,without_timestamps=True,max_new_tokens=90)
    reliable=[p.text for p in parts if p.no_speech_prob<.6 and p.avg_logprob> -1.]
    clause="".join(reliable).strip()
    if not clause or repetitive_transcript(clause):return text
    if language=="en":
        words=set(re.findall(r"[a-z]+",clause.lower()))
        confirmed=bool(words&anchors) and re.match(r"^(?:how|what|who|when|why|where|which|can|could|do|did|would|tell me|describe)\b",clause,re.I)
    else:
        confirmed=any(pair in clause for pair in anchors) and re.search(r"怎麼|怎么|為什麼|为什么|如何|多少|什麼|什么|誰|谁|[嗎吗呢]",clause)
    return text+" "+clause if confirmed else text


def transcriber(model_path, langs, live=False):
    from faster_whisper import WhisperModel
    from opencc import OpenCC
    convert = OpenCC("s2twp").convert
    threads=min(4 if live else 8, os.cpu_count() or 2)
    model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=threads, num_workers=2 if live else 1, local_files_only=True)

    def recognize(role, pcm, start_ms, alternative=""):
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
        parts, info = model.transcribe(pcm, language=None if lang == "auto" else lang, **decode,
                                       condition_on_previous_text=False, vad_filter=live,
                                       vad_parameters={"min_silence_duration_ms": 300, "speech_pad_ms": 150} if live else None,
                                       hotwords=alternative[:180] if sum("\u3400" <= c <= "\u9fff" for c in alternative) > len(alternative)/2 else None)
        text = "".join(p.text for p in parts).strip()
        if live and role=="interviewer" and alternative and text:
            try:
                text=recover_question_tail(model,pcm,convert(text),convert(alternative))
            except Exception:
                # A failed optional decode must not discard the primary transcript.
                emit("warning",role=role,ms=start_ms,message="部分混語問題待確認 / Check the mixed-language question.")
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
            emit("segment", role=role, ms=start_ms, endMs=end_ms, lang=info.language, alternative=alternative,
                 text=convert(text) if info.language == "zh" else text)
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
    if getattr(args,"model",None) and not on_ready and not shared:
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
    # EOF also stops acquisition when the desktop exits.
    def wait_stop():
        sys.stdin.readline()
        stop.set()
    threading.Thread(target=wait_stop, daemon=True).start()
    origin = time.monotonic()
    streams, segments = [], {}
    packets = queue.Queue(maxsize=800)
    # Candidate ASR must never hold up interviewer ASR on two separate devices.
    queues = {role:queue.Queue(maxsize=4) for role in (["candidate"] if shared else ["candidate","interviewer"])}
    dropped = {}
    drop_lock = threading.Lock()
    def run_asr(jobs):
        while True:
            item = jobs.get()
            if item is None:
                return
            try:
                if shared:
                    _, pcm, ms, alternative = item
                    matcher, refs = shared
                    role = matcher.role(pcm, refs)
                    recognize(role, pcm, ms, alternative)
                else:
                    recognize(*item)
            except Exception as exc:
                role, pcm, ms, _ = item
                emit("gap", role="unknown" if shared else role, ms=ms, endMs=ms+round(len(pcm)/16), reason="asr_failed")
                emit("warning", message="辨識失敗：" + str(exc))
    threads = [threading.Thread(target=run_asr,args=(jobs,)) for jobs in queues.values()]
    for thread in threads:
        thread.start()
    def enqueue(role, utterance, alternative=""):
        if utterance is not None:
            jobs = queues[role]
            try:
                jobs.put_nowait((role, *utterance, alternative))
            except queue.Full:
                # Keep acquisition current instead of processing minutes of old
                # audio. Surface the loss; never pretend the transcript is complete.
                try:
                    lost_role, pcm, ms, _ = jobs.get_nowait()
                    emit("gap", role="unknown" if shared else lost_role, ms=ms, endMs=ms+round(len(pcm)/16), reason="asr_backlog")
                except queue.Empty:
                    pass
                jobs.put_nowait((role, *utterance, alternative))
                emit("warning", message="辨識跟不上收音，已略過最舊的待辨識片段；請核對逐字稿。 / Recognition backlog: oldest pending audio skipped.")
    def build_stream(role, idx):
        d = pa.get_device_info_by_index(idx)
        if bool(d.get("isLoopbackDevice")) != (role == "interviewer"):
            raise ValueError("請為對方選系統音源，為自己選錄音裝置")
        channels, rate = int(d["maxInputChannels"]), int(d["defaultSampleRate"])
        segments[role] = Utterance(rate)
        def callback(data, frames, timing, status):
            ms = max(0, round((time.monotonic()-origin-frames/rate)*1000))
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
            streams.append(build_stream(role, idx))
        for stream in streams:
            stream.start_stream()
        emit("ready", ms=round((time.monotonic()-origin)*1000))
        if on_ready:
            on_ready(stop)
        last_meter = {}
        last_voice = {}
        speaking = {}
        while True:
            if stop.is_set():
                for stream in streams:
                    if stream.is_active():
                        stream.stop_stream()
                if packets.empty():
                    break
            try:
                role, data, channels, ms = packets.get(timeout=.2)
            except queue.Empty:
                if any(not x.is_active() for x in streams) and not stop.is_set():
                    raise RuntimeError("音源已中斷；請結束本場並重新選擇裝置")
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
            if captions and role=="interviewer" and (was_active or segment.frames):
                try:
                    audio=x if was_active else np.concatenate(segment.frames)
                    value=captions.push(to_16k(audio,segment.rate))
                    if value:
                        emit("partial",role=role,ms=segment.start,text=value)
                    if packet:
                        alternative=captions.text
                        if alternative:
                            emit("captionEnd",role=role,ms=packet[1],text=alternative)
                        captions.reset()
                except Exception as exc:
                    emit("warning",message="Live preview unavailable: "+str(exc))
                    captions=None
            enqueue(role, packet, alternative)
    finally:
        for stream in streams:
            stream.close()
        for role, segment in segments.items():
            enqueue(role, segment.flush(), captions.text if captions and role=="interviewer" else "")
        for jobs in queues.values():
            jobs.put(None)
        for thread in threads:
            thread.join()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["devices","document","live","fixture","probe","transcribe","voiceSample"])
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
