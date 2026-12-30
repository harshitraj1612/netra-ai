import csv, io, json, math, os, sqlite3, subprocess, threading, time, uuid, hmac, shutil
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone, timedelta
from pathlib import Path
from collections import Counter
import cv2
from defusedxml import ElementTree
from fastapi import FastAPI, File, Form, HTTPException, UploadFile, Body
from fastapi.responses import FileResponse, StreamingResponse
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas
from detection import Detector, model_status, gps_at

ROOT=Path(os.getenv("DATA_DIR","data"))
ROOT.mkdir(parents=True,exist_ok=True)
DB=ROOT/"netra.sqlite3"
MODEL_ROOT=Path(os.getenv("MODEL_DIR","models"))
ADMIN_PASSWORD=os.getenv("NETRA_ADMIN_PASSWORD","")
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
        try: c.execute("ALTER TABLE jobs ADD COLUMN deleted_at TEXT")
        except sqlite3.OperationalError: pass
        c.execute("""CREATE TABLE IF NOT EXISTS cleanup_batches(id TEXT PRIMARY KEY,created_at TEXT,
          expires_at TEXT,actor TEXT,categories TEXT,operations TEXT,permanent_at TEXT)""")
        c.execute("""CREATE TABLE IF NOT EXISTS cleanup_audit(id TEXT PRIMARY KEY,batch_id TEXT,
          actor TEXT,action TEXT,created_at TEXT,items INTEGER,bytes INTEGER,details TEXT)""")
        c.execute("""CREATE TABLE IF NOT EXISTS review_candidates(id TEXT PRIMARY KEY,camera TEXT,label TEXT,
          score REAL,box TEXT,captured_at TEXT,source TEXT,reviewed_label TEXT,status TEXT,created_at TEXT)""")
        c.execute("UPDATE jobs SET status='failed',stage='Interrupted',error='Server restarted during analysis' WHERE status IN ('running','cancelling')")
    trim_history()

def trim_history(keep=5):
    """Soft-delete analysis records beyond the newest five; keep active work and allow 24h undo."""
    with closing(db()) as c:
        rows=c.execute("SELECT id,status FROM jobs WHERE deleted_at IS NULL ORDER BY created DESC").fetchall()
    keep_ids={r["id"] for r in rows[:keep]}
    protected={"uploaded","queued","running","cancelling"}
    old=[r for r in rows[keep:] if r["id"] not in keep_ids and r["status"] not in protected]
    if not old: return 0
    batch=uuid.uuid4().hex;trash=ROOT/".cleanup-trash"/batch;operations=[];items=0;size=0
    trash.mkdir(parents=True,exist_ok=True)
    try:
        for row in old:
            folder=ROOT/row["id"]
            if folder.exists():
                n,sz=tree_stats(folder);target=trash/"recordings"/row["id"]
                target.parent.mkdir(parents=True,exist_ok=True);shutil.move(str(folder),str(target))
                operations.append({"kind":"recording","job_id":row["id"],"original":str(folder.relative_to(ROOT)),"trash":str(target.relative_to(ROOT)),"old_status":row["status"]})
                items+=n;size+=sz
            with closing(db()) as c,c:
                c.execute("UPDATE jobs SET status='deleted',stage='Soft-deleted beyond five-record history',deleted_at=? WHERE id=? AND status NOT IN ('uploaded','queued','running','cancelling')",(datetime.now(timezone.utc).isoformat(),row["id"]))
        if operations:
            now=datetime.now(timezone.utc)
            with closing(db()) as c,c:
                c.execute("INSERT INTO cleanup_batches VALUES(?,?,?,?,?,?,NULL)",(batch,now.isoformat(),(now+timedelta(hours=24)).isoformat(),"system",json.dumps(["old recordings"]),json.dumps(operations)))
            log_cleanup(batch,"system","automatic keep-five retention",items,size,{"kept":keep,"deletedRecords":len(operations)})
        else: shutil.rmtree(trash,ignore_errors=True)
        return len(operations)
    except Exception:
        # Leave the batch recoverable and visible in the audit log if cleanup partially completes.
        raise

