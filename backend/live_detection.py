"""Low-latency, non-recording preview. One frame in flight per client; bounded sessions, shared nonqueued inference.
Standalone on native macOS for MPS, or included in the Docker API for CPU/CUDA.
"""
import asyncio, os, threading, time
from pathlib import Path
from types import SimpleNamespace
import math
from urllib.parse import urlsplit
import cv2
import numpy as np
from fastapi import APIRouter, FastAPI, WebSocket, WebSocketDisconnect

router=APIRouter()
MODEL_ROOT=Path(os.getenv("MODEL_DIR","models"))
MODEL=MODEL_ROOT/"yolo11n.pt"
LABELS={"car","truck","bus","motorcycle","bicycle","cow","horse","sheep","person","cell phone"}
SIZES={320,416,640}
_guard=threading.Lock()
_sessions=threading.BoundedSemaphore(4)
_cached={}
def ms(): return time.perf_counter()*1000

def model(path=MODEL):
    import torch
    from ultralytics import YOLO
    stat=path.stat()
    key=(str(path),stat.st_size,stat.st_mtime_ns)
    old=_cached.get(str(path))
    if old and old[0]==key: return old[1]
    y=YOLO(str(path),task="detect")
    # MPS is only available in a native macOS Python process, never Linux Docker.
    devices=[]
    if torch.cuda.is_available(): devices.append("cuda:0")
    if hasattr(torch.backends,"mps") and torch.backends.mps.is_available(): devices.append("mps")
    devices.append("cpu")
    errors=[]
    for device in devices:
        try:
            y.predict(np.zeros((320,320,3),dtype=np.uint8),imgsz=320,device=device,verbose=False)
            _cached[str(path)]=(key,(y,device))
            return y,device
        except Exception as e:
            errors.append(device+": "+str(e)[:120])
            y=YOLO(str(path),task="detect")
    raise RuntimeError("Cannot load live detector: "+"; ".join(errors))

def tracker_instance():
    from ultralytics.trackers.byte_tracker import BYTETracker
    args=SimpleNamespace(track_high_thresh=.35,track_low_thresh=.1,new_track_thresh=.35,
                         track_buffer=30,match_thresh=.8,fuse_score=True)
    class SessionTracker(BYTETracker):
        # Ultralytics uses a process-global ID counter. Never reset that counter
        # when another camera connects; all updates run inside the inference lock.
        @staticmethod
        def reset_id(): pass
    return SessionTracker(args,frame_rate=30)

def detect(raw,size,path=MODEL,tracker=None,confidence=.4,overlap=.7,keep_confidence=None):
    floor=confidence if keep_confidence is None else min(confidence,keep_confidence)
    if not 0<len(raw)<=1024*1024: raise ValueError("Invalid JPEG size")
    start=ms()
    frame=cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_COLOR)
    if frame is None or max(frame.shape[:2])>640: raise ValueError("Expected a JPEG frame up to 640 pixels")
    decode=ms()-start
    y,device=model(path)
    h,w=frame.shape[:2]
    result=y.predict(frame,imgsz=size,device=device,conf=min(.1,floor) if tracker else floor,iou=overlap,max_det=60,verbose=False)[0]
    boxes=[]
    track_start=ms()
    # BYTETracker is per connection, never shared across cameras. Raw boxes may
    # precede confirmed tracks; null ID is intentional, not fabricated.
    ids={}
    if tracker is not None:
        tracked=tracker.update(result.boxes.cpu().numpy(),frame)
        for row in tracked:
            if len(row)>=8: ids[int(row[7])]=int(row[4])
    tracking=ms()-track_start
    for index,b in enumerate(result.boxes):
        label=result.names[int(b.cls.item())];score=float(b.conf.item())
        if label not in LABELS or score<floor: continue
        coords=b.xyxy[0].tolist()
        box=[max(0,min(1,v/scale)) for v,scale in zip(coords,(w,h,w,h))]
        boxes.append({"label":"cattle" if label=="cow" else label,"score":score,"box":box,"trackId":ids.get(index)})
    speed=result.speed or {}
    return {"type":"result","boxes":boxes,"device":device,"size":size,"decode_ms":decode,
            "preprocess_ms":float(speed.get("preprocess") or 0),"inference_ms":float(speed.get("inference") or 0),
            "postprocess_ms":float(speed.get("postprocess") or 0)+tracking,"tracking_ms":tracking,"server_ms":ms()-start}

def initialize(path,tracking):
    with _guard:
        _,device=model(path)
        return device,tracker_instance() if tracking else None

def try_detect(raw,size,path,tracker,confidence,overlap,keep_confidence):
    # No inference queue across devices either: a busy engine drops this frame.
    if not _guard.acquire(blocking=False):
        return {"type":"busy"}
    try: return detect(raw,size,path,tracker,confidence,overlap,keep_confidence)
    finally: _guard.release()

@router.websocket("/api/live")
async def live(ws:WebSocket):
    origin=ws.headers.get("origin")
    # Same-origin browser sessions only. Native host uses a loopback-only listener.
    if origin and urlsplit(origin).netloc.lower()!=ws.headers.get("host","").lower():
        await ws.close(code=1008);return
    try:
        size=int(ws.query_params.get("size","320"))
        confidence=float(ws.query_params.get("confidence",".4"))
        keep_confidence=float(ws.query_params.get("keep_confidence",str(confidence)))
        overlap=float(ws.query_params.get("iou",".7"))
    except ValueError:
        size=0;confidence=overlap=keep_confidence=0
    variant=ws.query_params.get("model","nano")
    tracking=ws.query_params.get("track","0")=="1"
    if size not in SIZES or variant not in ("nano","small") or not (.1<=keep_confidence<=confidence<=.95 and .1<=overlap<=.95):
        await ws.close(code=1008);return
    await ws.accept()
    if not _sessions.acquire(blocking=False):
        await ws.send_json({"type":"error","message":"Live detector has reached its four-session limit."})
        await ws.close(code=1013);return
    try:
        path=MODEL_ROOT/("yolo11s.pt" if variant=="small" else "yolo11n.pt")
        if not path.is_file():
            await ws.send_json({"type":"error","message":"Requested YOLO model is not installed."});return
        start=ms()
        device,tracker=await asyncio.to_thread(initialize,path,tracking)
        await ws.send_json({"type":"ready","device":device,"size":size,"model":variant,"tracking":tracking,"load_ms":ms()-start})
        seq=0
        while True:
            raw=await asyncio.wait_for(ws.receive_bytes(),timeout=60)
            seq+=1
            result=await asyncio.to_thread(try_detect,raw,size,path,tracker,confidence,overlap,keep_confidence)
            result['seq']=seq
            await ws.send_json(result)
    except (WebSocketDisconnect,asyncio.TimeoutError):
        pass
    except Exception as e:
        try: await ws.send_json({"type":"error","message":str(e)[:300]})
        except Exception: pass
    finally:
        _sessions.release()
        try: await ws.close()
        except Exception: pass

app=FastAPI(title="NETRA native live detector")
app.include_router(router)
