export async function initSOS(pool){
 await pool.query(`CREATE TABLE IF NOT EXISTS fleet_sos (
 id uuid PRIMARY KEY, vehicle_id uuid NOT NULL REFERENCES fleet_vehicles(id),
 payload jsonb NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 acknowledged_at timestamptz, acknowledged_by text, false_alarm_at timestamptz
 )`);
}
export const kinds=['Accident','Medical','Fire','Breakdown','Security','Incident seen on road','Other'];
export function validateSOS(d){
 if(!d || typeof d!=='object'||!/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i.test(d.id??''))throw Error('Invalid incident ID');
 if(d.test===true)throw Error('Test incidents must stay on the device');
 if(!kinds.includes(d.subtype))throw Error('Invalid emergency type');
 if(!Number.isFinite(Date.parse(d.time)))throw Error('Invalid time');
 const text=(v,n)=>typeof v==='string'?v.slice(0,n):'';
 const number=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
 const lat=number(d.lat,-90,90),lng=number(d.lng,-180,180);
 return {id:d.id,type:'sos',subtype:d.subtype,time:d.time,busId:text(d.busId,40),route:text(d.route,150),
 lat:lat===null||lng===null?null:lat,lng:lat===null||lng===null?null:lng,
 accuracyM:number(d.accuracyM,0,1e7),gpsAgeS:number(d.gpsAgeS,0,1e9),speed:number(d.speed,0,200),heading:number(d.heading,0,360)};
}
export function sosRoutes({pool,device,admin,body,send,broadcast,adminName}){
 return async(req,res,p,m)=>{
  if(!p.startsWith('/fleet-api/sos'))return false;
  if(!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host||'') && req.headers['x-forwarded-proto']!=='https'){
   send(res,403,{error:'HTTPS required'});return true;
  }
  if(p==='/fleet-api/sos' && m==='GET'){
   if(!await admin(req)){send(res,401,{error:'Login required'});return true}
   const r=await pool.query('SELECT s.*,v.registration FROM fleet_sos s JOIN fleet_vehicles v ON v.id=s.vehicle_id ORDER BY (acknowledged_at IS NULL) DESC,received_at DESC LIMIT 500');
   send(res,200,r.rows);return true;
  }
  const ack=p.match(/^\/fleet-api\/sos\/([a-f0-9-]{36})\/ack$/i);
  if(ack&&m==='POST'){
   if(!await admin(req)){send(res,401,{error:'Login required'});return true}
   const r=await pool.query('UPDATE fleet_sos SET acknowledged_at=COALESCE(acknowledged_at,now()),acknowledged_by=COALESCE(acknowledged_by,$2) WHERE id=$1 RETURNING *',[ack[1],adminName]);
   send(res,r.rowCount?200:404,r.rows[0]??{error:'Not found'});broadcast({type:'changed'});return true;
  }
  if(m==='POST' && p==='/fleet-api/sos'){
   const v=await device((req.headers.authorization||'').replace(/^Bearer /,''));
   if(!v){send(res,401,{error:'Valid device token required'});return true}
   const data=await body(req);
   let incident;try{incident=validateSOS(data)}catch(e){send(res,400,{error:e.message});return true}
   const inserted=await pool.query('INSERT INTO fleet_sos(id,vehicle_id,payload) VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING RETURNING id',[incident.id,v.id,incident]);
   const r=await pool.query('SELECT * FROM fleet_sos WHERE id=$1 AND vehicle_id=$2',[incident.id,v.id]);
   if(!r.rowCount){send(res,409,{error:'Incident ID already belongs to another device'});return true}
   let changed=!!inserted.rowCount;
   if(data.falseAlarm===true){const update=await pool.query('UPDATE fleet_sos SET false_alarm_at=now() WHERE id=$1 AND vehicle_id=$2 AND false_alarm_at IS NULL RETURNING id',[incident.id,v.id]);changed ||= !!update.rowCount;}
   const row=r.rows[0];
   send(res,200,{id:row.id,delivery:row.acknowledged_at?'Acknowledged by Command Center':'Delivered',acknowledgedAt:row.acknowledged_at,falseAlarm:!!row.false_alarm_at||data.falseAlarm===true});
   if(changed)broadcast({type:'changed'});return true;
  }
  send(res,404,{error:'Not found'});return true;
 };
}