def get(id):
    with closing(db()) as c:
        row=c.execute("SELECT * FROM jobs WHERE id=? AND deleted_at IS NULL",(id,)).fetchone()
    if not row: raise HTTPException(404,"Analysis not found")
    d=dict(row)
    for k in ("metadata","gps","result"): d[k]=json.loads(d[k]) if d[k] else None
    return d

def update(id,**values):
    with closing(db()) as c,c:
        c.execute("UPDATE jobs SET "+",".join(k+"=?" for k in values)+" WHERE id=?",(*values.values(),id))

def manual_gps(latitude,longitude,seconds):
    if not latitude.strip() and not longitude.strip(): return []
    if not latitude.strip() or not longitude.strip() or not seconds.strip():
        raise ValueError("Enter latitude, longitude and known video time")
    try: lat,lon,t=map(float,(latitude,longitude,seconds))
    except ValueError as exc: raise ValueError("GPS values must be numbers") from exc
    if not all(map(math.isfinite,(lat,lon,t))) or not (-90<=lat<=90 and -180<=lon<=180 and t>=0):
        raise ValueError("GPS coordinates or video time out of range")
    return [[t,lat,lon]]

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
from live_detection import router as live_router
app.include_router(live_router)
from live_hazards import router as hazard_router
app.include_router(hazard_router)

@app.get("/api/health")
def health(): return {"status":"ok","models":model_status()}

LAST_CLEANUP_SWEEP=0
CLEANUP_CATEGORIES={"snapshots","event logs","cached frames","exported CSVs","old recordings","model cache","server cache","browser cache"}
def cleanup_auth(data):
    supplied=data.get("password","") if isinstance(data,dict) else ""
    if not ADMIN_PASSWORD or not isinstance(supplied,str) or not hmac.compare_digest(supplied.encode(),ADMIN_PASSWORD.encode()):
        raise HTTPException(401,"Admin re-confirmation failed")
    return os.getenv("NETRA_ADMIN_USER","admin")
def tree_stats(path):
    if not path.exists(): return 0,0
    if path.is_file(): return 1,path.stat().st_size
    count=size=0
    for item in path.rglob("*"):
        if item.is_file():
            try: count+=1;size+=item.stat().st_size
            except OSError: pass
    return count,size
def matching_jobs(data,older_than_days=None):
    with closing(db()) as c: rows=c.execute("SELECT * FROM jobs WHERE deleted_at IS NULL AND status NOT IN ('running','cancelling') ORDER BY created").fetchall()
    start=(data.get("dateFrom") or "")[:10];end=(data.get("dateTo") or "")[:10]
    cutoff=(datetime.now(timezone.utc)-timedelta(days=older_than_days)).isoformat() if older_than_days else None
    return [dict(r) for r in rows if (not start or r["created"][:10]>=start) and (not end or r["created"][:10]<=end) and (not cutoff or r["created"]<cutoff)]
