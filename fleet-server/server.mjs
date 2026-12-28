import {initSOS,sosRoutes} from './sos.mjs';
import http from 'node:http';
import {randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {WebSocketServer,WebSocket} from 'ws';
import {handlePublicBus} from './bus-data.mjs';
const {Pool}=pg;
const password=process.env.FLEET_ADMIN_PASSWORD||'';
if(password.length<16||!process.env.PGPASSWORD)throw Error('Set FLEET_ADMIN_PASSWORD (16+ characters) and PGPASSWORD');
const pool=new Pool({host:process.env.PGHOST||'postgres',database:process.env.PGDATABASE||'netra',user:process.env.PGUSER||'netra',password:process.env.PGPASSWORD,max:10});
await pool.query(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
await initSOS(pool);
const salt=randomBytes(32),expected=scryptSync(password,salt,64);
const hash=t=>createHash('sha256').update(t).digest('hex');
const token=()=>randomBytes(32).toString('hex');
const isToken=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
const isId=t=>typeof t==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(t);
const adminName=process.env.FLEET_ADMIN_USER||'admin';
const clients=new Set(), devices=new Map(), views=new Map();
const safe=(ws,obj)=>{if(ws.readyState===WebSocket.OPEN&&ws.bufferedAmount<1024*1024)ws.send(JSON.stringify(obj))};
function broadcast(obj){for(const ws of clients)if(ws.role==='command')safe(ws,obj)}
function send(res,code,data,headers={}){res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});res.end(JSON.stringify(data))}
function cookie(req){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('netra_fleet='))?.slice(12)||''}
function originOK(req){const origin=req.headers.origin;if(!origin)return true;try{return new URL(origin).host===req.headers.host}catch{return false}}
async function admin(req){const t=cookie(req);if(!isToken(t))return false;return !!(await pool.query('SELECT 1 FROM fleet_sessions WHERE token_hash=$1 AND expires_at>now()',[hash(t)])).rowCount}
async function device(t){if(!isToken(t))return null;return (await pool.query('SELECT id,registration FROM fleet_vehicles WHERE token_hash=$1',[hash(t)])).rows[0]||null}
function secure(req){return req.headers['x-forwarded-proto']==='https'||! /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host||'')}
function sessionCookie(req,t,age){return 'netra_fleet='+t+'; Path=/fleet-api; HttpOnly; SameSite=Strict; Max-Age='+age+(secure(req)?'; Secure':'')}
async function body(req){let n=0,parts=[];for await(const b of req){n+=b.length;if(n>300000)throw Object.assign(Error('Request too large'),{status:413});parts.push(b)}try{return JSON.parse(Buffer.concat(parts).toString()||'{}')}catch{throw Object.assign(Error('Invalid JSON'),{status:400})}}
const bad=(s)=>{throw Object.assign(Error(s),{status:400})};
const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const numeric=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
const camera=v=>v==='Driver'?'Driver':'Road';
const attempts=new Map();
function rate(req){const key=req.socket.remoteAddress||'local',now=Date.now();let a=attempts.get(key);if(!a||now-a.start>60000){a={start:now,count:0};attempts.set(key,a)}return ++a.count<=10}
async function updateVehicle(id,d){const lat=numeric(d.lat,-90,90),lon=numeric(d.lon,-180,180);const gps=lat!==null&&lon!==null;
 await pool.query(`UPDATE fleet_vehicles SET last_seen=now(),latitude=CASE WHEN $2 THEN $3 ELSE latitude END,longitude=CASE WHEN $2 THEN $4 ELSE longitude END,gps_at=CASE WHEN $2 THEN now() ELSE gps_at END,camera=$5,fps=$6,latency_ms=$7 WHERE id=$1`,[id,gps,lat,lon,camera(d.camera),numeric(d.fps,0,240),numeric(d.latency,0,60000)]);
 broadcast({type:'changed'});
}
const dedup=new Map();
async function alert(id,d){const kind=text(d.kind,80);if(!kind)bad('Missing alert kind');const score=numeric(d.score,0,1),track=numeric(d.trackId,0,2147483647);const key=id+':'+kind+':'+(track??'unknown');const now=Date.now();if(now-(dedup.get(key)||0)<10000)return;dedup.set(key,now);
 // Client observations are candidates, not confirmed violations. No automatic footage recording.
 let snapshot=null;if(typeof d.snapshot==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d.snapshot)&&d.snapshot.length<=220000)snapshot=d.snapshot;
 const severity=kind==='cattle'||kind==='possible driver phone use'?'warning':'review';
 await pool.query('INSERT INTO fleet_alerts(id,vehicle_id,kind,severity,score,track_id,camera,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[randomUUID(),id,kind,severity,score,Number.isInteger(track)?track:null,camera(d.camera),snapshot]);broadcast({type:'changed'});
}
const routeSOS=sosRoutes({pool,device,admin,body,send,broadcast,adminName});
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://local'),p=url.pathname,m=req.method;
  if(p==='/fleet-api/health'&&m==='GET'){await pool.query('SELECT 1');return send(res,200,{status:'ok'})}
  if(!originOK(req))return send(res,403,{error:'Origin not allowed'});
  if(await routeSOS(req,res,p,m))return;
  if(p.startsWith('/fleet-api/public-bus/')&&m==='GET'){const result=await handlePublicBus(url);return send(res,result.status,result.data,{'Cache-Control':'public, max-age=15, stale-while-revalidate=30'})}
  if(p==='/fleet-api/login'&&m==='POST'){
   if(!rate(req))return send(res,429,{error:'Too many login attempts; retry in one minute'});
   const d=await body(req),pw=typeof d.password==='string'&&d.password.length<=512?d.password:'';
   if(d.username!==adminName||!timingSafeEqual(scryptSync(pw,salt,64),expected))return send(res,401,{error:'Invalid credentials'});
   const t=token();await pool.query("INSERT INTO fleet_sessions VALUES($1,now()+interval '8 hours')",[hash(t)]);return send(res,200,{user:adminName},{'Set-Cookie':sessionCookie(req,t,28800)})
  }
  if(p==='/fleet-api/device/check'&&m==='POST'){const d=await body(req),v=await device(d.token);return send(res,v?200:401,v||{error:'Invalid device token'})}
  if(!await admin(req))return send(res,401,{error:'Login required'});
  if(p==='/fleet-api/me'&&m==='GET')return send(res,200,{user:adminName});
  if(p==='/fleet-api/logout'&&m==='POST'){await pool.query('DELETE FROM fleet_sessions WHERE token_hash=$1',[hash(cookie(req))]);for(const ws of clients)if(ws.session===hash(cookie(req)))ws.close(1000,'Signed out');return send(res,200,{ok:true},{'Set-Cookie':sessionCookie(req,'',0)})}
  if(p==='/fleet-api/vehicles'&&m==='GET'){const r=await pool.query("SELECT id,registration,route,last_seen,latitude,longitude,gps_at,camera,fps,latency_ms,COALESCE(last_seen>now()-interval '20 seconds',false) AS online FROM fleet_vehicles ORDER BY registration");return send(res,200,r.rows)}
  if(p==='/fleet-api/vehicles'&&m==='POST'){const d=await body(req),reg=text(d.registration,40).toUpperCase();if(!reg)bad('Enter registration');const t=token(),id=randomUUID();await pool.query('INSERT INTO fleet_vehicles(id,registration,route,token_hash) VALUES($1,$2,$3,$4)',[id,reg,text(d.route,150),hash(t)]);return send(res,201,{id,registration:reg,token:t})}
  if(p==='/fleet-api/alerts'&&m==='GET'){const r=await pool.query('SELECT a.id,a.vehicle_id,v.registration,a.kind,a.severity,a.score,a.track_id,a.camera,a.observed_at,a.acknowledged_at,a.source,(a.snapshot IS NOT NULL) AS has_snapshot FROM fleet_alerts a JOIN fleet_vehicles v ON v.id=a.vehicle_id ORDER BY a.observed_at DESC LIMIT 500');return send(res,200,r.rows)}
  const match=p.match(/^\/fleet-api\/alerts\/([^/]+)\/(ack|snapshot)$/);
  if(match&&isId(match[1])){
   if(match[2]==='ack'&&m==='POST'){const r=await pool.query('UPDATE fleet_alerts SET acknowledged_at=COALESCE(acknowledged_at,now()) WHERE id=$1 RETURNING acknowledged_at',[match[1]]);broadcast({type:'changed'});return send(res,r.rowCount?200:404,r.rows[0]||{error:'Not found'})}
   if(match[2]==='snapshot'&&m==='GET'){const r=await pool.query('SELECT snapshot FROM fleet_alerts WHERE id=$1',[match[1]]),s=r.rows[0]?.snapshot;if(!s)return send(res,404,{error:'No snapshot'});res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(Buffer.from(s.split(',')[1],'base64'))}
  }
  return send(res,404,{error:'Not found'});
 }catch(e){console.error('Fleet request error',e.code||e.message);send(res,e.code==='23505'?409:e.status||500,{error:e.code==='23505'?'Registration already exists':e.status?e.message:'Fleet service error'})}
});
const wss=new WebSocketServer({noServer:true,maxPayload:300000});
server.on('upgrade',(req,socket,head)=>{if(req.url!=='/fleet-api/ws'||!originOK(req)){socket.destroy();return}wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req))});
function closeView(key){const v=views.get(key);if(!v)return;views.delete(key);safe(v.viewer,{type:'ended',peer:key,vehicle:v.vehicle});safe(v.device,{type:'ended',peer:key})}
wss.on('connection',(ws,req)=>{
 clients.add(ws);ws.alive=true;ws.on('pong',()=>ws.alive=true);
 const timeout=setTimeout(()=>{if(!ws.role)ws.close(1008,'Authentication required')},5000);
 let queue=Promise.resolve(),queued=0,lastHeartbeat=0;
 ws.on('message',raw=>{
  if(++queued>64){ws.close(1008,'Message limit exceeded');return}
  queue=queue.then(async()=>{if(ws.readyState!==WebSocket.OPEN)return;try{
   const d=JSON.parse(raw.toString());
   if(!ws.role){
    if(d.type==='command'&&await admin(req)){ws.role='command';ws.session=hash(cookie(req));safe(ws,{type:'ready',role:ws.role})}
    else if(d.type==='device'){const v=await device(d.token);if(!v){ws.close(1008,'Invalid device token');return}if(devices.has(v.id)){ws.close(1008,'Device already connected');return}ws.role='device';ws.vehicle=v.id;devices.set(v.id,ws);await updateVehicle(v.id,{});safe(ws,{type:'ready',role:ws.role,vehicle:v.id,registration:v.registration})}
    else ws.close(1008,'Authentication required');return
   }
   if(ws.role==='device'){
    if(d.type==='heartbeat'&&Date.now()-lastHeartbeat>=1000){lastHeartbeat=Date.now();await updateVehicle(ws.vehicle,d)}
    if(d.type==='alert')await alert(ws.vehicle,d);
    if(d.type==='detections'&&Array.isArray(d.boxes)){for(const [peer,v] of views)if(v.device===ws)safe(v.viewer,{type:'detections',peer,vehicle:ws.vehicle,boxes:d.boxes.slice(0,60)})}
   }
   if(ws.role==='command'&&d.type==='watch'&&isId(d.vehicle)){
    const dev=devices.get(d.vehicle);if(!dev){safe(ws,{type:'unavailable',vehicle:d.vehicle});return}
    if([...views.values()].filter(v=>v.viewer===ws).length>=4||[...views.values()].filter(v=>v.device===dev).length>=4){safe(ws,{type:'unavailable',vehicle:d.vehicle});return}
    const key=randomUUID();views.set(key,{viewer:ws,device:dev,vehicle:d.vehicle});safe(ws,{type:'watching',peer:key,vehicle:d.vehicle});safe(dev,{type:'watch',peer:key})
   }
   const v=views.get(d.peer);
   if(v&&(v.viewer===ws||v.device===ws)){
    if(d.type==='end')closeView(d.peer);
    else if(d.type==='signal'&&d.signal&&typeof d.signal==='object')safe(v.viewer===ws?v.device:v.viewer,{type:'signal',peer:d.peer,signal:d.signal});
   }
  }catch(e){console.error('Fleet socket error',e.code||e.message);safe(ws,{type:'error',message:'Message rejected'})}finally{queued--}}).catch(()=>{ws.close(1011,'Message processing failed')});
 });
 ws.on('close',()=>{clearTimeout(timeout);clients.delete(ws);if(ws.vehicle&&devices.get(ws.vehicle)===ws){devices.delete(ws.vehicle);void pool.query("UPDATE fleet_vehicles SET last_seen=LEAST(last_seen,now()-interval '21 seconds') WHERE id=$1",[ws.vehicle]).then(()=>broadcast({type:'changed'})).catch(()=>{})}for(const [k,v] of views)if(v.viewer===ws||v.device===ws)closeView(k)});
});
setInterval(()=>{for(const ws of clients){if(!ws.alive){ws.terminate();continue}ws.alive=false;ws.ping();if(ws.role==='command')void pool.query('SELECT 1 FROM fleet_sessions WHERE token_hash=$1 AND expires_at>now()',[ws.session]).then(r=>{if(!r.rowCount)ws.close(1008,'Session expired')}).catch(()=>ws.close(1011))}const now=Date.now();for(const [k,v] of dedup)if(now-v>60000)dedup.delete(k);for(const [k,v] of attempts)if(now-v.start>60000)attempts.delete(k)},15000).unref();
server.listen(8100,'0.0.0.0',()=>console.log('NETRA fleet ready'));
