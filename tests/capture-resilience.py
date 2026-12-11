"""Exercise actual capture callbacks with generated audio and the packaged CPU models."""
import argparse
import base64
import importlib.util
from pathlib import Path
import sys
import threading
import time
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

spec=importlib.util.spec_from_file_location("device",Path(__file__).with_name("realtime-wav-device.py"))
device=importlib.util.module_from_spec(spec)
spec.loader.exec_module(device)
worker=device.desk


def capture(devices, settings, recognize, drive, shared=None):
    events=[]
    finished=threading.Event()
    errors=[]
    def ready(stop):
        def producer():
            try: drive()
            except Exception as exc: errors.append(exc)
            finally:
                stop.set()
                finished.set()
        threading.Thread(target=producer).start()
    with patch.object(worker,"emit",side_effect=lambda k,**v:events.append((k,v))), \
         patch.object(sys,"stdin",SimpleNamespace(readline=finished.wait)):
        worker.capture(settings,devices,SimpleNamespace(paFloat32=1,paContinue=0),recognize,on_ready=ready,shared=shared)
    if errors: raise errors[0]
    return events


def disconnect_test():
    devices=device.Devices()
    zero=np.zeros(800,np.float32).tobytes()
    def feed():
        for i in range(62):
            mic,system=devices.streams[0],devices.streams[1]
            mic.callback(zero,800,None,0)
            if i<5 or i>=42:
                system.active=True
                system.callback(zero,800,None,0)
            elif i==5:
                system.active=False
            time.sleep(.05)
    events=capture(devices,SimpleNamespace(mic=0,loop=1,model=None,realtime=False),lambda *args:None,feed)
    gaps=[v for k,v in events if k=="gap"]
    assert len(gaps)==1 and gaps[0]["role"]=="interviewer" and gaps[0]["reason"]=="device_disconnect",gaps
    assert 1400<gaps[0]["endMs"]-gaps[0]["ms"]<2500,gaps
    warnings=[v["message"] for k,v in events if k=="warning"]
    assert len(warnings)==2 and "restored" in warnings[-1],warnings
    print("Individual track outage and recovery preserved; continuous silent microphone stays healthy.")


def mixed_test(model, first, second):
    devices=device.Devices()
    def trim(path):
        pcm=device.samples(path)
        size=len(pcm)//160*160
        indices=np.flatnonzero(np.mean(pcm[:size].reshape(-1,160)**2,axis=1)>=.003**2)
        return pcm[indices[0]*160:(indices[-1]+1)*160]
    signal=np.concatenate([np.zeros(3200,np.float32),trim(first),np.zeros(1600,np.float32),
                           trim(second),np.zeros(16000,np.float32)])
    def feed():
        for i in range(0,len(signal),800):
            frame=signal[i:i+800]
            devices.streams[0].callback(frame.tobytes(),len(frame),None,0)
            time.sleep(len(frame)/16000)
    recognize=worker.transcriber(model,{"unknown":"auto"},live=True)
    events=capture(devices,SimpleNamespace(mic=0,loop=-1,model=model,realtime=False),recognize,feed,
                   (SimpleNamespace(role=lambda *_:"unknown"),{}))
    rows=[v for k,v in events if k=="segment"]
    audio=[v for k,v in events if k=="reviewAudio"]
    assert len(rows)==len(audio)==1,(rows,len(audio))
    assert rows[0]["role"]=="unknown" and "test the camera" in rows[0]["text"].lower(),rows
    assert audio[0]["ms"]==rows[0]["ms"] and audio[0]["rate"]==16000
    recovered=np.frombuffer(base64.b64decode(audio[0]["pcm"]),"<i2")
    assert len(recovered)>32000 and np.max(abs(recovered.astype(np.int32)))>1000
    assert not any(k in ("partial","captionEnd","pcm") for k,_ in events)
    print("Unknown-role mixed speech kept the English question, with local-only review audio:",rows[0]["text"])


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--mixed",nargs=3,type=Path,metavar=("WHISPER_MODEL","CHINESE_OPENER","ENGLISH_QUESTION"))
    args=parser.parse_args()
    disconnect_test()
    if args.mixed: mixed_test(*args.mixed)
