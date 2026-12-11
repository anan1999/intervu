"""Replay both roles of a saved synthetic Desk trace through the live translation RPC."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import time
from acceptance import Core


class TranslationCore(Core):
    def wait(self, check, timeout=40):
        deadline=time.monotonic()+timeout
        while time.monotonic()<deadline:
            msg=self.q.get(timeout=max(.1,deadline-time.monotonic()))
            if msg.get("error") or msg.get("evt")=="closed":
                raise RuntimeError(msg)
            if "evt" in msg:
                self.events.append(msg)
            if check(msg):
                return msg
        raise TimeoutError()


def run(runtime,trace,scenario,port,report):
    scene=json.loads(scenario.read_text(encoding="utf-8-sig"))
    take=json.loads(trace.read_text(encoding="utf-8-sig"))
    rows=[]
    with tempfile.TemporaryDirectory() as tmp:
        core=TranslationCore(runtime.resolve(),tmp)
        try:
            core.call("config",provider="local",model="desk-local",url=f"http://127.0.0.1:{port}/v1")
            meeting=core.call("start",title="Synthetic translation replay",desktopQuestions=True,
                              resume="\n".join(r["evidence"] for r in scene["rounds"]),job=scene["job"])
            for seg in (e for e in take["events"] if e["type"]=="segment"):
                started=time.monotonic()
                turn=core.call("segment",meeting=meeting,**{k:seg[k] for k in ["role","ms","endMs","lang","text","alternative"]})
                finished=lambda e:e.get("evt") in ("translation","translationUnavailable") and e.get("turn")==turn
                if not any(finished(e) for e in core.events):
                    core.wait(finished)
                row=next(t for t in core.call("get",meeting=meeting)["turns"] if t["id"]==turn)
                previous=next((r["translation"] for r in take["rows"] if r["ms"]==seg["ms"] and r["role"]==seg["role"]),None)
                rows.append(dict(source=seg["text"],target="en" if seg["lang"]=="zh" else "zh",before=previous,
                                 after=row["translation"],status=row["translationStatus"],elapsedMs=round((time.monotonic()-started)*1000)))
                print(turn, rows[-1]["status"],rows[-1]["after"],flush=True)
            core.call("finish",meeting=meeting)
        finally:
            core.close()
    report.write_text(json.dumps(dict(coreSha256=hashlib.sha256((runtime/"core"/"Intervu.Core.dll").read_bytes()).hexdigest(),
                                     rows=rows),indent=2,ensure_ascii=False),encoding="utf-8")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    for arg in ["runtime","trace","scenario","report"]:
        parser.add_argument(arg,type=Path)
    parser.add_argument("--port",type=int,default=19871)
    args=parser.parse_args()
    run(args.runtime,args.trace,args.scenario,args.port,args.report)
