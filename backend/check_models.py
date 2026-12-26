"""Run real load/inference checks and publish file-specific diagnostic status."""
import argparse, json, os, sys, tempfile
import numpy as np
from detection import Detector, MODELS, WEIGHTS, fingerprint

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--require-base",action="store_true")
    p.add_argument("--require-road",action="store_true")
    p.add_argument("--require-hazards",action="store_true")
    args=p.parse_args()
    required={"COCO vehicles and cattle","Driver facial landmarks"} if args.require_base else set()
    if args.require_road: required.add("Road damage (pothole & crack)")
    if args.require_hazards: required.add("Grounding DINO hazard screening")
    results={}
    for camera in ("Road","Driver"):
        d=Detector(camera)
        try:
            states=dict(d.status)
            frame=np.zeros((320,320,3),dtype=np.uint8)
            try:
                d.infer(frame,0.0); d.infer(frame,2.0)
                states={k:"Verified — inference passed" if v=="Loaded" else v for k,v in states.items()}
            except Exception as exc:
                states={k:("Model error: inference check failed: "+str(exc)[:200]) if v=="Loaded" else v for k,v in states.items()}
            for name,status in states.items():
                print(name+": "+status,flush=True)
                previous=results.get(name,{}).get("status","")
                if not previous.startswith("Model error"):
                    results[name]={"status":status,"fingerprint":fingerprint(WEIGHTS[name])}
        finally:
            d.close()
    MODELS.mkdir(parents=True,exist_ok=True)
    fd,path=tempfile.mkstemp(prefix="runtime-check-",dir=MODELS)
    with os.fdopen(fd,"w") as out: json.dump(results,out)
    os.replace(path,MODELS/"runtime-check.json")
    missing=[n for n in required if not results.get(n,{}).get("status","").startswith("Verified")]
    if missing: print("FAILED REQUIRED MODELS: "+", ".join(sorted(missing)),file=sys.stderr)
    return int(bool(missing))
if __name__=="__main__": sys.exit(main())