def cleanup_inventory(data):
    categories=data.get("categories") or sorted(CLEANUP_CATEGORIES)
    if not isinstance(categories,list) or any(x not in CLEANUP_CATEGORIES for x in categories): raise HTTPException(400,"Unknown cleanup category")
    days=max(1,min(3650,int(data.get("retentionDays",90))))
    jobs=matching_jobs(data);old=matching_jobs(data,days);items={k:{"items":0,"bytes":0} for k in categories}
    for row in jobs:
        try: result=json.loads(row["result"]) if row["result"] else {}
        except Exception: result={}
        if "event logs" in items:
            events=result.get("events") or [];items["event logs"]["items"]+=len(events);items["event logs"]["bytes"]+=len(json.dumps(events,separators=(",",":")).encode())
        if "snapshots" in items:
            for event in result.get("events") or []:
                rel=event.get("snapshot")
                if not rel: continue
                fp=(ROOT/row["id"]/rel).resolve()
                try: fp.relative_to((ROOT/row["id"]).resolve())
                except ValueError: continue
                if fp.is_file(): items["snapshots"]["items"]+=1;items["snapshots"]["bytes"]+=fp.stat().st_size
    if "old recordings" in items:
        for row in old:
            n,size=tree_stats(ROOT/row["id"]);items["old recordings"]["items"]+=n;items["old recordings"]["bytes"]+=size
    for cat,folder in (("cached frames",ROOT/"cached_frames"),("exported CSVs",ROOT/"exports"),("server cache",ROOT/"cache"),("model cache",MODEL_ROOT)):
        if cat in items:
            n,size=tree_stats(folder);items[cat]={"items":n,"bytes":size}
    if "browser cache" in items: items["browser cache"]={"items":max(0,int(data.get("browserItems",0))),"bytes":max(0,int(data.get("browserBytes",0)))}
    return {"categories":items,"retentionDays":days,"dateFrom":data.get("dateFrom") or None,"dateTo":data.get("dateTo") or None,"protected":{"runningJobs":True,"activeFleetAlerts":True,"unacknowledgedCriticalAlerts":True,"modelWeights":True}}
def log_cleanup(batch,actor,action,items,size,details):
    with closing(db()) as c,c: c.execute("INSERT INTO cleanup_audit VALUES(?,?,?,?,?,?,?,?)",(uuid.uuid4().hex,batch,actor,action,datetime.now(timezone.utc).isoformat(),items,size,json.dumps(details,separators=(",",":"))))
def sweep_cleanup():
    now=datetime.now(timezone.utc).isoformat()
    try:
        with closing(db()) as c,c:
            batches=c.execute("SELECT id,operations FROM cleanup_batches WHERE permanent_at IS NULL AND expires_at<=?",(now,)).fetchall()
            for batch in batches:
                shutil.rmtree(ROOT/".cleanup-trash"/batch["id"],ignore_errors=True)
                for op in json.loads(batch["operations"]):
                    if op.get("kind")=="recording": c.execute("DELETE FROM jobs WHERE id=? AND deleted_at IS NOT NULL",(op["job_id"],))
                c.execute("UPDATE cleanup_batches SET permanent_at=?,operations='[]' WHERE id=?",(now,batch["id"]))
                c.execute("INSERT INTO cleanup_audit VALUES(?,?,?,?,?,?,?,?)",(uuid.uuid4().hex,batch["id"],"system","permanent removal",now,0,0,"24-hour undo window expired"))
    except Exception: pass

@app.post("/api/admin/cleanup/inventory")
def admin_cleanup_inventory(data:dict=Body(...)):
    cleanup_auth(data);return cleanup_inventory(data)

