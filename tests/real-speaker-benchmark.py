"""Evaluate one candidate with distinct LibriSpeech test-clean speakers (16 kHz FLAC)."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import hashlib
import importlib.util
import json
from pathlib import Path
import random

import av
import numpy as np


def recordings(directory, limit=8):
    clips = []
    # Round-robin between chapters where possible. Never enroll on a test phrase.
    chapters = [iter(sorted(p.glob("*.flac"))) for p in sorted(directory.iterdir()) if p.is_dir()]
    while len(clips) < limit:
        found = False
        for chapter in chapters:
            path = next(chapter, None)
            if path is None:
                continue
            found = True
            with av.open(str(path)) as source:
                pcm = np.concatenate([f.to_ndarray().ravel() for f in source.decode(audio=0)])
            if len(pcm) < 80000:
                continue
            x = pcm[:80000].astype(np.float32)
            x *= .085 / max(1., np.sqrt(np.mean(x*x)))
            clips.append((path.stem, x))
        if not found:
            break
    if len(clips) < limit:
        raise ValueError(f"Too few recordings for {directory}")
    return clips[:limit]


def noisy(x, mode, rng):
    if mode == "clean":
        return x
    noise = rng.normal(size=len(x))
    if mode in ("fan5", "sweeping10"):
        t = np.arange(len(x))/16000
        speed = 96 + 30*np.sin(2*np.pi*.6*t)
        phase = 2*np.pi*np.cumsum(speed)/16000
        hum = np.sin(phase) + .5*np.sin(2*phase)
        noise = np.convolve(noise, np.ones(13)/np.sqrt(13), mode="same") + hum
        if mode == "sweeping10":
            noise *= .65 + .35*np.cos(2*np.pi*.8*t)
    if mode == "fan10":
        noise = np.convolve(noise, np.ones(9)/3, mode="same") + np.sin(2*np.pi*130*np.arange(len(x))/16000)
    snr = {"fan10":10, "white20":20, "fan5":5, "sweeping10":10}[mode]
    return (x + noise * np.sqrt(np.mean(x*x)/np.mean(noise*noise))*10**(-snr/20)).astype(np.float32)


def evaluate(args):
    spec = importlib.util.spec_from_file_location("roles", args.implementation)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    matcher = mod.VoiceMatcher(str(args.model))
    people = sorted((p for p in args.corpus.iterdir() if p.name.isdigit()), key=lambda p:int(p.name))
    random.Random(81071).shuffle(people)
    limit = 16 if args.fans else 8
    candidate = recordings(people[0], limit)
    mine = matcher.enroll(candidate[0][1])
    selected = people[1:13] if args.dev else people[13:33]
    if args.audit:
        selected = people[33:]
    assert len(selected) == (7 if args.audit else 12 if args.dev else 20)

    def session(person):
        other = recordings(person, limit)
        rng = np.random.default_rng(int(person.name))
        status, proposed = matcher.compare_with_me(other[0][1], mine)
        # The UI also allows explicit interviewer enrollment if no clip can be proposed.
        refs = dict(candidate=mine, interviewer=proposed if proposed is not None else matcher.enroll(other[0][1]))
        digest = hashlib.sha256()
        counts = Counter()
        counts["proposed" if proposed is not None else "missed_proposal"] += 1
        if status == "candidate":
            counts["interviewer_as_self_before_confirmation"] += 1
        rows = []
        modes = ("sweeping10","fan5") if args.fans else ("clean","white20","fan10")
        offset = 8 if args.fans else 0
        for i, mode in enumerate(modes):
            for j in range(2):
                k = offset + 1 + 2*i + j
                for role, clips in (("candidate",candidate),("interviewer",other)):
                    x = noisy(clips[k][1], mode, rng)
                    digest.update(x.tobytes())
                    got = matcher.role(x, refs)
                    counts["correct" if got==role else "unknown" if got=="unknown" else "swapped"] += 1
                    rows.append((clips[k][0], mode, role, got))
            a, b = candidate[offset+7][1], other[offset+7][1]
            for x in [(a+b)*.5, np.r_[b[:40000], a[40000:]]]:
                x = noisy(x, mode, rng)
                digest.update(x.tobytes())
                counts["held" if matcher.role(x, refs)=="unknown" else "unsafe"] += 1
        return dict(interviewer=person.name, enrollment=other[0][0], counts=counts,
                    audio_sha256=digest.hexdigest(), turns=rows)

    with ThreadPoolExecutor(max_workers=3) as pool:
        sessions = list(pool.map(session,selected))
    totals = sum((Counter(s["counts"]) for s in sessions), Counter())
    return dict(candidate=people[0].name, enrollment=candidate[0][0], counts=totals, sessions=sessions)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("corpus", type=Path, help="Extracted LibriSpeech/test-clean")
    parser.add_argument("model", type=Path)
    parser.add_argument("--implementation", type=Path, default=Path(__file__).resolve().parents[1]/"audio/speaker_roles.py")
    split = parser.add_mutually_exclusive_group()
    split.add_argument("--audit", action="store_true", help="Use the remaining seven speakers for a final cross-check")
    split.add_argument("--dev", action="store_true", help="Use 12 separate development interviewers")
    parser.add_argument("--compare", type=Path)
    parser.add_argument("--fans", action="store_true", help="Use separate utterances, changing fan speed and an additional 5 dB condition")
    parser.add_argument("--each-condition", action="store_true", help="With --compare, require more correct single-speaker turns in every acoustic condition")
    args = parser.parse_args()
    if args.each_condition and not args.compare:
        parser.error("--each-condition requires --compare")
    report = evaluate(args)
    print(json.dumps(report,indent=2))
    if args.compare:
        old = json.loads(args.compare.read_text(encoding="utf-8-sig"))
        assert [(s["interviewer"],s["audio_sha256"]) for s in old["sessions"]] == [(s["interviewer"],s["audio_sha256"]) for s in report["sessions"]]
        new = report["counts"]
        assert new["correct"] > old["counts"]["correct"] and not new["swapped"], new
        assert new["unsafe"] <= old["counts"].get("unsafe",0), new
        if args.each_condition:
            def scores(data):
                totals = Counter()
                for session in data["sessions"]:
                    for _, mode, expected, got in session["turns"]:
                        totals[mode] += int(expected == got)
                return totals
            original = scores(old)
            updated = scores(report)
            assert original.keys() == updated.keys()
            assert all(updated[k] > original[k] for k in original), (original, updated)
            assert not new["unsafe"] and not new["interviewer_as_self_before_confirmation"], new
