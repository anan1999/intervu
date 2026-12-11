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
            payload=json.loads(messages[1]["content"])
            self.server.dialogues.append(payload["dialogue"])
            self.server.last_question=payload["question"]
        if messages[0]["content"].startswith("Select the most important statements") and self.server.block_summary:
            self.server.summary_started.set()
            self.server.release_summary.wait(10)
            self.send_error(503,"Synthetic summary failure")
            return
        if "three short interview questions" in messages[0]["content"]:
            answer = json.dumps([{"question":"What did you design?", "id":0}])
        elif "Translate" in messages[0]["content"]:
            answer = "How did you measure latency?" if "utterance into English" in messages[0]["content"] else "你如何量測延遲？"
            if messages[1]["content"]=="So 90% of all customer devices passed?":
                answer="所以所有客戶裝置中有 90% 通過了嗎？"
            if messages[1]["content"].startswith("I checked logs. It took 1.5 ms"):
                answer="我查了紀錄。花了 1.5 毫秒，更正，我要再確認時間。"
        elif self.server.selected_fragments is not None:
            answer=json.dumps(self.server.selected_fragments if isinstance(self.server.selected_fragments,dict)
                              else {"fragments":self.server.selected_fragments,"next":"none"})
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
        server.block_summary=False
        server.summary_started=threading.Event()
        server.release_summary=threading.Event()
        threading.Thread(target=server.serve_forever, daemon=True).start()
        core = Core(rt, tmp)
        try:
            core.call("config", provider="local", model="test", url=f"http://127.0.0.1:{server.server_port}/v1")
            interview_context_pairs(core)
            # Captured panel answer: valid English and topically related, but diagnoses the wrong workload.
            server.selected_fragments={"proposal":"I would inspect power consumption patterns during training to identify potential correlations with temperature rise."}
            thermal="How would you investigate thermal throttling during on-device inference?"
            plan=core.call("rehearseAnswer",configured=True,resume=resume,job="On-device ML engineer",question=thermal)
            assert "training" not in plan["text"].lower() and "clock frequency" in plan["text"].lower() and not plan["sources"],plan
            training=core.call("rehearseAnswer",configured=True,resume=resume,job="On-device ML engineer",
                               question="How would you investigate thermal throttling during on-device training?")
            assert "during training" in training["text"],training
            server.selected_fragments=None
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
                assert citation["quote"]==source[citation["start"]:citation["start"]+citation["length"]]==source
                if expected:
                    assert result["text"]==expected and citation["spoken"]==expected.rstrip("."), result
                else:
                    assert "exact wording" in result["text"] and citation["spoken"]=="",result
            for example in json.loads(Path(__file__).with_name("grounding-cases.json").read_text(encoding="utf8")):
                server.selected_fragments=[example["fragment"]]
                result=core.call("rehearseAnswer",configured=True,resume=example["source"],job="Engineer",question="What did you measure?")
                assert (result["text"]==example["say"])==example["ok"], (example,result)
                if not example["ok"]:
                    assert all(not c["spoken"] for c in result["sources"]),(example,result)
            # Direct answers generalize beyond the interview recorder fixture.
            archive="I stored the invoices in the regional archive."
            partner="The tenant signed the lease."
            cv=archive+" "+partner
            for query,expected in [("Where did you store the invoices?",archive),("換個角度，Who signed the lease?",partner)]:
                calls=len(server.dialogues)
                answer=core.call("rehearseAnswer",configured=True,resume=cv,job="Property manager",question=query)
                assert len(server.dialogues)==calls and answer["text"]==expected and answer["sources"][0]["quote"]==expected,(query,answer)
            for query,profile,scope in [
                ("就剛才的驗證。 How many damaged items were in the return shipment?","The return shipment contained 60 items.","subset"),
                ("關於第三個測試 What was the measured upload speed?","The measured upload speed was 20 Mbps.","particular run"),
                ("How many damaged items were in the return shipment?","The return shipment contained 60 items.","separate count"),
                ("那如果電源中斷 What was your recovery plan?","My recovery plan was a restart from a snapshot.","that condition")
            ]:
                calls=len(server.dialogues)
                answer=core.call("rehearseAnswer",configured=True,resume=profile,job="Property manager",question=query)
                assert len(server.dialogues)==calls and answer["sources"][0]["quote"]==profile,(query,answer)
                assert answer["text"].startswith("I can't") and scope in answer["text"].split(",")[0],answer
            server.selected_fragments={"sourceIds":[],"next":"none"}
            for query,profile in [("Where did you store the invoices?",archive+" I stored the invoices on an encrypted drive."),
                                  ("Who approved the release?","The release manager approved the budget."),
                                  ("Where did you store the invoices?","I stored the receipts in the box for invoices."),
                                  ("How many test clips were in the validation set?","The validation set contains test clips recorded at 60 fps."),
                                  ("How many test clips were in the validation set?","The validation set contains 60 cameras and several test clips."),
                                  ("在測試環境，Where did you store the invoices?",archive),
                                  ("不是在總部，Where did you store the invoices?",archive),
                                  ("Where did you store the backup invoices?",archive)]:
                calls=len(server.dialogues)
                answer=core.call("rehearseAnswer",configured=True,resume=profile,job="Property manager",question=query)
                assert len(server.dialogues)==calls+1 and server.last_question==query and not answer["sources"],(query,answer)
            server.selected_fragments={"sourceIds":[2],"next":"none"}
            result=core.call("rehearseAnswer",configured=True,resume=cv,job="Manager",question="What happened regarding the agreement?")
            assert result["text"]==partner and result["sources"][0]["quote"]==partner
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
            summary=core.call("summary",meeting=meeting)
            assert "面試官關注　How did you measure latency?" in summary and "譯文 / Translation　你如何量測延遲？" in summary
            assert "面試官關注　你如何量測延遲？" not in summary
            assert core.call("get",meeting=meeting)["meeting"]["at"]
            # A slow external summary must not hold the single IPC input stream.
            server.block_summary=True
            core.seq+=1
            rid=core.seq
            core.process.stdin.write(json.dumps(dict(op="summary",meeting=meeting,rid=rid))+"\n")
            core.process.stdin.flush()
            assert server.summary_started.wait(5)
            assert any(m["id"]==meeting for m in core.call("history"))
            assert core.call("get",meeting=meeting)["turns"]
            server.release_summary.set()
            summary_response=core.wait(lambda m:m.get("rid")==rid,timeout=8)
            assert "面試官關注　How did you measure latency?" in summary_response["value"]
            live=core.call("start",title="Synthetic desktop question",resume=resume,job="Performance",desktopQuestions=True)
            question="How did you measure latency?"
            core.call("segment",meeting=live,ms=500,endMs=700,role="candidate",lang="en",text="FUTURE_SENTINEL")
            core.call("segment",meeting=live,ms=20,endMs=650,role="candidate",lang="en",text="OVERLAP_SENTINEL")
            core.call("segment",meeting=live,ms=80,endMs=195,role="candidate",lang="en",text="NEXT_ANSWER_SENTINEL")
            raw_question="WITHDRAWN_SENTINEL. Actually, "+question
            tid=core.call("segment",meeting=live,ms=10,endMs=200,role="interviewer",lang="en",text=raw_question)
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
            assert "EARLY_SENTINEL" in server.dialogues[-1] and all(s not in server.dialogues[-1] for s in ["FUTURE_SENTINEL","OVERLAP_SENTINEL","NEXT_ANSWER_SENTINEL","WITHDRAWN_SENTINEL"])
            assert server.last_question==question
            assert all(e.get("questionId")==tid and e.get("revision")==1 and e.get("attempt")==1 for e in core.events if e.get("meeting")==live and e.get("evt") in ["answerStart","answer"])
            pending_text="What did you use it for?"
            pending_id=core.call("segment",meeting=live,ms=720,endMs=810,role="interviewer",lang="en",text=pending_text)
            pending=dict(meeting=live,questionId=pending_id,revision=1,attempt=1,turn=pending_id,ms=720,end=810,text=pending_text,sourceTurns=[pending_id])
            assert core.call("questionState",**pending,status="queued")
            previous_requests=len(server.dialogues)
            assert core.call("suggestTurn",**pending,question=pending_text,contextPending=True)
            clarification=next(row for row in core.call("get",meeting=live)["questions"] if row["turn"]==pending_id)
            assert "clarify" in clarification["answer"] and not clarification["sources"] and len(server.dialogues)==previous_requests
            core.call("finish",meeting=live)
            saved=core.call("get",meeting=live)
            revision=saved["questions"][0]
            qrow=next(t for t in saved["turns"] if t["id"]==tid)
            assert qrow["text"]==raw_question and revision["text"]==question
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


