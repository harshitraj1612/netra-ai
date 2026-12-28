"""Train nano and small custom models, then compare on the held-out test split."""
import argparse,csv,json,os
from pathlib import Path
from ultralytics import YOLO

CLASSES={"garbage_litter","pothole","dog","cattle","goat","other_animal"}
def verify_manifest(path):
    if not path.is_file():raise SystemExit("Dataset manifest is required; do not train on an untracked collection")
    groups={};licenses=set()
    with path.open(newline="",encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            for key in ("path","location_id","capture_day","split","license","license_url","permission"):
                if not row.get(key,"").strip():raise SystemExit(f"Manifest is missing {key} for {row.get('path','an item')}")
            if row["split"] not in {"train","val","test"}:raise SystemExit("Manifest split must be train, val or test")
            group=(row["location_id"].strip(),row["capture_day"].strip());prior=groups.setdefault(group,row["split"])
            if prior!=row["split"]:raise SystemExit(f"Location/day group {group} appears in more than one split")
            licenses.add(row["license"].strip())
    if not groups:raise SystemExit("Dataset manifest is empty")
    if not all(any(groups[key]==split for key in groups) for split in ("train","val","test")):raise SystemExit("Manifest must contain train, val and held-out test groups")
    print("Verified location/day split groups:",len(groups),"sources/licenses:",", ".join(sorted(licenses)))

def metric_report(model_path,data,device,output):
    model=YOLO(str(model_path));metrics=model.val(data=str(data),split="test",imgsz=640,device=device,plots=True,verbose=False)
    names=model.names;box=metrics.box;per={}
    p=getattr(box,"p",[]);r=getattr(box,"r",[]);maps=getattr(box,"maps",[]);indices=getattr(box,"ap_class_index",[])
    if len(indices):
        for i,c in enumerate(indices):
            label=names[int(c)];per[label]={"precision":float(p[i]) if len(p)>i else None,"recall":float(r[i]) if len(r)>i else None,"map50":float(box.ap50[i]) if len(box.ap50)>i else None,"map50_95":float(maps[int(c)]) if len(maps)>int(c) else None}
    timing={k:float(v) for k,v in getattr(metrics,"speed",{}).items()};latency=sum(timing.values());result={"model":str(model_path),"test_split":"test","precision":float(box.mp),"recall":float(box.mr),"map50":float(box.map50),"map50_95":float(box.map),"per_class":per,"speed_ms":timing,"estimated_fps":1000/latency if latency>0 else None,"estimated_latency_ms":latency,"miss_review":"Inspect the saved test confusion matrix and per-class recall; do not infer unmeasured errors."}
    output.write_text(json.dumps(result,indent=2));return result

def main():
    parser=argparse.ArgumentParser();parser.add_argument("--data",type=Path,required=True);parser.add_argument("--manifest",type=Path,required=True);parser.add_argument("--models",type=Path,default=Path(os.getenv("MODEL_DIR","models")));parser.add_argument("--output",type=Path,default=Path("custom-evaluation"));parser.add_argument("--epochs",type=int,default=100);parser.add_argument("--device",default="cpu");parser.add_argument("--imgsz",type=int,default=640);args=parser.parse_args()
    verify_manifest(args.manifest)
    import yaml
    spec=yaml.safe_load(args.data.read_text())
    labels=set(spec.get("names",{}).values() if isinstance(spec.get("names"),dict) else spec.get("names",[]))
    missing=CLASSES-labels
    if missing:raise SystemExit("Dataset names missing required labels: "+", ".join(sorted(missing)))
    args.output.mkdir(parents=True,exist_ok=True);reports=[]
    for scale in ("n","s"):
        start=args.models/f"yolo11{scale}.pt"
        if not start.is_file():raise SystemExit(f"Install reviewed YOLO11{scale} weights at {start}")
        run=args.output/scale
        trained=YOLO(str(start)).train(data=str(args.data),epochs=args.epochs,imgsz=args.imgsz,project=str(run),name="train",exist_ok=True,device=args.device,workers=4,close_mosaic=10,hsv_h=.015,hsv_s=.55,hsv_v=.45,degrees=8,translate=.12,scale=.6,perspective=.0005,fliplr=.5,flipud=0,mosaic=1,mixup=.05,copy_paste=.1,plots=True,verbose=True)
        best=Path(trained.save_dir)/"weights"/"best.pt";report=metric_report(best,args.data,args.device,args.output/f"yolo11{scale}-test.json");reports.append((report,best))
    chosen=max(reports,key=lambda x:x[0]["map50"]);destination=args.models/"netra-custom.pt";destination.parent.mkdir(parents=True,exist_ok=True);destination.write_bytes(chosen[1].read_bytes())
    (args.output/"selected.json").write_text(json.dumps({"selected":str(destination),"selection_metric":"held-out test mAP@0.5","models":[r[0] for r in reports]},indent=2))
    print(f"Selected {chosen[1]} by held-out test mAP@0.5. Report: {args.output/'selected.json'}")

if __name__=="__main__":main()
