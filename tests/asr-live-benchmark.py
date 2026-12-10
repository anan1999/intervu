"""Opt-in packaged model benchmark using bundled WAVs and synthetic silence/noise."""
import importlib.util
import json
from pathlib import Path
import sys
import time
import wave
import numpy as np

root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('worker',root/'audio/worker.py')
worker=importlib.util.module_from_spec(spec);spec.loader.exec_module(worker)
events=[]
worker.emit=lambda kind,**kw:events.append(dict(type=kind,**kw))
recognize=worker.transcriber(Path(sys.argv[1]),{'interviewer':'en','candidate':'zh'},live=True)
for label,pcm in [('silence',np.zeros(32000,np.float32)),('low_noise',np.random.default_rng(7).normal(0,.003,32000).astype(np.float32))]:
    before=len(events);start=time.monotonic();recognize('candidate',pcm,0)
    assert not any(e['type']=='segment' for e in events[before:]),label
    print(json.dumps({'case':label,'ms':round((time.monotonic()-start)*1000)}),flush=True)
for row in json.loads((root/'sample/turns.json').read_text('utf-8-sig')):
    with wave.open(str(root/'sample'/row['file']),'rb') as wav:
        pcm=np.frombuffer(wav.readframes(wav.getnframes()),'<i2').astype(np.float32)/32768
        pcm=worker.to_16k(pcm.reshape(-1,wav.getnchannels()).mean(axis=1),wav.getframerate())
    before=len(events);start=time.monotonic();recognize(row['role'],pcm,row['ms'])
    result=[e for e in events[before:] if e['type']=='segment']
    assert result,'Missing fixture transcription'
    print(json.dumps({'case':row['file'],'audioMs':round(len(pcm)/16),'asrMs':round((time.monotonic()-start)*1000),'text':result[0]['text']},ensure_ascii=False),flush=True)
