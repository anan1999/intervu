"""Drive the shipped core with a controlled model response and a fictional résumé."""
import json
import sqlite3
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import sys
import tempfile
import threading

from acceptance import Core


def legacy_recovery(runtime):
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder, "desk.sqlite3")
        db = sqlite3.connect(path)
        db.executescript("""
            CREATE TABLE meetings(id TEXT PRIMARY KEY,title TEXT,resume TEXT,job TEXT,status TEXT,summary TEXT);
            CREATE TABLE turns(id INTEGER PRIMARY KEY,meeting TEXT,role TEXT,ms INTEGER,lang TEXT,text TEXT,translation TEXT,answer TEXT);
            INSERT INTO meetings VALUES ('legacy','Old interview','','','live','');
            INSERT INTO turns VALUES (1,'legacy','interviewer',50,'en','Prior question?','已翻譯','');
            INSERT INTO turns VALUES (2,'legacy','candidate',300,'en','Prior reply','','');
        """)
        db.close()
        old = Core(runtime, folder)
        try:
            doc = old.call("get", meeting="legacy")
            assert doc["meeting"]["status"] == "interrupted"
            assert [row["translationStatus"] for row in doc["turns"]] == ["completed", "unknown"]
            assert doc["questions"] == [] and doc["gaps"] == []
        finally:
            old.close()
        db = sqlite3.connect(path)
        db.execute("ALTER TABLE questions DROP COLUMN first_visible_ms")
        db.execute("UPDATE turns SET translation_status='pending' WHERE id=2")
        db.execute("""INSERT INTO questions(meeting,question_id,revision,attempt,turn,source_turns,text,ms,end_ms,status)
                      VALUES ('legacy',1,1,1,1,'[1]','Prior question?',50,80,'sent')""")
        db.commit()
        db.close()
        old = Core(runtime, folder)
        try:
            doc = old.call("get", meeting="legacy")
            assert doc["questions"][0]["status"] == "interrupted"
            assert doc["questions"][0]["firstVisibleMs"] is None
            assert doc["turns"][1]["translationStatus"] == "cancelled"
        finally:
            old.close()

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
        if "Select up to three short contiguous verbatim fragments" in messages[0]["content"]:
            self.server.dialogues.append(json.loads(messages[1]["content"])["dialogue"])
        if "three short interview questions" in messages[0]["content"]:
            answer = json.dumps([{"question":"What did you design?", "id":0}])
        elif "Translate" in messages[0]["content"]:
            answer = "你如何量測延遲？"
        elif self.server.selected_fragments is not None:
            answer=json.dumps({"fragments":self.server.selected_fragments,"next":"none"})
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
        try:
            self.end_headers()
            self.wfile.write(body)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            if not messages[0]["content"].startswith("Translate"):
                raise
            # Live translations may yield after the next utterance is received.


def main():
    rt = Path(sys.argv[1]).resolve()
    legacy_recovery(rt)
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server, tempfile.TemporaryDirectory() as tmp:
        server.dialogues=[]
        server.selected_fragments=None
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
            samples=[
                ("推論延遲中位數從 78.20 毫秒降至 71.60 毫秒。","推論延遲中位數從 78.20 毫秒降至 71.60 毫秒。","Median inference latency went from 78.20 ms to 71.60 ms."),
                ("P95 latency 為 22.30 ms。","P95 latency 為 22.30 ms。","P95 latency was 22.30 ms."),
                ("準確率為 98.50%。","準確率為 98.50%。","Accuracy was 98.50%."),
                ("使用新的佈局造成延遲下降。","使用新的佈局造成延遲下降。",None),
                ("在離線測試中， 推論延遲為 25 毫秒。","推論延遲為 25 毫秒。",None),
                ("目標為 99.90%。","目標為 99.90%。",None),
                ("準確率為 11 毫秒。","準確率為 11 毫秒。",None)
            ]
            for source,fragment,expected in samples:
                server.selected_fragments=[fragment]
                result=core.call("rehearseAnswer",configured=True,resume=source,job="Performance",question="What did you measure?")
                assert len(result["sources"])==1,(source,result)
                citation,=result["sources"]
                assert citation["quote"]==source[citation["start"]:citation["start"]+citation["length"]]==fragment
                if expected:
                    assert result["text"]==expected and citation["spoken"]==expected.rstrip("."), result
                else:
                    assert "exact wording" in result["text"] and citation["spoken"]=="",result
            server.selected_fragments=None
            meeting = core.call("start", title="Synthetic test", resume=resume, job="Performance")
            core.call("segment", meeting=meeting, ms=0, role="interviewer", lang="en", text="How did you measure latency?")
            positives=["測試時是怎麼固定輸入的。","你如何確認會入的資料沒有重複。","如果發現資料不一致，你會先檢查什麼。","兩次測試各有多少筆收據遺失。"]
            negatives=["我知道如何檢查資料。","這是我們比對數字的方法。","我們討論了如何查重。"]
            for i,text in enumerate(positives+negatives,1):
                core.call("segment",meeting=meeting,ms=i*800,role="interviewer",lang="zh",text=text)
            core.call("finish", meeting=meeting)
            turns=core.call("get", meeting=meeting)["turns"]
            assert all(t["answer"] for t in turns[1:1+len(positives)]), "Questions require answers"
            assert all(not t["answer"] for t in turns[1+len(positives):]), "Statements must not trigger answers"
            assert all(t["translation"] and t["translationStatus"]=="completed" for t in turns), "Batch replay requires every translation"
            turn=turns[0]
            live=core.call("start",title="Synthetic desktop question",resume=resume,job="Performance",desktopQuestions=True)
            question="How did you measure latency?"
            core.call("segment",meeting=live,ms=500,endMs=700,role="candidate",lang="en",text="FUTURE_SENTINEL")
            core.call("segment",meeting=live,ms=20,endMs=650,role="candidate",lang="en",text="OVERLAP_SENTINEL")
            tid=core.call("segment",meeting=live,ms=10,endMs=200,role="interviewer",lang="en",text=question)
            core.call("segment",meeting=live,ms=0,endMs=5,role="candidate",lang="en",text="EARLY_SENTINEL")
            state=dict(meeting=live,questionId=tid,revision=1,attempt=1,turn=tid,ms=10,end=200,text=question,sourceTurns=[tid])
            assert core.call("questionState",**state,status="queued")
            assert core.call("suggestTurn",**state,question=question)
            def completed(m):
                return m.get("evt")=="questionStatus" and m.get("meeting")==live and m["status"]=="completed"
            if not any(completed(event) for event in core.events):
                core.wait(completed,timeout=15)
            first=dict(meeting=live,questionId=tid,revision=1,attempt=1)
            assert core.call("cueVisible",**first,ms=180) is False
            assert core.call("cueVisible",**first,ms=370)
            assert core.call("cueVisible",**first,ms=415) is False
            assert "EARLY_SENTINEL" in server.dialogues[-1] and all(s not in server.dialogues[-1] for s in ["FUTURE_SENTINEL","OVERLAP_SENTINEL"])
            assert all(e.get("questionId")==tid and e.get("revision")==1 and e.get("attempt")==1 for e in core.events if e.get("meeting")==live and e.get("evt") in ["answerStart","answer"])
            core.call("finish",meeting=live)
            saved=core.call("get",meeting=live)
            revision=saved["questions"][0]
            qrow=next(t for t in saved["turns"] if t["id"]==tid)
            assert revision["firstVisibleMs"]==370 and revision["status"]=="completed" and revision["answer"]==qrow["answer"]
            assert revision["sources"]==qrow["sources"] and revision["sources"]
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
