"""Replay an annotated bilingual WAV scene; compare strict versus fast ASR on identical clips."""
import argparse
import importlib.util
import json
import re
from pathlib import Path
import statistics
import sys
import time
from unittest.mock import patch
import numpy as np

root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/"audio"))
from streaming import CaptionStream
import worker
spec=importlib.util.spec_from_file_location("device",Path(__file__).with_name("realtime-wav-device.py"))
device=importlib.util.module_from_spec(spec)
spec.loader.exec_module(device)

def packets(scene,model):
    chunks=[]
    end=0
    for clip in scene["clips"]:
        x=device.samples(clip["path"])
        bins=np.pad(x,(0,-len(x)%160)).reshape(-1,160)
        voiced=np.flatnonzero(np.mean(bins**2,axis=1)>=.003**2)
        x=x[voiced[0]*160:(voiced[-1]+1)*160]
        start=max(0,end+round(16*clip["gapMs"]))
        end=max(end,start+len(x))
        if clip["role"]=="interviewer": chunks.append((start,x))
    track=np.zeros(end+32000,dtype=np.float32)
    for start,x in chunks:track[start:start+len(x)]+=x
    segment=worker.Utterance(16000)
    captions=CaptionStream(model.parent/"stream-zh-en")
    for offset in range(0,len(track),800):
        frame=track[offset:offset+800]
        active=bool(segment.frames)
        packet=segment.push(frame,np.mean(frame**2)>=.003**2,offset//16)
        if active or segment.frames:
            captions.push(frame if active else np.concatenate(segment.frames))
        if packet:
            yield (*packet,captions.text,captions.final_tokens())
            captions.reset()

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("model",type=Path)
    p.add_argument("scene",type=Path)
    p.add_argument("--tokens",action="store_true")
    p.add_argument("--compare-encoder",action="store_true",help="Compare 30-second and compact acoustic context with identical streaming evidence")
    args=p.parse_args()
    clips=list(packets(json.loads(args.scene.read_text(encoding="utf-8-sig")),args.model.resolve()))
    if args.tokens:
        for _,ms,alt,meta in clips:
            print(ms,alt,round(meta["stable_ms"]),list(zip(meta["tokens"],np.round(meta["scores"],2))))
        sys.exit(0)
    recognize=worker.transcriber(args.model,{"interviewer":"auto"},live=True)
    full=worker.transcriber(args.model,{"interviewer":"auto"},live=True,compact_live=False) if args.compare_encoder else recognize
    # Pay decoder cold-start costs outside the per-question comparison.
    with patch.object(worker,"emit"):
        for decoder in {full,recognize}:decoder("interviewer",*clips[0])
    measurements=[]
    for i,(pcm,ms,alt,tokens) in enumerate(clips):
        row=dict(clip=i+1,ms=ms,stream=alt)
        accept=worker.stable_mixed_clause
        def observed(*params):
            value=accept(*params)
            if value:row["fastUsed"]=True
            return value
        row["fastUsed"]=False
        for mode in (["strict","fast"] if i%2==0 else ["fast","strict"]):
            with patch.object(worker,"stable_mixed_clause",side_effect=observed), \
                 patch.object(worker,"emit",side_effect=lambda kind,**e:row.update({mode:e.get("text")}) if kind=="segment" else None):
                start=time.perf_counter()
                decoder=full if mode=="strict" else recognize
                decoder("interviewer",pcm,ms,alt,tokens if mode=="fast" or args.compare_encoder else None)
                row[mode+"Ms"]=round((time.perf_counter()-start)*1000)
        measurements.append(row)
        row["wordAgreement"]=re.findall(r"\w+",row["strict"].lower())==re.findall(r"\w+",row["fast"].lower())
        print(json.dumps(row,ensure_ascii=False),flush=True)
    print("Mean seconds", {mode:round(statistics.mean(r[mode+"Ms"] for r in measurements)/1000,3) for mode in ("strict","fast")})
