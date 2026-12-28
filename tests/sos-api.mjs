
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {validateSOS} from '../fleet-server/sos.mjs';
// Only run against the disposable Phase 3 server, never the operator's database.
const base='http://localhost:8101/fleet-api';
async function req(path,method='GET',data,headers={}){
 const r=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...headers},body:data===undefined?undefined:JSON.stringify(data)});
 return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
const event={id:randomUUID(),subtype:'Medical',time:new Date().toISOString(),busId:'TEST BUS',route:'TEST',lat:null,lng:null};
assert.equal(validateSOS(event).lat,null);
assert.throws(()=>validateSOS({...event,id:'bad'}));
assert.equal((await req('/sos')).status,401);
assert.equal((await req('/sos','POST',event)).status,401);
const login=await req('/login','POST',{username:'admin',password:'test-only-disposable-admin'});
assert.equal(login.status,200);
const auth={Cookie:login.cookie};
const device=await req('/vehicles','POST',{registration:'TEST-'+randomUUID().slice(0,8)},auth);
assert.equal(device.status,201);
const bearer={Authorization:'Bearer '+device.data.token};
assert.equal((await req('/sos','POST',{...event,subtype:'bad'},bearer)).status,400);
assert.equal((await req('/sos','POST',{...event,test:true},bearer)).status,400);
const sent=await req('/sos','POST',event,bearer);assert.equal(sent.data.delivery,'Delivered');
for(let i=0;i<4;i++)assert.equal((await req('/sos','POST',event,bearer)).data.id,event.id);
let rows=(await req('/sos','GET',undefined,auth)).data;
assert.equal(rows.filter(e=>e.id===event.id).length,1);
assert.equal(rows.find(e=>e.id===event.id).payload.lat,null);
assert.equal((await req('/sos/'+event.id+'/ack','POST',{})).status,401);
assert.equal((await req('/sos/'+event.id+'/ack','POST',{},auth)).status,200);
assert.equal((await req('/sos','POST',event,bearer)).data.delivery,'Acknowledged by Command Center');
assert.equal((await req('/sos','POST',{...event,falseAlarm:true},bearer)).data.falseAlarm,true);
rows=(await req('/sos','GET',undefined,auth)).data;
assert(rows.find(e=>e.id===event.id).false_alarm_at);
assert.equal(rows.find(e=>e.id===event.id).payload.subtype,'Medical');
const other=await req('/vehicles','POST',{registration:'TEST-'+randomUUID().slice(0,8)},auth);
assert.equal((await req('/sos','POST',event,{Authorization:'Bearer '+other.data.token})).status,409);
assert.equal((await req('/sos','GET',undefined,{...auth,Origin:'https://unrelated.invalid'})).status,403);
console.log('PASS SOS API: authentication, validation, missing GPS, idempotency, ownership, acknowledgement, immutable false alarm, origin protection');
