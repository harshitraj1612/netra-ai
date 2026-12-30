"""Exercise real live WebSocket on a real clip and compare warmed 640 and 320 runs."""
import asyncio, json, sys, time
import cv2
import numpy as np
from websockets.asyncio.client import connect

async def main():
    cap=cv2.VideoCapture(sys.argv[1])
    frames=[]
    while len(frames)<30:
        ok,f=cap.read()
        if not ok: break
        if int(cap.get(cv2.CAP_PROP_POS_FRAMES))%3==0: frames.append(f)
    cap.release()
    assert frames,"No clip frames"
    for size in (640,320):
        async with connect(f"ws://127.0.0.1:3000/api/live?size={size}",max_size=2**20,origin="http://127.0.0.1:3000") as ws:
            ready=json.loads(await ws.recv());assert ready["type"]=="ready",ready
            values=[];inference=[];detections=0
            for f in frames:
                t=time.perf_counter()
                h,w=f.shape[:2];s=min(1,size/max(h,w));im=cv2.resize(f,(max(1,round(w*s)),max(1,round(h*s))))
                ok,raw=cv2.imencode(".jpg",im,[cv2.IMWRITE_JPEG_QUALITY,75]);assert ok
                await ws.send(raw.tobytes())
                r=json.loads(await ws.recv());assert r["type"]=="result",r
                assert r["size"]==size and r["inference_ms"]>=0 and r["server_ms"]>=0
                for b in r["boxes"]: assert all(0<=x<=1 for x in b["box"])
                detections+=len(r["boxes"]);values.append((time.perf_counter()-t)*1000);inference.append(r["inference_ms"])
            assert detections>0,"No real objects detected in traffic test"
            print(json.dumps({"size":size,"device":ready["device"],"samples":len(values),"serial_roundtrip_fps":1000/np.mean(values),"mean_roundtrip_ms":float(np.mean(values)),"p95_roundtrip_ms":float(np.percentile(values,95)),"mean_inference_ms":float(np.mean(inference)),"boxes":detections}),flush=True)
        await asyncio.sleep(.2)

asyncio.run(main())
