"""Exercise alternating panel questions with Ollama and an isolated fictional resume."""
import json
import sys
import tempfile
import time
from pathlib import Path

from acceptance import Core


resume = ("I measured median latency on a Pixel 6 with the same 200 test images. "
          "Median latency fell from 84 ms to 53 ms. I ran validation. "
          "The release lead signed off on production. I compared recovered temperature "
          "readings with an independent event log on the cold-storage logger project.")
rounds = [
    ("How did you measure latency on the phone?", "I ran a benchmark on the Pixel 6.", ("pixel",)),
    ("Who signed off on production?", "The release lead approved deployment.", ("release lead",)),
    ("How would you investigate thermal throttling on a new device?",
     "I would log the clock frequency during sustained inference.", ("temperature", "frequency", "thermal", "throttl")),
    ("What was the exact battery life improvement?", "We did not measure battery life.", ("verified battery",)),
    ("What would you do if the faster model missed more defects?",
     "I would review false negatives before release.", ("false negative", "recall", "missed", "defect")),
]


class AnswerCore(Core):
    def read(self):
        for line in self.process.stdout:
            event = json.loads(line)
            if event.get("evt") == "warning" and event.get("task") == "translation":
                print(event["message"], file=sys.stderr)
                continue
            self.q.put(event)
        self.q.put({"evt": "closed"})


def run(runtime):
    with tempfile.TemporaryDirectory() as folder:
        core = AnswerCore(runtime, folder)
        try:
            core.call("config", provider="local", url="http://127.0.0.1:11434/v1", model="llama3:latest")
            meeting = core.call("start", desktopQuestions=True, title="Fictional panel interview",
                                resume=resume, job="On-device ML engineer")
            for index, (question, answer, terms) in enumerate(rounds):
                ms = index * 10000
                turn = core.call("segment", meeting=meeting, role="interviewer", text=question,
                                 ms=ms, endMs=ms+2000, lang="en")
                request = dict(meeting=meeting, turn=turn, questionId=turn, revision=1, attempt=1,
                               text=question, sourceTurns=[turn], ms=ms, end=ms+2000)
                core.call("questionState", status="queued", **request)
                core.call("suggestTurn", question=question, **request)
                for _ in range(180):
                    row = core.call("get", meeting=meeting)["questions"][-1]
                    if row["status"] in ("completed", "failed", "interrupted"):
                        break
                    time.sleep(.5)
                reply = row["answer"].lower()
                print(json.dumps({"question": question, "reply": row["answer"]}), flush=True)
                assert row["status"] == "completed" and any(term in reply for term in terms)
                assert bool(row["sources"]) == (index < 2)
                assert index < 2 or " ms" not in reply
                core.call("segment", meeting=meeting, role="candidate", text=answer,
                          ms=ms+3000, endMs=ms+5000, lang="en")
            core.call("finish", meeting=meeting)
        finally:
            core.close()


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve())
