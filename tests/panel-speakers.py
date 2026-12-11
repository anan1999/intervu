"""Two distinct interviewers share one role; exercise enrollment and held-out voices."""
import json
from pathlib import Path
import runpy
import sys
import numpy as np
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/"audio"))
from speaker_roles import VoiceMatcher
read=runpy.run_path(str(Path(__file__).with_name("real-speaker-benchmark.py")))["recordings"]
corpus,model=map(Path,sys.argv[1:])
m=VoiceMatcher(str(model))
mine=read(corpus/"4970")
ref=m.enroll(mine[0][1])
for ids in [("3729","260"),("4992","237")]:
    roster=[]
    people=[read(corpus/i) for i in ids]
    for person in people:
        for _,sample in person[:4]:
            role,proposal=m.panel_turn(sample,ref,tuple(roster))
            assert role != "candidate"
            if proposal is not None:
                assert role=="unknown"
                roster.append(proposal)
                break
        else:
            raise AssertionError(f"No confirmable sample for {ids}")
    results={}
    for label,person in zip(("candidate",*ids),(mine,*people)):
        expected="candidate" if label=="candidate" else "interviewer"
        roles=[m.panel_turn(x,ref,tuple(roster))[0] for _,x in person[4:8]]
        assert expected in roles and set(roles)<={expected,"unknown"},(ids,label,roles)
        results[label]=roles
    mixed=np.r_[people[0][7][1][:40000],mine[7][1][40000:]]
    assert m.panel_turn(mixed,ref,tuple(roster))[0]=="unknown"
    print(json.dumps(results),flush=True)
