"""Run with bundled Python. Supply separate enrollment and held-out WAVs for both speakers."""
from pathlib import Path
import sys
import wave
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "audio"))
from speaker_roles import VoiceMatcher
from worker import to_16k


def read(path):
    with wave.open(path) as w:
        assert w.getsampwidth() == 2
        pcm = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32)/32768
        return to_16k(pcm.reshape(-1,w.getnchannels()).mean(axis=1), w.getframerate())


if __name__ == "__main__":
    model, enroll_a, enroll_b, held_a, held_b = sys.argv[1:]
    matcher = VoiceMatcher(model)
    refs = dict(candidate=matcher.enroll(read(enroll_a)), interviewer=matcher.enroll(read(enroll_b)))
    a,b = read(held_a),read(held_b)
    size = min(len(a),len(b))
    for label, pcm in [("candidate",a), ("interviewer",b), ("unknown",np.r_[a,b]),
                       *(("unknown",(loud[:size]+soft[:size]*10**(db/20))*.5)
                         for loud,soft in [(a,b),(b,a)] for db in [0,-3,-6,-9,-12]), ("unknown",a[:5000]),
                       ("unknown",np.zeros(40000,dtype=np.float32))]:
        actual=matcher.role(pcm, refs)
        assert actual == label,(actual,label)
    print("Two held-out voices, sequential speakers, overlap, short clip and silence passed.")
