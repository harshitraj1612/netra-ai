"""Download only explicitly requested upstream model assets."""
import argparse, os, urllib.request
from pathlib import Path
p=argparse.ArgumentParser()
p.add_argument("--accept-yolo-license",action="store_true")
p.add_argument("--face",action="store_true")
a=p.parse_args()
root=Path(os.getenv("MODEL_DIR","models")); root.mkdir(parents=True,exist_ok=True)
urls={}
if a.accept_yolo_license:
    urls["yolo11n.pt"]="https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt"
if a.face:
    urls["face_landmarker.task"]="https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
if not urls: p.error("Choose --accept-yolo-license and/or --face after reading MODEL_SETUP.md")
for file,url in urls.items():
    dst=root/file; temp=dst.with_suffix(dst.suffix+".part")
    if dst.is_file():
        print("Already installed",dst); continue
    urllib.request.urlretrieve(url,temp); temp.replace(dst)
    print("Downloaded",dst)