@app.post("/api/admin/cleanup/apply")
def admin_cleanup_apply(data:dict=Body(...)):
    actor=cleanup_auth(data)
    if data.get("confirm")!="CONFIRM": raise HTTPException(400,"Type CONFIRM to run cleanup")
    categories=data.get("categories") or []
    if not isinstance(categories,list) or not categories or any(x not in CLEANUP_CATEGORIES for x in categories): raise HTTPException(400,"Select valid cleanup categories")
    if "model cache" in categories: raise HTTPException(400,"Model weights are protected while cameras and detections may be active")
    inv=cleanup_inventory(data);batch=uuid.uuid4().hex;trash=ROOT/".cleanup-trash"/batch;trash.mkdir(parents=True,exist_ok=True);operations=[];removed=0;size=0;selected=set(categories);jobs=matching_jobs(data);old=matching_jobs(data,inv["retentionDays"])
    try:
        if "event logs" in selected:
            with closing(db()) as c,c:
                for row in jobs:
                    if not row["result"]: continue
                    result=json.loads(row["result"]);events=result.get("events") or []
                    if not events: continue
                    operations.append({"kind":"events","job_id":row["id"],"old_result":row["result"]});result["events"]=[];result["counts"]={};c.execute("UPDATE jobs SET result=? WHERE id=? AND status NOT IN ('running','cancelling')",(json.dumps(result),row["id"]));removed+=len(events);size+=len(row["result"].encode())
        if "snapshots" in selected:
            for row in jobs:
                try: result=json.loads(row["result"]) if row["result"] else {}
                except Exception: result={}
                for event in result.get("events") or []:
                    rel=event.get("snapshot")
                    if not rel: continue
                    original=(ROOT/row["id"]/rel).resolve()
                    try: original.relative_to((ROOT/row["id"]).resolve())
                    except ValueError: continue
                    if not original.is_file(): continue
                    target=trash/"snapshots"/row["id"]/rel;target.parent.mkdir(parents=True,exist_ok=True);n=original.stat().st_size;shutil.move(str(original),str(target));operations.append({"kind":"file","original":str(original.relative_to(ROOT)),"trash":str(target.relative_to(ROOT))});removed+=1;size+=n
        if "old recordings" in selected:
            with closing(db()) as c,c:
                for row in old:
                    folder=ROOT/row["id"]
                    if not folder.exists(): continue
                    n,sz=tree_stats(folder);target=trash/"recordings"/row["id"];target.parent.mkdir(parents=True,exist_ok=True);shutil.move(str(folder),str(target));operations.append({"kind":"recording","job_id":row["id"],"original":str(folder.relative_to(ROOT)),"trash":str(target.relative_to(ROOT)),"old_status":row["status"]});c.execute("UPDATE jobs SET status='deleted',stage='Soft-deleted for cleanup undo',deleted_at=? WHERE id=? AND status NOT IN ('running','cancelling')",(datetime.now(timezone.utc).isoformat(),row["id"]));removed+=n;size+=sz
        for category,directory in (("cached frames",ROOT/"cached_frames"),("exported CSVs",ROOT/"exports"),("server cache",ROOT/"cache")):
            if category in selected and directory.exists():
                n,sz=tree_stats(directory);target=trash/category.replace(" ","-");target.parent.mkdir(parents=True,exist_ok=True);shutil.move(str(directory),str(target));operations.append({"kind":"directory","original":str(directory.relative_to(ROOT)),"trash":str(target.relative_to(ROOT))});removed+=n;size+=sz
        with closing(db()) as c,c: c.execute("INSERT INTO cleanup_batches VALUES(?,?,?,?,?,?,NULL)",(batch,datetime.now(timezone.utc).isoformat(),(datetime.now(timezone.utc)+timedelta(hours=24)).isoformat(),actor,json.dumps(categories),json.dumps(operations)))
        log_cleanup(batch,actor,"soft delete",removed,size,{"categories":categories,"dateFrom":data.get("dateFrom"),"dateTo":data.get("dateTo"),"retentionDays":inv["retentionDays"]})
    except Exception as exc: raise HTTPException(500,"Cleanup did not complete: "+str(exc)[:180]) from exc
    return {"batchId":batch,"items":removed,"bytes":size,"undoExpiresAt":(datetime.now(timezone.utc)+timedelta(hours=24)).isoformat()}

@app.post("/api/admin/cleanup/undo")
def admin_cleanup_undo(data:dict=Body(...)):
    actor=cleanup_auth(data);batch=data.get("batchId")
    with closing(db()) as c: row=c.execute("SELECT * FROM cleanup_batches WHERE id=? AND permanent_at IS NULL",(batch,)).fetchone()
    if not row: raise HTTPException(404,"Undo batch not found or already permanent")
    if row["expires_at"]<=datetime.now(timezone.utc).isoformat(): raise HTTPException(410,"The 24-hour undo window has expired")
    for op in reversed(json.loads(row["operations"])):
        if op["kind"]=="events":
            with closing(db()) as c,c: c.execute("UPDATE jobs SET result=?,deleted_at=NULL WHERE id=?",(op["old_result"],op["job_id"]))
        elif op["kind"] in ("file","directory","recording"):
            source=ROOT/op["trash"];destination=ROOT/op["original"]
            if source.exists(): destination.parent.mkdir(parents=True,exist_ok=True);shutil.move(str(source),str(destination))
            if op["kind"]=="recording":
                with closing(db()) as c,c: c.execute("UPDATE jobs SET status=?,stage='Restored by admin',deleted_at=NULL WHERE id=?",(op.get("old_status","uploaded"),op["job_id"]))
    with closing(db()) as c,c: c.execute("UPDATE cleanup_batches SET permanent_at=? WHERE id=?",(datetime.now(timezone.utc).isoformat(),batch))
    log_cleanup(batch,actor,"undo",0,0,{"restored":True});return {"ok":True,"batchId":batch}

