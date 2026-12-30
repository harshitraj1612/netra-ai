"""Download only explicitly requested official upstream model assets."""
import argparse, os, shutil, sys, time, urllib.request, zipfile
from pathlib import Path

URLS = {
    "yolo11n.pt": "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt",
    "yolo-mirror": "https://huggingface.co/Ultralytics/YOLO11/resolve/main/yolo11n.pt",
    "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
}
def valid_archive(path):
    try:
        with zipfile.ZipFile(path) as z:
            return bool(z.namelist()) and z.testzip() is None
    except (OSError, ValueError, zipfile.BadZipFile):
        return False

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--accept-yolo-license",action="store_true")
    p.add_argument("--face",action="store_true")
    p.add_argument("--force",action="store_true",help="Replace base weights from official sources")
    a=p.parse_args()
    root=Path(os.getenv("MODEL_DIR","models")); root.mkdir(parents=True,exist_ok=True)
    names=[]
    if a.accept_yolo_license: names.append("yolo11n.pt")
    if a.face: names.append("face_landmarker.task")
    if not names: p.error("Review MODEL_SETUP.md and choose --accept-yolo-license and/or --face")
    failures=[]
    for name in names:
        dst=root/name; temp=root/(name+".part")
        if not a.force and valid_archive(dst):
            print("Already installed:",dst,flush=True); continue
        for attempt in range(1,5):
            try:
                print(f"Downloading {name} (attempt {attempt}/4)",flush=True)
                url=URLS["yolo-mirror"] if name=="yolo11n.pt" and attempt>=3 else URLS[name]
                req=urllib.request.Request(url,headers={"User-Agent":"NETRA-AI-model-installer/1.0"})
                with urllib.request.urlopen(req,timeout=60) as response, temp.open("wb") as out:
                    shutil.copyfileobj(response,out,1024*1024)
                if not valid_archive(temp): raise ValueError("Downloaded asset is not a valid model archive")
                temp.replace(dst)
                print("Downloaded:",dst,flush=True)
                break
            except Exception as exc:
                temp.unlink(missing_ok=True)
                print(f"{name}: {exc}",file=sys.stderr,flush=True)
                if attempt==4: failures.append(name)
                else: time.sleep(attempt*2)
    if failures:
        print("Failed: "+", ".join(failures)+". On the host, run bash scripts/repair-models.sh --accept-yolo-license",file=sys.stderr)
        return 1
    return 0

if __name__=="__main__": sys.exit(main())
