import csv, io, json, math, os, sqlite3, subprocess, threading, time, uuid
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from collections import Counter
import cv2
from defusedxml import ElementTree
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from detection import Detector, model_status, gps_at

ROOT=Path(os.getenv("DATA_DIR","data"))
ROOT.mkdir(parents=True,exist_ok=True)
DB=ROOT/"netra.sqlite3"
LIMIT=500*1024*1024
WAKE=threading.Event()
STOP=threading.Event()

def db():
    c=sqlite3.connect(DB,timeout=30)
    c.row_factory=sqlite3.Row
    return c

def init():
    with closing(db()) as c, c:
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("""CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, filename TEXT,
          camera TEXT, metadata TEXT, gps TEXT, status TEXT, progress INTEGER,
          stage TEXT, error TEXT, created TEXT, result TEXT)""")
        c.execute("UPDATE jobs SET status='failed',stage='Interrupted',error='Server restarted during analysis' WHERE status IN ('running','cancelling')")

def get(id):
    with closing(db()) as c:
        row=c.execute("SELECT * FROM jobs WHERE id=?",(id,)).fetchone()
    if not row: raise HTTPException(404,"Analysis not found")
    d=dict(row)
    for k in ("metadata","gps","result"): d[k]=json.loads(d[k]) if d[k] else None
    return d

def update(id,**values):
    with closing(db()) as c,c:
        c.execute("UPDATE jobs SET "+",".join(k+"=?" for k in values)+" WHERE id=?",(*values.values(),id))

def parse_gps(raw,name,start):
    pts=[]
    def add(t,lat,lon):
        t,lat,lon=map(float,(t,lat,lon))
        if not all(map(math.isfinite,(t,lat,lon))) or not (-90<=lat<=90 and -180<=lon<=180):
            raise ValueError("Invalid GPS coordinate or time")
        if t>=0: pts.append([t,lat,lon])
    if name.lower().endswith(".csv"):
        for row in csv.DictReader(io.StringIO(raw.decode("utf-8-sig"))):
            add(row["seconds"],row["lat"],row["lon"])
    elif name.lower().endswith(".gpx"):
        if not start: raise ValueError("GPX requires the actual video start time with timezone")
        origin=datetime.fromisoformat(start.replace("Z","+00:00"))
        if origin.tzinfo is None: raise ValueError("GPS start time needs a timezone")
        for p in ElementTree.fromstring(raw).findall(".//{*}trkpt"):
            stamp=p.find("{*}time")
            if stamp is not None and stamp.text:
                dt=datetime.fromisoformat(stamp.text.replace("Z","+00:00"))
                add((dt-origin).total_seconds(),p.attrib["lat"],p.attrib["lon"])
    else: raise ValueError("GPS file must be CSV or GPX")
    if not pts: raise ValueError("No valid GPS points at or after video start")
    return sorted(pts)

@asynccontextmanager
async def lifespan(app):
    init(); STOP.clear()
    th=threading.Thread(target=worker,daemon=True); th.start()
    yield
    STOP.set(); WAKE.set(); th.join(timeout=3)

app=FastAPI(title="Netra AI",lifespan=lifespan)

@app.get("/api/health")
def health(): return {"status":"ok","models":model_status()}

@app.get("/api/jobs")
def history():
    with closing(db()) as c:
        rows=c.execute("SELECT id,filename,camera,status,progress,stage,error,created FROM jobs ORDER BY created DESC").fetchall()
    return [dict(r) for r in rows]

@app.post("/api/jobs",status_code=201)
async def upload(video:UploadFile=File(...),camera:str=Form(...),bus_id:str=Form(""),
                 route:str=Form(""),start_time:str=Form(""),gps:UploadFile|None=File(None)):
    filename=Path(video.filename or "").name
    ext=Path(filename).suffix.lower()
    if ext not in (".mp4",".mov",".avi",".mkv"): raise HTTPException(400,"Choose MP4, MOV, AVI or MKV")
    if camera not in ("Road","Driver"): raise HTTPException(400,"Choose Road or Driver")
    if len(bus_id)>200 or len(route)>200: raise HTTPException(400,"Metadata too long")
    if gps:
        try:
            raw=await gps.read(5*1024*1024+1)
            if len(raw)>5*1024*1024: raise ValueError("GPS file exceeds 5 MB")
            pts=parse_gps(raw,gps.filename or "",start_time)
        except Exception as exc: raise HTTPException(400,"GPS: "+str(exc)) from exc
    else: pts=[]
    id=uuid.uuid4().hex; folder=ROOT/id; folder.mkdir()
    path=folder/("input"+ext); size=0
    try:
        with path.open("wb") as f:
            while chunk:=await video.read(1024*1024):
                size+=len(chunk)
                if size>LIMIT: raise HTTPException(413,"Maximum video size is 500 MB")
                f.write(chunk)
        cap=cv2.VideoCapture(str(path))
        ok,frame=cap.read(); cap.release()
        if not ok: raise HTTPException(400,"Video is empty, corrupt or uses an unsupported codec")
        meta={"bus_id":bus_id,"route":route,"start_time":start_time,"bytes":size,"input":path.name}
        with closing(db()) as c,c:
            c.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)",(id,filename,camera,json.dumps(meta),json.dumps(pts),
                "uploaded",0,"Ready to analyse",None,datetime.now(timezone.utc).isoformat(),None))
        return get(id)
    except Exception:
        import shutil
        shutil.rmtree(folder,ignore_errors=True)
        raise
    finally:
        await video.close()