def interview_context_pairs(core):
    def ask(cv, question, history=()):
        meeting=core.call("start", resume=cv, job="Fictional validation role", desktopQuestions=True, realtime=True)
        for i,(role,text) in enumerate(history):
            core.call("segment",meeting=meeting,role=role,text=text,lang="en",ms=i*800,endMs=i*800+400)
        ms=len(history)*800
        turn=core.call("segment",meeting=meeting,role="interviewer",text=question,lang="en",ms=ms,endMs=ms+400)
        identity=dict(meeting=meeting,turn=turn,attempt=1,revision=1)
        assert core.call("questionState",**identity,questionId=turn,sourceTurns=[turn],text=question,ms=ms,end=ms+400,status="sent")
        result=core.call("liveContext",**identity)
        core.call("finish",meeting=meeting)
        saved=core.call("get",meeting=meeting)["turns"]
        assert [(r["role"],r["text"]) for r in saved[:-1]]==list(history)
        if result["reply"]:
            for src in result["reply"]["sources"]:
                assert cv[src["start"]:src["start"]+src["length"]]==src["quote"]
        return result

    change="I changed the restart checklist."
    check="I verified the checklist with a replay."
    compound="What did you change, and how did you know it worked?"
    assert ask(change+" "+check,compound)["reply"]["text"]==change+" "+check
    assert "confirm how" in ask(change,compound)["reply"]["text"]
    assert ask(change+" "+check,"What did you change?")["reply"]["text"]==change
    question="So you signed off on production?"
    cv="I ran the validation. The release lead signed off on production."
    assert ask(cv,question)["reply"]["text"]=="The release lead signed off on production. I ran the validation."
    assert ask("I signed off on production.",question)["reply"]["text"]=="I signed off on production."
    assert not ask("I approved the production budget.",question)["reply"]["sources"]
    cv="The release lead approved the pilot. Finance approved the payment."
    history=[("interviewer","What about the pilot?"),("candidate","I ran validation."),("interviewer","And the payment?"),("candidate","I recommended delaying the payment.")]
    assert ask(cv,"Going back to the pilot, who approved that?",history)["reply"]["text"]=="The release lead approved the pilot."
    assert ask(cv,"Who approved it?",history)["reply"]["text"]=="Finance approved the payment."
    assert "Which project" in ask(cv,"Who approved it?")["reply"]["text"]
    for raw,expected in [("I approved it—sorry, I recommended it. Finance approved it.","I recommended it. Finance approved it."),
                         ("I recommended it—sorry, I approved it.","I approved it.")]:
        ctx=ask(cv,"How did you tell the customer?",[("candidate",raw)])
        assert ctx["history"][-1]["text"]==expected
    split=ask(cv,"How did you tell the customer?",[("candidate","I approved it."),("candidate","Sorry, I recommended it.")])
    assert [r["text"] for r in split["history"]]==["I recommended it."]
    decimal=ask(cv,"What did you compare?",[("candidate","I checked logs. It took 1.5 ms—sorry, I need to confirm the time.")])
    assert decimal["history"][-1]["text"]=="I checked logs. I need to confirm the time."
    clip="Why is my account locked?"
    playback=ask(cv,"How would you handle that call?",[("reference",clip)])
    assert [(r["role"],r["text"]) for r in playback["history"]]==[("reference",clip)]
    personal="I know what the team did. What did you personally do?"
    assert ask("The team built the dashboard. I wrote the checklist.",personal)["reply"]["text"]=="I wrote the checklist."
    assert not ask("The team built the dashboard.",personal)["reply"]["sources"]
    manage="Tell me about feedback you gave your direct reports."
    cv="I gave feedback to a colleague about the handoff."
    assert ask(cv,manage,[("candidate","I've never had any direct reports.")])["reply"]["text"]=="I haven't had direct reports. "+cv
    assert "haven't had" not in ask(cv,manage)["reply"]["text"]
    assert "I managed" in ask("I managed three direct reports.",manage)["reply"]["text"]
    view="What would the other person say you got wrong?"
    note="My colleague told me I invited support too late."
    assert ask(note,view)["reply"]["text"]==note
    note="Looking back, I should have invited support."
    assert ask(note,view)["reply"]["text"]=="I can't speak for them. "+note
    rate="So 90% of all customer devices passed?"
    pilot="18 of 20 pilot devices passed."
    answer=ask(pilot,rate)["reply"]
    assert answer["text"]==pilot+" I don't have a fleet-wide pass rate in this record."
    full="The fleet-wide pass rate was 85%."
    assert ask(pilot+" "+full,rate)["reply"]["text"]==full
    decision="I asked the operations lead to postpone a release after the backup failed."
    assert ask(decision,"Describe a disagreement you had about a release.")["reply"]["text"]==decision
    followup="Why did you take that position?"
    assert ask(decision,followup,[("candidate","I disagreed after the backup failed.")])["reply"]["text"]==decision
    assert ask(decision,followup,[("candidate","I disagreed about staffing.")])["reply"] is None
    omission="I overlooked a network dependency during the review."
    answer=ask(omission,"What would you do differently next time?")["reply"]
    assert answer["text"].startswith("Next time, I would check the network dependency earlier.") and answer["sources"][0]["quote"]==omission
    assert ask("I changed the timeout, which reduced delays by half.","What did you change?")["reply"] is None
    assert not ask("I approved the release.","So you signed off on the release budget?")["reply"]["sources"]
    wrapped="As a hypothetical example,\nI wrote the checklist."
    assert ask(wrapped,personal)["reply"] is None


if __name__ == "__main__":
    main()
