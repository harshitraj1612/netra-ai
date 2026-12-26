"""Run an actual model-load and inference smoke check; not an accuracy benchmark."""
import argparse, json, sys
import numpy as np
from detection import Detector

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--require-base",action="store_true")
    args=p.parse_args()
    required={"Road":"COCO vehicles and cattle","Driver":"Driver facial landmarks"}
    failed=False
    for camera,base in required.items():
        d=Detector(camera)
        try:
            print(camera+": "+json.dumps(d.status),flush=True)
            if d.status.get(base)!="Loaded":
                failed=True
                continue
            # Blank frame is a runtime/shape check only, not an accuracy test.
            frame=np.zeros((320,320,3),dtype=np.uint8)
            d.infer(frame,0.0)
            d.infer(frame,0.2)
            print("PASS: "+base+" loaded and processed two test frames",flush=True)
        except Exception as exc:
            failed=True
            print("FAIL: "+base+": "+str(exc),file=sys.stderr,flush=True)
        finally:
            d.close()
    print("Custom hazard models require separate trained weights; no accuracy claim.",flush=True)
    return 1 if failed and args.require_base else 0

if __name__=="__main__": sys.exit(main())