@app.get("/api/jobs/{id}")
def details(id:str): return get(id)

@app.post("/api/jobs/{id}/start")
def start(id:str):
    get(id)
    with closing(db()) as c,c:
        n=c.execute("UPDATE jobs SET status='queued',stage='Waiting for worker',progress=0,error=NULL WHERE id=? AND status='uploaded'",(id,)).rowcount
    if not n: raise HTTPException(409,"Analysis already started")
    WAKE.set(); return get(id)

@app.post("/api/jobs/{id}/cancel")
def cancel(id:str):
    get(id)
    with closing(db()) as c,c:
        c.execute("UPDATE jobs SET status=CASE WHEN status='running' THEN 'cancelling' ELSE 'cancelled' END,stage='Cancellation requested' WHERE id=? AND status IN ('uploaded','queued','running')",(id,))
    return get(id)

def check(id):
    if STOP.is_set() or get(id)["status"]=="cancelling": raise InterruptedError("Analysis cancelled")

def worker():
    while not STOP.is_set():
        with closing(db()) as c,c:
            row=c.execute("SELECT id FROM jobs WHERE status='queued' ORDER BY created LIMIT 1").fetchone()
            if row:
                id=row["id"]
                claimed=c.execute("UPDATE jobs SET status='running',stage='Loading models' WHERE id=? AND status='queued'",(id,)).rowcount
            else: claimed=0
        if not claimed:
            WAKE.wait(1); WAKE.clear(); continue
        try: analyse(id)
        except InterruptedError:
            update(id,status="cancelled",stage="Cancelled")
        except Exception as exc:
            update(id,status="failed",stage="Analysis failed",error=str(exc)[:500])

