"""Verify official live weights and the ByteTrack pipeline, not detection accuracy."""
import argparse, json
import cv2
import numpy as np
from live_detection import MODEL_ROOT, initialize, detect

p=argparse.ArgumentParser()
p.add_argument("--model",choices=["nano","small"],required=True)
a=p.parse_args()
path=MODEL_ROOT/("yolo11n.pt" if a.model=="nano" else "yolo11s.pt")
if not path.is_file():
    raise SystemExit("Missing "+str(path))
device,tracker=initialize(path,True)
ok,raw=cv2.imencode(".jpg",np.zeros((320,320,3),dtype=np.uint8))
assert ok
for _ in range(2):
    result=detect(raw.tobytes(),320,path,tracker,.5,.7,.3)
    assert result["type"]=="result"
print(json.dumps({"model":a.model,"device":device,"status":"Verified — inference and tracker execution passed"}))
