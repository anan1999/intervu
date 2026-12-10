"""Hardware test: send English fixtures to the selected loopback output, Chinese
to a second physical speaker audible to the microphone, or speak the fixture
during the prompted interval. Uses the same dual capture worker as the product.
Only aggregate levels and recognized fixture matches are saved in the receipt.
"""
import argparse
import json
from pathlib import Path
import queue
import subprocess
import threading
import time
import wave
import numpy as np
import pyaudiowpatch as api


def play(pa, index, path):
    with wave.open(str(path), "rb") as wav:
        a=np.frombuffer(wav.readframes(wav.getnframes()),"<i2").astype(np.float32)/32768
        src=wav.getframerate()
    d=pa.get_device_info_by_index(index)
    rate=int(d["defaultSampleRate"])
    data=np.interp(np.arange(round(len(a)*rate/src))*src/rate,np.arange(len(a)),a).astype(np.float32)
    channels=int(d["maxOutputChannels"])
    out=pa.open(format=api.paFloat32,channels=channels,rate=rate,output=True,output_device_index=index)
    try:
        out.write(np.repeat(data[:,None],channels,axis=1).tobytes())
    finally:
        out.stop_stream()
        out.close()


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--runtime",type=Path,required=True)
    p.add_argument("--source",type=Path,default=Path("."))
    for arg in ["speaker","loop","mic","voice-speaker"]:
        p.add_argument("--"+arg,type=int,required=True)
    p.add_argument("--report",type=Path,required=True)
    args=p.parse_args()
    rt=args.runtime.resolve()
    root=args.source.resolve()
    proc=subprocess.Popen([rt/"python/python.exe","-u","-B",root/"audio/worker.py","live",
        "--model",rt/"models/whisper-base","--loop",str(args.loop),"--mic",str(args.mic)],
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8")
    events=[]
    ready=threading.Event()
    def reader():
        for line in proc.stdout:
            item=json.loads(line)
            events.append(item)
            if item["type"]=="ready":ready.set()
            if item["type"]=="error":print(item["message"],flush=True);ready.set()
    t=threading.Thread(target=reader);t.start()
    try:
        if not ready.wait(90) or proc.poll() is not None:raise RuntimeError("WASAPI start failed")
        with api.PyAudio() as pa:
            play(pa,args.speaker,root/"sample/question.wav")
            time.sleep(1.1)
            if args.voice_speaker>=0:play(pa,args.voice_speaker,root/"sample/response.wav")
            else:
                print("請說：我使用相同的影片測試每一個階段的速度。",flush=True)
                time.sleep(35)
            time.sleep(1.1)
            play(pa,args.speaker,root/"sample/followup.wav")
            time.sleep(1.5)
    finally:
        if proc.poll() is None:proc.stdin.write("\n");proc.stdin.flush()
        proc.wait(timeout=180);t.join()
    evidence={}
    for role,groups in [("interviewer",[["camera","pipeline","measure"],["video","choose","every test"]]),("candidate",[["影片","階段","速度","视频","測試","测试"]])]:
        heard=[e["text"].lower() for e in events if e["type"]=="segment" and e["role"]==role]
        levels=[e["rms"] for e in events if e["type"]=="level" and e["role"]==role]
        evidence[role]={"segments":len(heard),"maxRms":max(levels,default=0),"matched":[any(any(k in txt for k in group) for txt in heard) for group in groups]}
    args.report.write_text(json.dumps(evidence,indent=2),encoding="utf-8")
    print(evidence)
    assert proc.returncode==0 and all(all(v["matched"]) for v in evidence.values()),"Hardware words not confirmed"


if __name__=="__main__":
    main()
