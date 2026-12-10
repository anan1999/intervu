"""Bounded Codex comparison using the normal grounded-reply path and fictional evidence."""
import argparse
import json
from pathlib import Path
import tempfile
import time
from acceptance import Core

resume = ("I replayed the same video on the same device and compared stage timestamps. "
          "Median processing latency was 42 ms in the first run and 36 ms in the second. "
          "I did not isolate the cause of the difference. I also checked for missing frames.")
questions = [
    "How did you measure processing latency?",
    "兩次測試的處理延遲中位數分別是多少？",
    "Does that prove a faster decoder caused the difference?",
    "What was the peak memory usage in megabytes?",
]
configs = [("gpt-6.2-sol","low"),("gpt-6.2-astra","low"),("gpt-6.2-sol","medium"),("gpt-6.2-astra","medium")]
def main():
    p=argparse.ArgumentParser()
    p.add_argument("runtime",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--question",type=int,choices=range(4))
    args=p.parse_args()
    rows=[]
    with tempfile.TemporaryDirectory() as tmp:
        core=Core(args.runtime.resolve(),tmp)
        try:
            for i,question in enumerate(questions):
                if args.question is not None and args.question!=i:continue
                for model,effort in configs[i:]+configs[:i]:
                    start=time.monotonic()
                    row=dict(question=question,model=model,effort=effort)
                    try:
                        row["result"]=core.call("rehearseAnswer",model=model,effort=effort,resume=resume,job="Performance engineer",question=question,dialogue="")
                    except Exception as e:row["error"]=str(e)
                    row["seconds"]=round(time.monotonic()-start,3)
                    rows.append(row)
                    args.output.write_text(json.dumps({"resume":resume,"rows":rows},ensure_ascii=False,indent=2),encoding="utf8")
                    print(i,model,effort,row["seconds"],"failed" if "error" in row else "ok",flush=True)
        finally:core.close()
if __name__=="__main__":main()
