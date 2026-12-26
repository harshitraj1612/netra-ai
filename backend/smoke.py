"""Black-box HTTP integration test. Pass --video for a real, rights-cleared clip."""
import argparse,csv,io,json,subprocess,tempfile,time
from pathlib import Path
import requests

p=argparse.ArgumentParser()
p.add_argument("--base",default="http://localhost:3000/api")
p.add_argument("--video")
p.add_argument("--expect-coco",action="store_true")
p.add_argument("--expect-cattle",action="store_true")
a=p.parse_args()
base=a.base.rstrip("/")
s=requests.Session()
def call(method,path,**kwargs):
    r=s.request(method,base+path,timeout=180,**kwargs)
    r.raise_for_status(); return r
def upload(path,camera="Road",gps=None):
    with open(path,"rb") as f:
        files={"video":(Path(path).name,f,"video/mp4")}
        if gps: files["gps"]=("gps.csv",gps,"text/csv")
        return call("POST","/jobs",files=files,data={"camera":camera,"bus_id":"smoke-test"}).json()
def wait(id):
    deadline=time.monotonic()+600
    while time.monotonic()<deadline:
        j=call("GET","/jobs/"+id).json()
        if j["status"] in ("completed","failed","cancelled"):
            assert j["status"]=="completed",j
            return j
        time.sleep(1)
    raise TimeoutError("Analysis did not complete")
def exports(id):
    prefix="/jobs/"+id
    video=call("GET",prefix+"/video?download=true")
    assert b"ftyp" in video.content[:40], "Not MP4"
    assert "attachment" in video.headers["Content-Disposition"]
    assert call("GET",prefix+"/pdf").content.startswith(b"%PDF")
    rows=list(csv.DictReader(io.StringIO(call("GET",prefix+"/csv").text)))
    return rows
def main():
    health=call("GET","/health").json();print("Models:",health["models"],flush=True)
    bad=s.post(base+"/jobs",files={"video":("corrupt.mp4",b"not a video","video/mp4")},data={"camera":"Road"},timeout=30)
    assert bad.status_code==400,bad.text
    with tempfile.TemporaryDirectory() as td:
        sample=Path(td)/"fixture.mp4"
        subprocess.run(["ffmpeg","-y","-loglevel","error","-f","lavfi","-i","color=c=black:s=320x240:r=10:d=2",
         "-c:v","libx264","-pix_fmt","yuv420p",str(sample)],check=True)
        # A blank fixture tests plumbing, not accuracy. No fake detection assertions.
        j=upload(sample); id=j["id"];assert j["status"]=="uploaded"
        assert b"ftyp" in call("GET","/jobs/"+id+"/preview").content[:40]
        call("POST","/jobs/"+id+"/start");r=wait(id)["result"]
        assert r["frames"]>0 and r["sampled_frames"]>0 and not r["events"],r
        assert not exports(id)
        assert all(e["gps"] is None for e in r["events"])
        assert any(x["id"]==id for x in call("GET","/jobs").json())
        cancelled=upload(sample,camera="Driver")["id"]
        assert call("POST","/jobs/"+cancelled+"/cancel").json()["status"]=="cancelled"
        assert s.post(base+"/jobs/"+cancelled+"/start",timeout=15).status_code==409
        print("PASS: invalid upload, valid upload, preview, queue, processing, MP4/CSV/PDF, history, cancel",flush=True)
    if a.video:
        # No location supplied: even known filming locations must not appear.
        j=upload(a.video);id=j["id"];call("POST","/jobs/"+id+"/start");r=wait(id)["result"]
        if a.expect_coco:
            assert r["models"]["COCO vehicles and cattle"]=="Loaded",r["models"]
            assert r["peak_vehicles"] and r["peak_vehicles"]>0,r
        if a.expect_cattle:
            assert r["models"]["COCO vehicles and cattle"]=="Loaded",r["models"]
            assert any(e["type"]=="cattle" for e in r["events"]),r
        assert all(e["gps"] is None for e in r["events"])
        for index,e in enumerate(r["events"]):
            assert call("GET",f"/jobs/{id}/snapshots/{index}").content.startswith(b"\xff\xd8")
        assert len(exports(id))==len(r["events"])
        print("PASS: real video",json.dumps({"frames":r["frames"],"sampled":r["sampled_frames"],
             "peak_vehicles":r["peak_vehicles"],"events":len(r["events"]),"models":r["models"]}),flush=True)
        print("Accuracy not measured: video is not frame-labelled ground truth.",flush=True)
if __name__=="__main__": main()