@app.post("/api/admin/cleanup/audit")
def admin_cleanup_audit(data:dict=Body(...)):
    actor=cleanup_auth(data)
    if data.get("action"):
        action=str(data["action"])[:80];items=max(0,int(data.get("items",0)));size=max(0,int(data.get("bytes",0)))
        log_cleanup(None,actor,action,items,size,{"client":"browser","categories":data.get("categories",[])})
        return {"ok":True}
    with closing(db()) as c: rows=c.execute("SELECT actor,action,created_at,items,bytes,details,batch_id FROM cleanup_audit ORDER BY created_at DESC LIMIT 250").fetchall()
    return [dict(r) for r in rows]

@app.get("/api/review-queue")
def review_queue():
    with closing(db()) as c: rows=c.execute("SELECT * FROM review_candidates ORDER BY created_at DESC LIMIT 1000").fetchall()
    return [{**dict(r),"box":json.loads(r["box"])} for r in rows]

@app.post("/api/review-queue",status_code=201)
def add_review_candidate(data:dict=Body(...)):
    label=str(data.get("label", ""))[:100];camera=data.get("camera");score=data.get("score");box=data.get("box")
    if not label or camera not in ("Road","Driver") or not isinstance(score,(int,float)) or not .1<=score<=.95: raise HTTPException(400,"Invalid review candidate")
    if not isinstance(box,list) or len(box)!=4 or any(not isinstance(x,(int,float)) or not 0<=x<=1 for x in box): raise HTTPException(400,"Invalid candidate box")
    created=datetime.now(timezone.utc).isoformat();captured=str(data.get("captured_at",created))[:40];source=str(data.get("source","live model"))[:80];key=uuid.uuid4().hex
    with closing(db()) as c,c: c.execute("INSERT INTO review_candidates VALUES(?,?,?,?,?,?,?,?,?,?)",(key,camera,label,float(score),json.dumps(box),captured,source,None,"pending",created))
    return {"id":key,"status":"pending"}

@app.patch("/api/review-queue/{candidate_id}")
def label_review_candidate(candidate_id:str,data:dict=Body(...)):
    reviewed=str(data.get("reviewed_label", ""))[:100];status="false_positive" if reviewed=="false positive" else "labeled" if reviewed else "pending"
    with closing(db()) as c,c: n=c.execute("UPDATE review_candidates SET reviewed_label=?,status=? WHERE id=?",(reviewed or None,status,candidate_id)).rowcount
    if not n:raise HTTPException(404,"Review candidate not found")
    return {"id":candidate_id,"reviewed_label":reviewed or None,"status":status}

@app.delete("/api/review-queue/{candidate_id}")
def remove_review_candidate(candidate_id:str):
    with closing(db()) as c,c: n=c.execute("DELETE FROM review_candidates WHERE id=?",(candidate_id,)).rowcount
    if not n:raise HTTPException(404,"Review candidate not found")
    return {"ok":True}

@app.get("/api/jobs")
def history():
    with closing(db()) as c:
        rows=c.execute("SELECT id,filename,camera,status,progress,stage,error,created,metadata FROM jobs WHERE deleted_at IS NULL ORDER BY created DESC").fetchall()
    return [{**dict(r),"metadata":json.loads(r["metadata"]) if r["metadata"] else {}} for r in rows]

