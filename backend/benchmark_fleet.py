"""Compare trusted official YOLO11 Nano/Small on identical frames and labeled test data."""
import argparse,json,time,math,hashlib
from pathlib import Path
import cv2
import numpy as np
import torch
from ultralytics import YOLO
from live_detection import MODEL_ROOT

def device():
    if torch.cuda.is_available(): return "cuda:0"
    if hasattr(torch.backends,"mps") and torch.backends.mps.is_available(): return "mps"
    return "cpu"
def sync(d):
    if d.startswith("cuda"): torch.cuda.synchronize()
    elif d=="mps": torch.mps.synchronize()

def frames_from(path,n):
    cap=cv2.VideoCapture(path);frames=[]
    total=int(cap.get(cv2.CAP_PROP_FRAME_COUNT));stride=max(1,total//n)
    i=0
    while len(frames)<n:
        ok,f=cap.read()
        if not ok: break
        if i%stride==0:frames.append(f)
        i+=1
    cap.release()
    if not frames: raise ValueError("No video frames")
    return frames

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--video");p.add_argument("--data",help="YOLO dataset YAML with independent test split")
    p.add_argument("--output",default="fleet-benchmark.json");p.add_argument("--samples",type=int,default=60)
    p.add_argument("--sizes",nargs="+",type=int,default=[320,416,640]);p.add_argument("--confidence",type=float,default=.4)
    p.add_argument("--iou",type=float,default=.7);p.add_argument("--device",default="auto")
    a=p.parse_args()
    if not (a.video or a.data): p.error("Supply --video and/or --data")
    if not 1<=a.samples<=120 or not all(s in (320,416,640) for s in a.sizes):p.error("Samples 1–120; sizes 320,416,640")
    d=device() if a.device=="auto" else a.device
    frames=frames_from(a.video,a.samples) if a.video else []
    out={"device":d,"video":a.video,"labeled_data":a.data,"confidence":a.confidence,"nms_iou":a.iou,
         "notes":"Video timing is local warmed prediction throughput, not camera-to-screen latency. Validation uses test split and standard AP evaluation at low score threshold, not operating-point precision/recall at the live display threshold.","runs":[]}
    for variant in ("n","s"):
        path=MODEL_ROOT/f"yolo11{variant}.pt"
        if not path.is_file():raise FileNotFoundError(str(path)+" (install official weights first)")
        m=YOLO(str(path),task="detect")
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        for size in a.sizes:
            row={"model":path.name,"sha256":digest,"size":size}
            if frames:
                for _ in range(3):m.predict(frames[0],imgsz=size,device=d,conf=a.confidence,iou=a.iou,verbose=False)
                values=[];detections=0
                for f in frames:
                    sync(d);t=time.perf_counter()
                    r=m.predict(f,imgsz=size,device=d,conf=a.confidence,iou=a.iou,verbose=False)[0]
                    sync(d);values.append((time.perf_counter()-t)*1000);detections+=len(r.boxes)
                row["video"]={"frames":len(values),"mean_ms":float(np.mean(values)),"p95_ms":float(np.percentile(values,95)),"prediction_fps":float(1000/np.mean(values)),"boxes":detections}
            if a.data:
                metrics=m.val(data=a.data,split="test",imgsz=size,device=d,batch=1,conf=.001,iou=a.iou,plots=False,verbose=False)
                b=metrics.box
                row["labeled_test"]={"precision":float(b.mp),"recall":float(b.mr),"mAP50":float(b.map50),"mAP50_95":float(b.map)}
                row["per_class"]=[{"class_id":int(k),"precision":float(b.p[i]),"recall":float(b.r[i]),"mAP50":float(b.ap50[i]),"mAP50_95":float(b.ap[i])} for i,k in enumerate(b.ap_class_index)]
            print(json.dumps(row),flush=True);out["runs"].append(row)
    Path(a.output).write_text(json.dumps(out,indent=2))
if __name__=="__main__": main()
