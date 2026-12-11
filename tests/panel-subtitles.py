"""Replay the panel script in both directions and capture each live subtitle."""
import json
import re
import runpy
import sys
import tempfile
from pathlib import Path

tests = Path(__file__).parent
TranslationCore = runpy.run_path(str(tests / "replay-translations.py"))["TranslationCore"]
panel = runpy.run_path(str(tests / "panel-answer-quality.py"))
lines = [(role, "en", text) for question, answer, _ in panel["rounds"]
         for role, text in (("interviewer", question), ("candidate", answer))]
lines.extend([("interviewer", "zh", "如果手機過熱降頻，你會怎麼驗證？"),
              ("candidate", "zh", "我會記錄溫度和時脈，並比對延遲。"),
              ("interviewer", "zh", "你有量過電池續航嗎？"),
              ("candidate", "zh", "我們沒有量過電池續航。")])

with tempfile.TemporaryDirectory() as folder:
    core = TranslationCore(Path(sys.argv[1]).resolve(), folder)
    try:
        core.call("config", provider="local", url="http://127.0.0.1:11434/v1", model="llama3:latest")
        meeting = core.call("start", desktopQuestions=True, resume=panel["resume"], job="On-device ML engineer")
        failed = []
        for index, (role, lang, text) in enumerate(lines):
            turn = core.call("segment", meeting=meeting, role=role, lang=lang, text=text, ms=index*5000)
            def done(event):
                return event.get("turn") == turn and event.get("evt") in ("translation", "translationUnavailable")
            event = next((e for e in core.events if done(e)), None) or core.wait(done)
            print(json.dumps(dict(source=text, subtitle=event.get("text"), status=event["evt"])), flush=True)
            if event["evt"] != "translation":
                failed.append(text)
            else:
                subtitle = event["text"].strip()
                assert not re.search(r"(?im)^\s*(?:note|translation|traditional chinese)\s*:", subtitle), subtitle
                if text.startswith("How did you"):
                    assert not subtitle.startswith("我"), subtitle
                if "false negatives" in text:
                    assert re.search("陰性|漏檢|漏判|漏報|false negative", subtitle, re.I), subtitle
                if "時脈" in text:
                    assert re.search(r"clock|frequency", subtitle, re.I), subtitle
        core.call("finish", meeting=meeting)
        assert not failed, failed
    finally:
        core.close()
