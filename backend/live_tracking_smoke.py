"""Track real traffic frames concurrently in two independently scoped sessions."""
import asyncio,json,sys
import cv2
from websockets.asyncio.client import connect
async def main():
    cap=cv2.VideoCapture(sys.argv[1]);frames=[]
    while len(frames)<20:
        ok,f=cap.read()
        if not ok:break
        h,w=f.shape[:2];scale=min(1,416/max(h,w));f=cv2.resize(f,(max(1,round(w*scale)),max(1,round(h*scale))))
        ok,b=cv2.imencode(".jpg",f)
        if ok:frames.append(b.tobytes())
    cap.release();assert frames
    async def client():
        async with connect("ws://127.0.0.1:3000/api/live?size=416&track=1",origin="http://127.0.0.1:3000") as ws:
            ready=json.loads(await ws.recv());assert ready["type"]=="ready" and ready["tracking"],ready
            ids=set();counts=0
            for f in frames:
                await ws.send(f);r=json.loads(await ws.recv())
                if r["type"]=="busy":await asyncio.sleep(.03);continue
                assert r["type"]=="result",r;counts+=1
                ids.update(b["trackId"] for b in r["boxes"] if b["trackId"] is not None)
                await asyncio.sleep(.02)
            return counts,ids
    a,b=await asyncio.gather(client(),client())
    assert a[0]>0 and b[0]>0 and (a[1] or b[1]),(a,b)
    assert not (a[1]&b[1]),"Tracking ID collision"
    print("PASS concurrent live inference, ByteTrack IDs and busy frame drops",a,b)
asyncio.run(main())
