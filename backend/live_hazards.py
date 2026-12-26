"""Independent sampled live hazard detection; no stored footage."""
import asyncio, os, threading, time, math
from pathlib import Path
from urllib.parse import urlsplit
import cv2
import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
router=APIRouter()
ROOT=Path(os.getenv("MODEL_DIR","models"))
LOCKS={k:threading.Lock() for k in ("road","extended")}
SESSIONS=threading.BoundedSemaphore(8)
CACHE={}
def ms():return time.perf_counter()*1000

def engine(lane,camera):
    path=ROOT/("road-damage.onnx" if lane=="road" else "grounding-dino/model.safetensors")
    if not path.is_file():raise FileNotFoundError("Install "+("road damage ONNX" if lane=="road" else "Grounding DINO")+" using scripts/setup-all.sh")
    stat=path.stat()
    key=(str(path),stat.st_size,stat.st_mtime_ns,camera if lane=="extended" else "Road")
    cached=CACHE.get(lane)
    if cached and cached[0]==key:return cached[1]
    if lane=="road":
        from road_damage import RoadDamage
        model=RoadDamage(path)
    else:
        from hazard_screening import HazardScreening
        model=HazardScreening(path.parent,camera)
    CACHE[lane]=(key,model)
    return model

def warm(lane,camera):
    if not LOCKS[lane].acquire(blocking=False):return False
    try:engine(lane,camera);return True
    finally:LOCKS[lane].release()

def normalize_events(events,w,h):
    out=[]
    for e in events:
        score=float(e["confidence"]);coords=e["box"]
        if not math.isfinite(score) or not 0<=score<=1 or len(coords)!=4 or not all(math.isfinite(float(x)) for x in coords):continue
        box=[max(0,min(1,float(x)/d)) for x,d in zip(coords,(w,h,w,h))]
        if box[2]<=box[0] or box[3]<=box[1]:continue
        out.append({"label":e["type"],"score":score,"box":box,"trackId":None})
    return out[:60]

def detect(lane,camera,raw,floor):
    if not LOCKS[lane].acquire(blocking=False):return {"type":"busy"}
    try:
        start=ms()
        if not 0<len(raw)<=1024*1024:raise ValueError("Invalid JPEG size")
        frame=cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_COLOR)
        if frame is None or max(frame.shape[:2])>640:raise ValueError("Expected JPEG up to 640 pixels")
        decode=ms()-start
        model=engine(lane,camera);t=ms()
        events=model.infer(frame,threshold=floor) if lane=="road" else model.infer(frame)
        inference=ms()-t
        h,w=frame.shape[:2]
        return {"type":"result","lane":lane,"boxes":normalize_events(events,w,h),"device":"cpu","decode_ms":decode,"inference_ms":inference,"server_ms":ms()-start}
    finally:LOCKS[lane].release()

@router.websocket("/api/live-hazards")
async def live_hazards(ws:WebSocket):
    origin=ws.headers.get("origin")
    if origin and urlsplit(origin).netloc.lower()!=ws.headers.get("host","").lower():
        await ws.close(code=1008);return
    lane=ws.query_params.get("lane","road");camera=ws.query_params.get("camera","Road")
    try:floor=float(ws.query_params.get("keep_confidence",".3"))
    except ValueError:floor=0
    if lane not in LOCKS or camera not in ("Road","Driver") or (lane=="road" and camera!="Road") or not .1<=floor<=.95:
        await ws.close(code=1008);return
    await ws.accept()
    if not SESSIONS.acquire(blocking=False):
        await ws.send_json({"type":"error","message":"Hazard session limit reached"});await ws.close(code=1013);return
    try:
        if not await asyncio.to_thread(warm,lane,camera):
            await ws.send_json({"type":"error","message":"Hazard engine busy; restart detection to retry"});return
        await ws.send_json({"type":"ready","lane":lane,"device":"cpu"})
        seq=0;last=0
        interval=.22 if lane=="road" else 2.3
        while True:
            raw=await asyncio.wait_for(ws.receive_bytes(),timeout=60)
            seq+=1;now=time.monotonic()
            if now-last<interval:result={"type":"busy"}
            else:
                last=now;result=await asyncio.to_thread(detect,lane,camera,raw,floor)
            result["seq"]=seq;await ws.send_json(result)
    except (WebSocketDisconnect,asyncio.TimeoutError):pass
    except Exception as e:
        try:await ws.send_json({"type":"error","message":str(e)[:300]})
        except Exception:pass
    finally:
        SESSIONS.release()
        try:await ws.close()
        except Exception:pass
