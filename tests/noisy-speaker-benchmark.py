"""Compare speaker matchers on identical, seeded 16 kHz waveforms; no mic or API."""
import argparse
from collections import Counter
import hashlib
import importlib.util
import json
from pathlib import Path
import wave

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "sample"
CONDITIONS = [("clean", None), ("white", 20), ("white", 10), ("fan", 15), ("fan", 10)]


def read(name):
    with wave.open(str(SAMPLE / (name + ".wav"))) as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (16000, 1, 2)
        return np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32) / 32768


def contaminate(x, kind, snr, rng):
    if snr is None:
        return x
    noise = rng.standard_normal(len(x))
    if kind == "fan":
        t = np.arange(len(x)) / 16000
        noise = np.convolve(noise, np.ones(9) / 3, mode="same") + np.sin(2*np.pi*130*t)
    gain = np.sqrt(np.mean(x*x) / np.mean(noise*noise)) * 10**(-snr/20)
    return (x + noise * gain).astype(np.float32)


def evaluate(matcher, held_out=False):
    refs = dict(candidate=matcher.enroll(read("offline-data-01-a")),
                interviewer=matcher.enroll(read("offline-data-03-q")))
    digest = hashlib.sha256()
    rows = []
    topics = json.loads((SAMPLE / "practice-topics.json").read_text(encoding="utf-8-sig"))
    for ti, (topic, data) in enumerate(topics.items()):
        # Mandarin questions use the same interviewer voice across all four topics.
        indices = [i for i,r in enumerate(data["rounds"],1) if r["qLang"] == "zh"
                   and not (topic == "data" and i == 3)]
        for ci, (kind, snr) in enumerate(CONDITIONS):
            rng = np.random.default_rng(20261211 + 5*ti + ci + (100 if held_out else 0))
            n = indices[(ci + int(held_out)) % len(indices)]
            a = read(f"offline-{topic}-{ci+2+int(held_out):02}-a")[:80000]
            b = read(f"offline-{topic}-{n:02}-q")[:80000]
            size = min(len(a), len(b))
            cases = [("candidate", a), ("interviewer", b),
                     ("unknown", .5*(a[:size]+b[:size])),
                     ("unknown", np.r_[b[:32000], a[:32000]])]
            outcomes = []
            for label, signal in cases:
                x = contaminate(signal, kind, snr, rng)
                digest.update(x.astype("<f4",copy=False).tobytes())
                outcomes.append([label, matcher.role(x, refs)])
            rows.append(dict(topic=topic, noise=kind, snr=snr, turns=outcomes))
    counts = Counter()
    for row in rows:
        for label, got in row["turns"]:
            result = ("held" if got=="unknown" else "unsafe") if label=="unknown" else (
                "correct" if label==got else "confirm" if got=="unknown" else "swapped")
            counts[result] += 1
    return dict(audio_sha256=digest.hexdigest(), counts=counts, groups=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("--implementation", type=Path, default=ROOT/"audio/speaker_roles.py")
    parser.add_argument("--compare", type=Path, help="Prior JSON report on the same inputs. Fail on a safety or coverage regression.")
    parser.add_argument("--held-out", action="store_true", help="Rotate utterances and use a second noise seed.")
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location("subject", args.implementation)
    subject = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(subject)
    report = evaluate(subject.VoiceMatcher(str(args.model)), args.held_out)
    print(json.dumps(report, indent=2))
    if args.compare:
        before = json.loads(args.compare.read_text(encoding="utf-8-sig"))
        assert report["audio_sha256"] == before["audio_sha256"], "Input waveforms changed"
        counts = report["counts"]
        assert not counts["swapped"] and not counts["unsafe"], counts
        assert counts["confirm"] < before["counts"]["confirm"], counts
        for old, new in zip(before["groups"], report["groups"]):
            if old["noise"] == "clean":
                assert old["turns"][:2] == new["turns"][:2], "Clean single-speaker regression"
