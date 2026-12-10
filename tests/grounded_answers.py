"""Drive the shipped core with a controlled model response and a fictional résumé."""
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import tempfile
import threading

from acceptance import Core

valid = "Median request latency went from 78.20 ms to 71.60 ms"
causal = "The layout change caused the difference in request latency"
resume = valid.replace("from ", "from\n") + ". " + causal + ". This test had 116 runs."


class Fixture(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args):
        pass

    def do_POST(self):
        if self.headers.get("Transfer-Encoding") == "chunked":
            chunks = []
            while size := int(self.rfile.readline().split(b";")[0].strip(),16):
                chunks.append(self.rfile.read(size))
                self.rfile.readline()
            self.rfile.readline()
            data = b"".join(chunks)
        else:
            data = self.rfile.read(int(self.headers["Content-Length"]))
        messages = json.loads(data)["messages"]
        if "three short interview questions" in messages[0]["content"]:
            answer = json.dumps([{"question":"What did you design?", "id":0}])
        elif "Translate" in messages[0]["content"]:
            answer = "你如何量測延遲？"
        else:
            answer = json.dumps({
                "fragments": [causal, "This saved 8.4% of the time", "16 runs.", valid],
                "next": "measurement",
                "proposal": "I would ship because the new layout accounts for twenty percent.",
                "answer": "Taking the difference of the medians proves the change caused 8.4%.",
            })
        response = {"choices": [{"delta": {"content": answer}, "finish_reason": "stop"}]}
        body = ("data: " + json.dumps(response) + "\n\ndata: [DONE]\n\n").encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)


def main():
    rt = Path(sys.argv[1]).resolve()
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as tmp:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        core = Core(rt, tmp)
        try:
            core.call("config", provider="local", model="test", url=f"http://127.0.0.1:{server.server_port}/v1")
            prep = dict(resume="I designed a folding hinge.", job="Designer")
            cards = core.call("prepare", cards=True, **prep)
            assert cards["cards"][0] == {"question":"What did you design?", "quote":prep["resume"]}
            assert core.call("prepare", **prep) == cards["text"]
            routed=core.call("rehearseAnswer",configured=True,resume=resume,job="Performance",question="What was the latency?")
            assert valid in routed["text"],"Practice must use the selected local endpoint"
            meeting = core.call("start", title="Synthetic test", resume=resume, job="Performance")
            core.call("segment", meeting=meeting, ms=0, role="interviewer", lang="en", text="How did you measure latency?")
            positives=["測試時是怎麼固定輸入的。","你如何確認會入的資料沒有重複。","如果發現資料不一致，你會先檢查什麼。","兩次測試各有多少筆收據遺失。"]
            negatives=["我知道如何檢查資料。","這是我們比對數字的方法。","我們討論了如何查重。"]
            for i,text in enumerate(positives+negatives,1):
                core.call("segment",meeting=meeting,ms=i*800,role="interviewer",lang="zh",text=text)
            core.call("finish", meeting=meeting)
            turns=core.call("get", meeting=meeting)["turns"]
            assert all(t["answer"] and t["translation"] for t in turns[1:1+len(positives)])
            assert all(not t["answer"] and t["translation"] for t in turns[1+len(positives):])
            turn=turns[0]
        finally:
            core.close()
            server.shutdown()
        assert valid in turn["answer"] and all(s not in turn["answer"] for s in [causal, "8.4%", "16 runs", "proves", "twenty"])
        source, = turn["sources"]
        assert source["quote"] == resume[source["start"]:source["start"] + source["length"]]
        assert "\n" in source["quote"] and source["spoken"] == valid
        print("Unauthored delta, causal attribution and partial match rejected; multiline original citation persisted.")


if __name__ == "__main__":
    main()