def analyse(id):
    job=get(id); folder=ROOT/id
    detector=Detector(job["camera"])
    cap=cv2.VideoCapture(str(folder/job["metadata"]["input"]))
    writer=None
    try:
        fps=cap.get(cv2.CAP_PROP_FPS)
        if not math.isfinite(fps) or fps<=0: raise ValueError("Video frame rate unavailable")
        total=int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        ok,frame=cap.read()
        if not ok: raise ValueError("Cannot decode video")
        h,w=frame.shape[:2]
        # Keep all frames; infer on approximately 5 fps, no stale boxes on unsampled frames.
        stride=max(1,int(fps/5))
        width,height=w-(w%2),h-(h%2)
        writer=cv2.VideoWriter(str(folder/"intermediate.mp4"),cv2.VideoWriter_fourcc(*"mp4v"),fps,(width,height))
        if not writer.isOpened(): raise ValueError("Cannot open video encoder")
        events=[]; last={}; sampled=0; counts=[]; i=0
        update(id,stage="Detecting objects and annotating frames")
        while ok:
            if i%stride==0:
                check(id)
                t=i/fps
                dets,count=detector.infer(frame,t); sampled+=1
                if detector.status.get("COCO vehicles and cattle")=="Loaded": counts.append(count)
                for d in dets:
                    x1,y1,x2,y2=d["box"]; label=d["type"]
                    cv2.rectangle(frame,(x1,y1),(x2,y2),(100,240,160),2)
                    conf=d["confidence"]
                    caption=label+(f" {conf:.2f}" if conf is not None else " (heuristic)")
                    cv2.putText(frame,caption,(max(0,x1),max(18,y1-5)),cv2.FONT_HERSHEY_SIMPLEX,.55,(100,240,160),2)
                for d in dets:
                    label=d["type"]
                    if label.startswith("vehicle:"): continue
                    if t-last.get(label,-1e9)<2: continue
                    last[label]=t
                    if len(events)>=10000: raise ValueError("Event limit reached; split the video into shorter clips")
                    snap=f"event-{len(events)}.jpg"
                    if not cv2.imwrite(str(folder/snap),frame): raise ValueError("Snapshot write failed")
                    events.append({**d,"time":round(t,3),"gps":gps_at(job["gps"],t),"snapshot":snap})
                if total>0: update(id,progress=min(94,int(94*i/total)))
            writer.write(frame[:height,:width])
            i+=1; ok,frame=cap.read()
        writer.release(); writer=None
        cap.release()
        check(id); update(id,progress=95,stage="Encoding browser-compatible MP4")
        proc=subprocess.Popen(["ffmpeg","-nostdin","-y","-loglevel","error","-i",str(folder/"intermediate.mp4"),
          "-c:v","libx264","-preset","fast","-pix_fmt","yuv420p","-movflags","+faststart",str(folder/"annotated.mp4")],
          stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            while proc.poll() is None:
                check(id); time.sleep(.3)
            if proc.returncode: raise ValueError("MP4 encoding failed")
        finally:
            if proc.poll() is None: proc.terminate(); proc.wait()
        (folder/"intermediate.mp4").unlink(missing_ok=True)
        result={"events":events,"models":detector.status,"frames":i,"sampled_frames":sampled,
            "duration":i/fps,"mean_vehicles_per_sample":sum(counts)/len(counts) if counts else None,
            "peak_vehicles":max(counts) if counts else None,"counts":dict(Counter(e["type"] for e in events)),
            "warnings":["Confidence is a model score, not measured accuracy. Severity needs human review.",
              "Physical pothole depth requires calibrated stereo/depth data; no estimate produced.",
              "Driver landmarks are unvalidated screening heuristics, not diagnosis or proof.",
              "Events are sampled observations, not unique tracked incidents. Audio is not retained."]}
        check(id)
        with closing(db()) as c,c:
            n=c.execute("UPDATE jobs SET status='completed',progress=100,stage='Complete',result=? WHERE id=? AND status='running'",(json.dumps(result),id)).rowcount
        if not n: raise InterruptedError()
    finally:
        cap.release()
        if writer: writer.release()
        detector.close()

def finished(id):
    job=get(id)
    if job["status"]!="completed": raise HTTPException(409,"Analysis has not completed")
    return job

@app.get("/api/jobs/{id}/video")
def video(id:str,download:bool=False):
    finished(id)
    return FileResponse(ROOT/id/"annotated.mp4",media_type="video/mp4",
        filename="netra-annotated.mp4" if download else None)

@app.get("/api/jobs/{id}/snapshots/{index}")
def snapshot(id:str,index:int):
    r=finished(id)["result"]["events"]
    if index<0 or index>=len(r): raise HTTPException(404,"Snapshot not found")
    return FileResponse(ROOT/id/r[index]["snapshot"],media_type="image/jpeg")

@app.get("/api/jobs/{id}/csv")
def export_csv(id:str):
    job=finished(id); buf=io.StringIO(); w=csv.writer(buf)
    w.writerow(["type","confidence","severity","video_seconds","latitude","longitude","depth_cm"])
    for e in job["result"]["events"]:
        gps=e["gps"] or {}
        w.writerow([e["type"],e["confidence"],e["severity"],e["time"],gps.get("lat"),gps.get("lon"),e["depth_cm"]])
    return StreamingResponse(iter([buf.getvalue()]),media_type="text/csv",headers={"Content-Disposition":"attachment; filename=netra-events.csv"})

@app.get("/api/jobs/{id}/pdf")
def export_pdf(id:str):
    job=finished(id); r=job["result"]; buf=io.BytesIO(); c=canvas.Canvas(buf,pagesize=A4)
    y=800
    def line(s):
        nonlocal y
        if y<50: c.showPage(); y=800
        c.setFont("Helvetica",10)
        for pos in range(0,max(len(s),1),95):
            if y<50: c.showPage(); c.setFont("Helvetica",10); y=800
            c.drawString(35,y,s[pos:pos+95]); y-=15
    line("NETRA AI | Analysis report")
    line("File: "+job["filename"]); line("Camera: "+job["camera"])
    line("ID: "+id); line("Recorded events: "+str(len(r["events"])))
    line("Frames sampled: "+str(r["sampled_frames"]))
    for name,state in r["models"].items(): line(name+": "+state)
    for warning in r["warnings"]: line(warning)
    for e in r["events"]:
        line(f'{e["time"]:.2f}s | {e["type"]} | score {e["confidence"]} | {e["severity"]}')
        line(str(e["gps"]) if e["gps"] else "Location not available")
    c.save(); return StreamingResponse(iter([buf.getvalue()]),media_type="application/pdf",
      headers={"Content-Disposition":"attachment; filename=netra-report.pdf"})

@app.get("/api/jobs/{id}/preview")
def preview(id:str):
    job=get(id); folder=ROOT/id; dst=folder/"preview.mp4"
    if not dst.exists():
        tmp=folder/("preview-"+uuid.uuid4().hex+".mp4")
        try:
            subprocess.run(["ffmpeg","-nostdin","-y","-loglevel","error","-i",str(folder/job["metadata"]["input"]),
              "-t","20","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2","-an","-c:v","libx264","-preset","ultrafast",
              "-pix_fmt","yuv420p","-movflags","+faststart",str(tmp)],check=True,timeout=120)
            tmp.replace(dst)
        except (subprocess.SubprocessError,OSError) as exc:
            raise HTTPException(422,"Unable to generate browser-compatible preview") from exc
        finally:
            tmp.unlink(missing_ok=True)
    return FileResponse(dst,media_type="video/mp4")
