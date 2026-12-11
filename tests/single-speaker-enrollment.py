"""Verify candidate-only enrollment, then recognize held-out turns after confirmation."""
import sys
from pathlib import Path
import numpy as np
import runpy
helpers = runpy.run_path(str(Path(__file__).with_name("speaker_roles.py")))
VoiceMatcher, read = helpers["VoiceMatcher"], helpers["read"]

samples = Path(__file__).resolve().parents[1] / "sample"
def clip(name):
    return read(str(samples / f"offline-data-{name}.wav"))

matcher = VoiceMatcher(sys.argv[1])
mine = matcher.enroll(clip("01-a"))
assert matcher.compare_with_me(clip("03-a"), mine) == ("candidate", None)
noise = np.random.default_rng(41).normal(0, .025, 64000).astype(np.float32)
hum = (.04 * np.sin(2*np.pi*160*np.arange(64000)/16000)).astype(np.float32)
for stationary in [noise, np.pad(hum, (16000, 16000))]:
    try:
        matcher.enroll(stationary)
    except ValueError:
        pass
    else:
        raise AssertionError("Stationary noise accepted as a speaker reference")
    assert matcher.compare_with_me(stationary, mine) == ("unknown", None)
for uncertain in [np.zeros(40000, np.float32), clip("03-q")[:8000], np.r_[clip("03-q"), clip("03-a")]]:
    assert matcher.compare_with_me(uncertain, mine) == ("unknown", None)
role, proposal = matcher.compare_with_me(clip("03-q"), mine)
assert role == "unknown" and proposal
refs = dict(candidate=mine, interviewer=proposal)
for name, expected in [("05-q", "interviewer"), ("03-a", "candidate"), ("07-q", "interviewer")]:
    assert matcher.role(clip(name), refs) == expected
print("Candidate enrollment, uncertain clips, confirmation and three held-out turns passed.")
