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
for uncertain in [np.zeros(40000, np.float32), clip("03-q")[:8000], np.r_[clip("03-q"), clip("03-a")]]:
    assert matcher.compare_with_me(uncertain, mine) == ("unknown", None)
role, proposal = matcher.compare_with_me(clip("03-q"), mine)
assert role == "unknown" and proposal
refs = dict(candidate=mine, interviewer=proposal)
for name, expected in [("05-q", "interviewer"), ("03-a", "candidate"), ("07-q", "interviewer")]:
    assert matcher.role(clip(name), refs) == expected
print("Candidate enrollment, uncertain clips, confirmation and three held-out turns passed.")
