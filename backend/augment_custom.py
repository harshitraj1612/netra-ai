"""Create train-only low-light, rain and dust views for a YOLO detection dataset."""
import argparse, random
from pathlib import Path
import cv2
import numpy as np

def variant(image,kind,rng):
    h,w=image.shape[:2]
    if kind=="low_light":
        gamma=rng.uniform(1.35,2.2);table=np.array([min(255,int(255*((x/255)**gamma))) for x in range(256)],dtype=np.uint8)
        return cv2.LUT(image,table)
    if kind=="rain":
        overlay=np.zeros((h,w,3),dtype=np.uint8)
        for _ in range(max(20,(h*w)//1400)):
            x=rng.randrange(w);y=rng.randrange(h);length=rng.randrange(5,18)
            cv2.line(overlay,(x,y),(max(0,x-3),min(h-1,y+length)),(150,165,175),1)
        return cv2.addWeighted(image,.88,overlay,.30,0)
    if kind=="dust":
        haze=np.full_like(image,(rng.randrange(140,190),rng.randrange(150,205),rng.randrange(160,215)))
        strength=rng.uniform(.12,.28);out=cv2.addWeighted(image,1-strength,haze,strength,0)
        for _ in range(max(10,(h*w)//3000)):
            x=rng.randrange(w);y=rng.randrange(h);r=rng.randrange(1,4);cv2.circle(out,(x,y),r,(190,190,175),-1)
        return out
    raise ValueError(kind)

def main():
    parser=argparse.ArgumentParser();parser.add_argument("dataset",type=Path);parser.add_argument("--seed",type=int,default=1776);args=parser.parse_args()
    source=args.dataset/"images"/"train";labels=args.dataset/"labels"/"train";target=args.dataset/"images"/"train_aug";target_labels=args.dataset/"labels"/"train_aug"
    if not source.is_dir() or not labels.is_dir(): raise SystemExit("Expected images/train and labels/train")
    target.mkdir(parents=True,exist_ok=True);target_labels.mkdir(parents=True,exist_ok=True);rng=random.Random(args.seed);count=0
    for path in sorted(source.iterdir()):
        if path.suffix.lower() not in (".jpg",".jpeg",".png",".webp"):continue
        image=cv2.imread(str(path))
        if image is None:raise SystemExit(f"Cannot decode {path}")
        lab=labels/(path.stem+".txt")
        if not lab.is_file():raise SystemExit(f"Missing labels for {path.name}")
        for kind in ("low_light","rain","dust"):
            augmented=variant(image,kind,rng);out=target/(path.stem+"_"+kind+".jpg")
            if not cv2.imwrite(str(out),augmented):raise SystemExit(f"Could not write {out}")
            (target_labels/(out.stem+".txt")).write_text(lab.read_text());count+=1
    print(f"Created {count} train-only augmented images in {target}; validation and test were not changed.")

if __name__=="__main__":main()
