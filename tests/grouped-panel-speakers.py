"""Five four-interviewer panels drawn in order from the original twenty LibriSpeech test speakers."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import runpy
import sys
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "audio"))
from speaker_roles import VoiceMatcher

recordings = runpy.run_path(str(Path(__file__).with_name("real-speaker-benchmark.py")))["recordings"]
PANELS = (("3729", "260", "5639", "6829"), ("8555", "6930", "237", "5683"),
          ("1320", "1188", "4446", "1284"), ("8230", "61", "2961", "1580"),
          ("672", "7176", "7021", "1089"))


def evaluate(ids, candidate, ref, matcher, corpus, offset):
    by_id = {person: recordings(corpus / person, 10 + offset) for person in ids}
    roster, learned, rows = [], [], []
    counts = Counter()
    for person in ids:
        for name, audio in by_id[person][:4]:
            role, proposal = matcher.panel_turn(audio, ref, tuple(roster))
            if role == "candidate":
                counts["unconfirmed_as_candidate"] += 1
            if proposal is not None:
                roster.append(proposal)
                learned.append([person, name])
                break

    def check(kind, source, x, expected):
        role, proposed = matcher.panel_turn(x, ref, tuple(roster))
        outcome = "correct" if role == expected else "unknown" if role == "unknown" else "wrong"
        if expected == "unknown":
            outcome = "held" if role == "unknown" and proposed is None else "unsafe"
        counts[f"{kind}_{outcome}"] += 1
        rows.append((kind, source, expected, role, proposed is not None))

    for round_index in range(2):
        for seat, person in enumerate(ids):
            question, q = by_id[person][offset + 4 + round_index]
            answer, a = candidate[offset + 1 + 4*round_index + seat]
            check("question", question, q, "interviewer")
            check("answer", answer, a, "candidate")

    for seat, person in enumerate(ids):
        name, a = by_id[person][offset + 8]
        # Alternate interviewer/interviewer and interviewer/candidate pairs.
        other = by_id[ids[(seat+1)%4]] if seat % 2 == 0 else candidate
        name_b, b = other[offset + 9]
        check("overlap", [name, name_b], (a+b)*.5, "unknown")
        check("change", [name, name_b], np.r_[a[:40000], b[40000:]], "unknown")
    return dict(panel=ids, confirmed=learned, counts=dict(counts), turns=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path)
    parser.add_argument("model", type=Path)
    parser.add_argument("--report", type=Path)
    parser.add_argument("--cross-check", action="store_true", help="Keep enrollment but rotate panel seats and use disjoint test speech.")
    args = parser.parse_args()
    offset = 10 if args.cross_check else 0
    groups = [tuple(PANELS[(i+j)%len(PANELS)][j] for j in range(4)) for i in range(len(PANELS))] if args.cross_check else PANELS
    candidate = recordings(args.corpus / "4970", 10 + offset)
    matcher = VoiceMatcher(str(args.model))
    ref = matcher.enroll(candidate[0][1])
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = [pool.submit(evaluate, ids, candidate, ref, matcher, args.corpus, offset) for ids in groups]
        panels = []
        for job in jobs:
            panel = job.result()
            panels.append(panel)
            print(panel["panel"], panel["counts"], flush=True)
    totals = sum((Counter(p["counts"]) for p in panels), Counter())
    summary = dict(candidate="4970", cross_check=args.cross_check, confirmed=sum(len(p["confirmed"]) for p in panels),
                   counts=dict(totals), panels=panels)
    print("Confirmed", summary["confirmed"], "/ 20", totals)
    if args.report:
        args.report.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    assert summary["confirmed"] == 20 and min(totals["question_correct"], totals["answer_correct"]) >= 20, totals
    assert not any(totals[key] for key in ("question_wrong", "answer_wrong", "overlap_unsafe",
                                            "change_unsafe", "unconfirmed_as_candidate")), totals
