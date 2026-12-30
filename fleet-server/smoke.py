import asyncio, json, os, uuid
import requests
from websockets.asyncio.client import connect
base="http://127.0.0.1:3000/fleet-api"
s=requests.Session()
assert s.get(base+"/vehicles").status_code==401
assert s.post(base+"/login",json={"username":"admin","password":"wrong"}).status_code==401
assert s.post(base+"/login",json={"username":"admin","password":os.environ["FLEET_ADMIN_PASSWORD"]}).ok
v=s.post(base+"/vehicles",json={"registration":"TEST-"+uuid.uuid4().hex[:8],"route":"CI test"});assert v.status_code==201,v.text
v=v.json()
async def run():
    cookie="netra_fleet="+s.cookies["netra_fleet"]
    async with connect("ws://127.0.0.1:3000/fleet-api/ws",origin="http://127.0.0.1:3000",additional_headers={"Cookie":cookie}) as command:
        await command.send(json.dumps({"type":"command"}));assert json.loads(await command.recv())["type"]=="ready"
        async with connect("ws://127.0.0.1:3000/fleet-api/ws",origin="http://127.0.0.1:3000") as dev:
            await dev.send(json.dumps({"type":"device","token":v["token"]}));assert json.loads(await dev.recv())["type"]=="ready"
            await dev.send(json.dumps({"type":"heartbeat","lat":26.1,"lon":85.2,"fps":15,"latency":45}))
            await asyncio.sleep(.3)
            await dev.send(json.dumps({"type":"alert","kind":"cattle","camera":"Road","score":.8,"trackId":1}))
            await asyncio.sleep(.3)
            rows=s.get(base+"/vehicles").json()
            assert any(x["id"]==v["id"] and x["online"] and x["latitude"]==26.1 for x in rows),rows
            alerts=s.get(base+"/alerts").json();a=next(x for x in alerts if x["vehicle_id"]==v["id"])
            assert s.post(base+"/alerts/"+a["id"]+"/ack").json()["acknowledged_at"]
            await command.send(json.dumps({"type":"watch","vehicle":v["id"]}))
            while True:
                x=json.loads(await asyncio.wait_for(command.recv(),5))
                if x["type"]=="watching":break
            msg=json.loads(await dev.recv());assert msg["type"]=="watch" and msg["peer"]==x["peer"]
            await dev.send(json.dumps({"type":"signal","peer":x["peer"],"signal":{"type":"offer","sdp":"CI signaling only"}}))
            while True:
                result=json.loads(await asyncio.wait_for(command.recv(),5))
                if result["type"]=="signal":break
            assert result["signal"]["sdp"]=="CI signaling only"
    assert s.post(base+"/logout").ok
    assert s.get(base+"/alerts").status_code==401
asyncio.run(run())
print("PASS auth, device enrollment, heartbeat, GPS, alert, ack, signaling, logout")