@app.get("/api/overview")
def overview(bus_id: str = "", route: str = ""):
    # Apply exact metadata filters before the 100-job evidence window.
    if len(bus_id)>200 or len(route)>200:
        raise HTTPException(400,"Filter too long")
    filters=[]; args=[]
    if bus_id:
        filters.append("COALESCE(json_extract(metadata,'$.bus_id'),'')=?");args.append(bus_id)
    if route:
        filters.append("COALESCE(json_extract(metadata,'$.route'),'')=?");args.append(route)
    where=(" WHERE "+" AND ".join(filters)) if filters else ""
    completed=where+(" AND " if where else " WHERE ")+"status='completed' AND result IS NOT NULL"
    with closing(db()) as c:
        rows=c.execute("SELECT id,filename,camera,created,metadata,result FROM jobs"+completed+" ORDER BY created DESC LIMIT 100",args).fetchall()
        states=dict(c.execute("SELECT status,COUNT(*) FROM jobs"+where+" GROUP BY status",args).fetchall())
        catalog=[dict(r) for r in c.execute("SELECT DISTINCT COALESCE(json_extract(metadata,'$.bus_id'),'') AS bus_id,COALESCE(json_extract(metadata,'$.route'),'') AS route FROM jobs ORDER BY bus_id,route LIMIT 2000").fetchall()]
    counts=Counter(); fleet={}; recent=[]; mapped=0; seconds=0; frames=0
    for row in rows:
        meta=json.loads(row["metadata"] or "{}")
        result=json.loads(row["result"])
        bus=meta.get("bus_id") or ""
        events=result.get("events",[])
        counts.update(e["type"] for e in events)
        mapped+=sum(e.get("gps") is not None for e in events)
        seconds+=result.get("duration",0)
        frames+=result.get("sampled_frames",0)
        if bus:
            item=fleet.setdefault(bus,{"bus_id":bus,"videos":0,"events":0,"last_upload":row["created"],"route":meta.get("route") or "", "job_id":row["id"]})
            item["videos"]+=1; item["events"]+=len(events)
        # Most recent uploads first, then newest timestamp in each clip.
        for index in range(len(events)-1,-1,-1):
            if len(recent)>=500: break
            e=events[index]
            recent.append({**{k:e.get(k) for k in ("type","time","gps","confidence","severity","source")},"job_id":row["id"],"index":index,"camera":row["camera"],"filename":row["filename"],"bus_id":bus,"route":meta.get("route") or "","uploaded":row["created"]})
    return {"jobs":states,"completed_window":len(rows),"window_limit":100,"event_limit":500,
            "counts":dict(counts),"events":recent,"mapped_events":mapped,"video_seconds":seconds,
            "sampled_frames":frames,"fleet":list(fleet.values()),"coordination":catalog}

