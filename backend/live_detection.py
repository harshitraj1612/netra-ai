"""Low-latency, non-recording preview. One client and one frame in flight.
Standalone on native macOS for MPS, or included in the Docker API for CPU/CUDA.
"""
import asyncio, os, threading, time
from pathlib import Path
from urllib.parse import urlsplit
import cv2
import numpy as np
from fastapi import APIRouter, FastAPI, WebSocket, WebSocketDisconnect

router=APIRouter()
MODEL=Path(os.getenv("MODEL_DIR","models"))/"yolo11n.pt"
LABELS={"car","truck","bus","motorcycle","bicycle","cow","horse","sheep","person","cell phone"}
SIZES={320,416,640}
_guard=threading.Lock()
_cached=None
_key=None
def ms(): return time.perf_counter()*1000

def model():
    global _cached,_key
    import torch
    from ultralytics import YOLO
    stat=MODEL.stat()
    key=(stat.st_size,stat.st_mtime_ns)
    if _cached is not None and _key==key: return _cached
    y=YOLO(str(MODEL),task="detect")
    # MPS is only available in a native macOS Python process, never Linux Docker.
    devices=[]
    if torch.cuda.is_available(): devices.append("cuda:0")
    if hasattr(torch.backends,"mps") and torch.backends.mps.is_available(): devices.append("mps")
    devices.append("cpu")
    errors=[]
    for device in devices:
        try:
            y.predict(np.zeros((320,320,3),dtype=np.uint8),imgsz=320,device=device,verbose=False)
            _cached=(y,device);_key=key
            return _cached
        except Exception as e:
            errors.append(device+": "+str(e)[:120])
            y=YOLO(str(MODEL),task="detect")
    raise RuntimeError("Cannot load live detector: "+"; ".join(errors))

def detect(raw,size):
    if not 0<len(raw)<=1024*1024: raise ValueError("Invalid JPEG size")
    start=ms()
    frame=cv2.imdecode(np.frombuffer(raw,dtype=np.uint8),cv2.IMREAD_COLOR)
    if frame is None or max(frame.shape[:2])>640: raise ValueError("Expected a JPEG frame up to 640 pixels")
    decode=ms()-start
    y,device=model()
    h,w=frame.shape[:2]
    result=y.predict(frame,imgsz=size,device=device,conf=.40,max_det=60,verbose=False)[0]
    boxes=[]
    for b in result.boxes:
        label=result.names[int(b.cls.item())]
        if label not in LABELS: continue
        coords=b.xyxy[0].tolist()
        box=[max(0,min(1,v/scale)) for v,scale in zip(coords,(w,h,w,h))]
        boxes.append({"label":"cattle" if label=="cow" else label,"score":float(b.conf.item()),"box":box})
    speed=result.speed or {}
    return {"type":"result","boxes":boxes,"device":device,"size":size,"decode_ms":decode,
            "preprocess_ms":float(speed.get("preprocess") or 0),"inference_ms":float(speed.get("inference") or 0),
            "postprocess_ms":float(speed.get("postprocess") or 0),"server_ms":ms()-start}

@router.websocket("/api/live")
async def live(ws:WebSocket):
    origin=ws.headers.get("origin")
    # Same-origin browser sessions only. Native host uses a loopback-only listener.
    if origin and urlsplit(origin).netloc.lower()!=ws.headers.get("host","").lower():
        await ws.close(code=1008);return
    try: size=int(ws.query_params.get("size","320"))
    except ValueError: size=0
    if size not in SIZES:
        await ws.close(code=1008);return
    await ws.accept()
    if not _guard.acquire(blocking=False):
        await ws.send_json({"type":"error","message":"Another live detection session is active."})
        await ws.close(code=1013);return
    try:
        if not MODEL.is_file():
            await ws.send_json({"type":"error","message":"Install YOLO11n in Models first."});return
        start=ms()
        _,device=await asyncio.to_thread(model)
        await ws.send_json({"type":"ready","device":device,"size":size,"load_ms":ms()-start})
        while True:
            raw=await asyncio.wait_for(ws.receive_bytes(),timeout=60)
            result=await asyncio.to_thread(detect,raw,size)
            await ws.send_json(result)
    except (WebSocketDisconnect,asyncio.TimeoutError):
        pass
    except Exception as e:
        try: await ws.send_json({"type":"error","message":str(e)[:300]})
        except Exception: pass
    finally:
        _guard.release()
        try: await ws.close()
        except Exception: pass

app=FastAPI(title="NETRA native live detector")
app.include_router(router)
