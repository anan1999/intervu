"""Run two live-core sessions on the same loopback model, changing only the candidate's last answer."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile
import time

from acceptance import Core

sources = [
    "I compared recovered temperature readings with an independent event log on the cold-storage logger project.",
    "I compared scanned shipping labels with the outbound manifest on the label printer project.",
]
answers = [
    "The example I have in mind is the cold-storage logger. I checked the records after it restarted.",
    "The example I have in mind is the label printer. I checked the output after a shipment was packed.",
]
followup = "What did you compare it against?"


def run(runtime, port, output):
    resume = "\n".join(sources)
    results = []
    with tempfile.TemporaryDirectory() as folder:
        core = Core(runtime.resolve(), folder)
        try:
            core.call("config", provider="local", url=f"http://127.0.0.1:{port}/v1", model="desk-local")
            for index, answer in enumerate(answers):
                meeting = core.call("start", desktopQuestions=True, title="Synthetic validation interview",
                                    resume=resume, job="Validation engineer")
                def hear(role, start, end, text):
                    return core.call("segment", meeting=meeting, role=role, lang="en", ms=start, endMs=end, text=text)
                hear("interviewer", 0, 1500, "Tell me about one of your validation checks.")
                # Both conversations have the same interruption and delayed ASR ordering.
                turn = hear("interviewer", 3500, 4150, followup)
                candidate = hear("candidate", 1600, 3800, answer)
                question = dict(meeting=meeting, questionId=turn, revision=1, attempt=1,
                                turn=turn, ms=3500, end=4150, sourceTurns=[turn], text=followup)
                assert core.call("questionState", **question, status="queued")
                start = time.perf_counter()
                assert core.call("suggestTurn", **question, question=followup)
                def complete(msg):
                    return msg.get("evt")=="questionStatus" and msg.get("meeting")==meeting and msg.get("status")=="completed"
                if not any(complete(e) for e in core.events):
                    core.wait(complete, timeout=120)
                ms = round((time.perf_counter()-start)*1000)
                core.call("finish",meeting=meeting)
                doc=core.call("get",meeting=meeting)
                revision=doc["questions"][0]
                assert any(t["id"]==candidate and t["text"]==answer for t in doc["turns"])
                selected=[s["quote"] for s in revision["sources"]]
                reply=revision["answer"]
                expected=sources[index]
                other=sources[1-index]
                passed=selected==[expected] and expected.casefold() in reply.casefold() and other.casefold() not in reply.casefold()
                results.append(dict(answer=answer,followup=followup,expected=expected,selected=selected,reply=reply,
                                    questionMs=3500,questionEndMs=4150,candidateEndMs=3800,
                                    asrArrival=["interviewer","candidate"],coreAnswerMs=ms,passed=passed))
                print(index+1,passed,ms,reply,flush=True)
        finally:
            core.close()
    output.write_text(json.dumps(dict(resume=resume,rounds=results,
        coreSha256=hashlib.sha256((runtime/"core"/"Intervu.Core.dll").read_bytes()).hexdigest()),
        ensure_ascii=False,indent=2),encoding="utf8")
    return all(r["passed"] for r in results)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("runtime",type=Path)
    ap.add_argument("port",type=int)
    ap.add_argument("output",type=Path)
    args=ap.parse_args()
    raise SystemExit(0 if run(args.runtime,args.port,args.output) else 1)