@app.post("/api/jobs",status_code=201)
async def upload(video:UploadFile=File(...),camera:str=Form(...),bus_id:str=Form(""),
                 route:str=Form(""),start_time:str=Form(""),gps:UploadFile|None=File(None),
                 latitude:str=Form(""),longitude:str=Form(""),gps_seconds:str=Form("0")):
    filename=Path(video.filename or "").name
    ext=Path(filename).suffix.lower()
    if ext not in (".mp4",".mov",".avi",".mkv"): raise HTTPException(400,"Choose MP4, MOV, AVI or MKV")
    if camera not in ("Road","Driver"): raise HTTPException(400,"Choose Road or Driver")
    if len(bus_id)>200 or len(route)>200: raise HTTPException(400,"Metadata too long")
    gps_source="Not provided"; manual=None
    if gps and (latitude.strip() or longitude.strip()): raise HTTPException(400,"Choose a GPS file or manual coordinates, not both")
    if gps:
        try:
            raw=await gps.read(5*1024*1024+1)
            if len(raw)>5*1024*1024: raise ValueError("GPS file exceeds 5 MB")
            pts=parse_gps(raw,gps.filename or "",start_time)
            gps_source="Synchronized "+Path(gps.filename or "").suffix.upper().lstrip(".")+" file"
        except Exception as exc: raise HTTPException(400,"GPS: "+str(exc)) from exc
    else:
        try: pts=manual_gps(latitude,longitude,gps_seconds)
        except ValueError as exc: raise HTTPException(400,"GPS: "+str(exc)) from exc
        if pts:
            gps_source="Manually supplied timed point (unverified)"
            manual={"seconds":pts[0][0],"lat":pts[0][1],"lon":pts[0][2]}
    id=uuid.uuid4().hex; folder=ROOT/id; folder.mkdir()
    path=folder/("input"+ext); size=0
    try:
        with path.open("wb") as f:
            while chunk:=await video.read(1024*1024):
                size+=len(chunk)
                if size>LIMIT: raise HTTPException(413,"Maximum video size is 500 MB")
                f.write(chunk)
        cap=cv2.VideoCapture(str(path))
        ok,frame=cap.read(); fps=cap.get(cv2.CAP_PROP_FPS); frame_count=cap.get(cv2.CAP_PROP_FRAME_COUNT); cap.release()
        if not ok: raise HTTPException(400,"Video is empty, corrupt or uses an unsupported codec")
        if manual and fps>0 and frame_count>0 and manual["seconds"]>=frame_count/fps: raise HTTPException(400,"GPS video time is outside the video duration")
        meta={"bus_id":bus_id.strip().upper(),"route":route.strip(),"start_time":start_time,"bytes":size,"input":path.name,"gps_source":gps_source,"manual_gps":manual}
        with closing(db()) as c,c:
            c.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?,?)",(id,filename,camera,json.dumps(meta),json.dumps(pts),
                "uploaded",0,"Ready to analyse",None,datetime.now(timezone.utc).isoformat(),None))
        trim_history()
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
    global LAST_CLEANUP_SWEEP
    while not STOP.is_set():
        if time.time()-LAST_CLEANUP_SWEEP>60:
            LAST_CLEANUP_SWEEP=time.time();sweep_cleanup()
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

def overlap_box(a,b):
    x=max(0,min(a[2],b[2])-max(a[0],b[0]));y=max(0,min(a[3],b[3])-max(a[1],b[1]))
    area=x*y;union=max(1,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-area)
    return area/union

def update_video_tracks(tracks,detections,now,next_id):
    pairs=[]
    for i,d in enumerate(detections):
        for j,tr in enumerate(tracks):
            if d["type"]==tr["type"]:pairs.append((overlap_box(d["box"],tr["box"]),i,j))
    used_d=set();used_t=set()
    for iou,i,j in sorted(pairs,reverse=True):
        if iou<.12 or i in used_d or j in used_t:continue
        d=detections[i];tr=tracks[j];tr["box"]=[round(.35*a+.65*b) for a,b in zip(tr["box"],d["box"])];tr["score"]=d["confidence"];tr["seen"]=now;tr["source"]=d.get("source","");used_d.add(i);used_t.add(j)
    for i,d in enumerate(detections):
        if i in used_d:continue
        tracks.append({"id":next_id,"type":d["type"],"box":d["box"],"score":d["confidence"],"seen":now,"source":d.get("source","")});next_id+=1
    return [tr for tr in tracks if now-tr["seen"]<=.4],next_id

