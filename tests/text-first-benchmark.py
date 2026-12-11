"""Time the first verified English answer returned by the core, using only the bundled fictional résumé."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import statistics
import tempfile
import time

from acceptance import Core


def run(runtime, port, output, trace=None):
    fixture=Path(__file__).with_name("mixed-interview.json")
    scene=json.loads(fixture.read_text(encoding="utf8"))
    resume="\n".join(r["evidence"] for r in scene["rounds"])
    recognized={}
    if trace:
        recording=json.loads(trace.read_text(encoding="utf-8-sig"))
        windows={}
        for e in recording["events"]:
            if e.get("q") and e.get("mark") in ("start","end") and e.get("role")=="interviewer":
                windows.setdefault(e["q"]-1,[]).append(e["audioMs"])
        for row in recording["rows"]:
            if row.get("role") != "interviewer":
                continue
            q=row.get("liveQuestion",{}).get("text") or row["text"]
            if not re.search(r"\b(what|who|how|where|did)\b",q,re.I):continue
            matches=[i for i,ms in windows.items() if min(ms)-600<=row["ms"]<=max(ms)+300]
            if len(matches)==1:recognized[matches[0]]=q
    evidence=[]
    with tempfile.TemporaryDirectory() as data:
        core=Core(runtime.resolve(),data)
        try:
            core.call("config",provider="local",url=f"http://127.0.0.1:{port}/v1",model="desk-local")
            dialogue=""
            for index,case in enumerate(scene["rounds"]):
                heard=recognized.get(index)
                question=heard if heard and re.search("[\u3400-\u9fff]",heard) else case["lead"]+(heard or case["question"])
                t=time.perf_counter()
                reply=core.call("rehearseAnswer",configured=True,resume=resume,job=scene["job"],question=question,dialogue=dialogue)
                ms=round((time.perf_counter()-t)*1000,1)
                line=re.split(r"(?<=[.!?])\s+(?=[A-Z])",reply["text"],maxsplit=1)[0]
                normalized=lambda s:" ".join(re.findall(r"[\w]+",s.casefold()))
                # Verbatim evidence oracle. A correct paraphrase is flagged for human review.
                match=normalized(case["evidence"]) in normalized(line)
                evidence.append(dict(question=question,heard=heard,first=line,matched=match,ms=ms,
                                     sources=[s["quote"] for s in reply["sources"]]))
                print(index+1,ms,match,ascii(line),flush=True)
                dialogue+=f"\ninterviewer: {question}\ncandidate: {case['answer']}"
        finally:
            core.close()
    times=[e["ms"] for e in evidence]
    output.write_text(json.dumps(dict(fixtureSha256=hashlib.sha256(fixture.read_bytes()).hexdigest(),
        coreSha256=hashlib.sha256((runtime/"core"/"Intervu.Core.dll").read_bytes()).hexdigest(),rounds=evidence,
        meanMs=statistics.mean(times),medianMs=statistics.median(times)),ensure_ascii=False,indent=2),encoding="utf8")


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("runtime",type=Path)
    ap.add_argument("port",type=int)
    ap.add_argument("output",type=Path)
    ap.add_argument("--trace",type=Path)
    args=ap.parse_args()
    run(args.runtime,args.port,args.output,args.trace)
