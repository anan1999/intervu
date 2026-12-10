"""Exercise packaged ASR, SQLite, model, follow-up and reload with fictional evidence.
Usage: python tests/acceptance.py --runtime FOLDER --source FOLDER --report report.json
The model endpoint must be a local OpenAI-compatible server.
"""
import argparse
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import tempfile
import threading
import time


class Core:
    def __init__(self, folder, db):
        self.process = subprocess.Popen([folder/"core"/"Intervu.Core.exe"], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, text=True, encoding="utf-8", env={**os.environ, "INTERVU_DATA":str(db)})
        self.q = queue.Queue()
        self.events = []
        self.seq = 0
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        for line in self.process.stdout:
            self.q.put(json.loads(line))
        self.q.put({"evt":"closed"})

    def wait(self, check, timeout=210):
        end = time.monotonic()+timeout
        while time.monotonic()<end:
            msg=self.q.get(timeout=max(.1,end-time.monotonic()))
            if msg.get("evt")=="warning" or msg.get("error") or msg.get("evt")=="closed":
                raise RuntimeError(msg)
            if "evt" in msg and msg["evt"]!="answerDelta":
                self.events.append(msg)
            if check(msg):
                return msg
        raise TimeoutError()

    def call(self, op, **payload):
        self.seq+=1
        self.process.stdin.write(json.dumps(dict(op=op,rid=self.seq,**payload))+"\n")
        self.process.stdin.flush()
        return self.wait(lambda m:m.get("rid")==self.seq)["value"]

    def close(self):
        self.process.stdin.close()
        self.process.wait(timeout=10)


def main():
    p=argparse.ArgumentParser()
    p.add_argument("--runtime",required=True,type=Path)
    p.add_argument("--source",type=Path,default=Path("."))
    p.add_argument("--url",default="http://127.0.0.1:18497/v1")
    p.add_argument("--model",default="desk-test")
    p.add_argument("--provider",choices=["local","codex"],default="local")
    p.add_argument("--report",required=True,type=Path)
    args=p.parse_args()
    rt=args.runtime.resolve()
    src=args.source.resolve()
    cmd=[rt/"python"/"python.exe","-B",src/"audio"/"worker.py","fixture","--model",rt/"models"/"whisper-base","--fixture",src/"sample"/"turns.json"]
    raw=subprocess.check_output(cmd,text=True,encoding="utf-8",timeout=180)
    segments=[json.loads(l) for l in raw.splitlines() if json.loads(l)["type"]=="segment"]
    assert [s["role"] for s in segments]==["interviewer","candidate","interviewer"],segments
    profile=json.loads((src/"sample"/"profile.json").read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory() as db:
        core=Core(rt,db)
        answer_seconds=[]
        try:
            core.call("config",provider=args.provider,url=args.url,model=args.model)
            practice=core.call("prepare",resume=profile["resume"],job=profile["job"])
            quotes=[line.removeprefix("履歷原句　") for line in practice.splitlines() if line.startswith("履歷原句　")]
            assert len(quotes)==3 and all(q and q in profile["resume"] for q in quotes),practice
            meeting=core.call("start",**profile)
            for segment in segments:
                started=time.monotonic()
                tid=core.call("segment",meeting=meeting,**segment)
                if segment["role"]=="interviewer" and not any(m.get("evt")=="answer" and m.get("turn")==tid for m in core.events):
                    core.wait(lambda m:m.get("evt")=="answer" and m.get("turn")==tid)
                if segment["role"]=="interviewer":
                    answer_seconds.append(round(time.monotonic()-started,2))
            # Deliberately ask a short follow-up with no content keywords.
            core.call("segment",meeting=meeting,role="interviewer",ms=14900,lang="en",text="Why?")
            core.call("finish",meeting=meeting)
            summary=core.call("summary",meeting=meeting)
            result=core.call("get",meeting=meeting)
        finally:
            core.close()
        reloaded=Core(rt,db)
        try:
            assert reloaded.call("get",meeting=meeting)==result
        finally:
            reloaded.close()
    rows=result["turns"]
    assert len(rows)==4 and all(t["translation"] for t in rows)
    assert all(t["answer"] for t in rows if t["role"]=="interviewer")
    assert not rows[1]["answer"] and summary and result["meeting"]["status"]=="saved"
    assert all(re.search(r"[\u4e00-\u9fff]", t["translation"]) for t in rows if t["role"]=="interviewer")
    assert re.search(r"stage|step|phase", rows[1]["translation"], re.I), rows[1]
    first=rows[0]["answer"].lower()
    facts=[r"amber",r"(same|fixed|identical|consistent).{0,12}(clip|video|footage)",r"(same|fixed|identical).{0,12}(device|hardware)",r"stage.{0,25}(time|timing|latency)|time.{0,25}stage|how long each stage"]
    assert sum(bool(re.search(fact,first)) for fact in facts)>=2, rows[0]
    assert re.search(r"clip|video|footage|consisten|same device",rows[-1]["answer"],re.I), rows[-1]
    for line in summary.splitlines()[1:]:
        assert any(line.endswith(t[field]) for t in rows for field in ("text","translation") if t[field]), line
    args.report.parent.mkdir(exist_ok=True,parents=True)
    args.report.write_text(json.dumps({"input":"fictional TTS via WAV","provider":args.provider,"model":args.model,"practice":practice,"turns":rows,"summary":summary,"asrFinalToAnswerSeconds":answer_seconds,"reload":True},ensure_ascii=False,indent=2),encoding="utf-8")
    print("Model, ASR, turns, follow-ups, summary and persistent reload completed. Inspect contents in",args.report)


if __name__=="__main__":
    main()