def draw_video_tracks(frame,tracks,now):
    for tr in tracks:
        age=max(0,now-tr["seen"])
        if age>.4:continue
        x1,y1,x2,y2=tr["box"];color=(100,240,160);alpha=max(.45,1-age/.8)
        overlay=frame.copy();cv2.rectangle(overlay,(x1,y1),(x2,y2),color,2)
        caption=tr["type"]+(f" {tr['score']:.2f}" if tr["score"] is not None else " (heuristic)")
        cv2.putText(overlay,caption,(max(0,x1),max(18,y1-5)),cv2.FONT_HERSHEY_SIMPLEX,.55,color,2)
        cv2.addWeighted(overlay,alpha,frame,1-alpha,0,frame)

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
        # Keep all frames and carry smoothed boxes across unsampled intervals.
        stride=max(1,int(fps/5))
        width,height=w-(w%2),h-(h%2)
        writer=cv2.VideoWriter(str(folder/"intermediate.mp4"),cv2.VideoWriter_fourcc(*"mp4v"),fps,(width,height))
        if not writer.isOpened(): raise ValueError("Cannot open video encoder")
        events=[]; last={}; sampled=0; counts=[]; i=0;tracks=[];next_track=1
        update(id,stage="Detecting objects and annotating frames")
        while ok:
            sample_dets=[];sample_time=i/fps
            if i%stride==0:
                check(id)
                t=i/fps
                dets,count=detector.infer(frame,t); sampled+=1
                tracks,next_track=update_video_tracks(tracks,dets,t,next_track);sample_dets=dets;sample_time=t
                if detector.status.get("COCO vehicles and cattle")=="Loaded": counts.append(count)
                if total>0: update(id,progress=min(94,int(94*i/total)))
            draw_video_tracks(frame,tracks,sample_time)
            if sample_dets:
                for d in sample_dets:
                    label=d["type"]
                    if label.startswith("vehicle:"): continue
                    if sample_time-last.get(label,-1e9)<2: continue
                    last[label]=sample_time
                    if len(events)>=10000: raise ValueError("Event limit reached; split the video into shorter clips")
                    snap=f"event-{len(events)}.jpg"
                    if not cv2.imwrite(str(folder/snap),frame): raise ValueError("Snapshot write failed")
                    events.append({**d,"time":round(sample_time,3),"gps":gps_at(job["gps"],sample_time),"snapshot":snap})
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
              "Grounding DINO possible hazards are experimental visual candidates sampled every two seconds; they are not confirmed damage, driver behavior or stray animals.",
              "Physical pothole depth requires calibrated stereo/depth data; no estimate produced.",
              "Driver landmarks are unvalidated screening heuristics, not diagnosis or proof.",
              "Events are sampled observations, not unique tracked incidents. Audio is not retained."]}
        check(id)
        with closing(db()) as c,c:
            n=c.execute("UPDATE jobs SET status='completed',progress=100,stage='Complete',result=? WHERE id=? AND status='running'",(json.dumps(result),id)).rowcount
        if not n: raise InterruptedError()
        trim_history()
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
    meta=job["metadata"] or {}
    def safe_cell(value):
        value=str(value or "")
        return "'"+value if value.lstrip().startswith(("=","+","-","@")) else value
    w.writerow(["type","confidence","severity","video_seconds","latitude","longitude","depth_cm","bus_registration","route","gps_source","video_start","detector_source"])
    for e in job["result"]["events"]:
        gps=e["gps"] or {}
        w.writerow([e["type"],e["confidence"],e["severity"],e["time"],gps.get("lat"),gps.get("lon"),e["depth_cm"],safe_cell(meta.get("bus_id")),safe_cell(meta.get("route")),meta.get("gps_source","Not recorded"),safe_cell(meta.get("start_time")),e.get("source","")])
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
    meta=job["metadata"] or {}
    line("Bus registration: "+(meta.get("bus_id") or "Not provided"))
    line("Route: "+(meta.get("route") or "Not provided"))
    line("Video start: "+(meta.get("start_time") or "Not provided"))
    line("GPS source: "+meta.get("gps_source","Not recorded"))
    point=meta.get("manual_gps")
    if point: line(f'Supplied point at {point["seconds"]}s: Latitude {point["lat"]:.6f}, Longitude {point["lon"]:.6f}')
    line("ID: "+id); line("Recorded events: "+str(len(r["events"])))
    line("Frames sampled: "+str(r["sampled_frames"]))
    for name,state in r["models"].items(): line(name+": "+state)
    for warning in r["warnings"]: line(warning)
    for e in r["events"]:
        line(f'{e["time"]:.2f}s | {e["type"]} | score {e["confidence"]} | {e["severity"]}')
        if e.get("source"): line("Detector: "+e["source"])
        line(f'Latitude {e["gps"]["lat"]:.6f}, Longitude {e["gps"]["lon"]:.6f}' if e["gps"] else "Location not available")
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
