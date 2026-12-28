import {featureFor, type Severity} from './detectors';
import type {DetectionBox} from './live-tracks.mjs';

export type EventRecord={
 id:string;type:string;subtype:string|null;severity:Severity;confidence:number|null;trackId:number|string|null;
 busId:string;route:string;lat:number|null;lng:number|null;accuracyM:number|null;gpsAgeS:number|null;
 speed:number|null;heading:number|null;time:string;status:'new'|'reported'|'resolved';delivery:string|null;synced:boolean;
};
export type Fix={latitude:number;longitude:number;accuracy:number;at:number;speed:number|null;heading:number|null};
export function label(e:EventRecord){
 return e.subtype || ({crack:'road crack',garbage:'garbage / litter'} as Record<string,string>)[e.type] || e.type;
}
type Legacy={id:string;class:string;type:string;busId:string;routeId:string;latitude:number|null;longitude:number|null;
 gpsAccuracy:number|null;timestamp:string;confidence:number;severity:string;status:string;syncState:string};
function convert(e:Legacy):EventRecord{
 const type=featureFor(e.class)?.id??e.type.toLowerCase();
 const severity=e.severity.toLowerCase();
 return {id:e.id,type,subtype:e.class===type?null:e.class,severity:['low','medium','high','critical'].includes(severity)?severity as Severity:'medium',
 confidence:e.confidence,trackId:null,busId:e.busId,route:e.routeId,lat:e.latitude,lng:e.longitude,accuracyM:e.gpsAccuracy,
 gpsAgeS:null,speed:null,heading:null,time:e.timestamp,status:e.status==='Cleaned'?'resolved':e.status==='Reported'?'reported':'new',
 delivery:null,synced:e.syncState==='synced'};
}
export function roadEvent(box:DetectionBox,fix:Fix,busId:string,route:string):EventRecord{
 const f=featureFor(box.label)!;
 return {id:crypto.randomUUID(),type:f.id,subtype:box.label===f.id?null:box.label,severity:f.severity(box),
 confidence:box.score,trackId:box.trackId??box.displayId??null,busId:busId.trim(),route:route.trim(),
 lat:fix.latitude,lng:fix.longitude,accuracyM:fix.accuracy,gpsAgeS:Math.max(0,(Date.now()-fix.at)/1000),
 speed:fix.speed,heading:fix.heading,time:new Date().toISOString(),status:'new',delivery:null,synced:false};
}
export function repeated(a:EventRecord,b:EventRecord,radius:number,minutes:number){
 if(['driver','sos'].includes(a.type)||a.type!==b.type||a.busId!==b.busId||label(a)!==label(b)||
   a.lat==null||a.lng==null||b.lat==null||b.lng==null)return false;
 const garbage=a.type==='garbage';
 if(Math.abs(Date.parse(a.time)-Date.parse(b.time))>(garbage?minutes:10)*60000)return false;
 const dx=(a.lng-b.lng)*Math.cos((a.lat+b.lat)*Math.PI/360);
 return Math.hypot(a.lat-b.lat,dx)*111320<=(garbage?radius:15);
}
const store='events';
function open(){
 return new Promise<IDBDatabase>((resolve,reject)=>{
  const req=indexedDB.open('netra-onboard',2);
  req.onupgradeneeded=()=>{
   const db=req.result;
   const table=db.objectStoreNames.contains(store)?req.transaction!.objectStore(store):db.createObjectStore(store,{keyPath:'id'});
   table.createIndex('time','time');
   const rows=table.openCursor();
   rows.onsuccess=()=>{
    const cursor=rows.result;
    if(!cursor)return;
    if(cursor.value.timestamp && !cursor.value.time)cursor.update(convert(cursor.value));
    cursor.continue();
   };
  };
  req.onerror=()=>reject(req.error);
  req.onblocked=()=>reject(Error('Close older NETRA tabs to upgrade storage.'));
  req.onsuccess=()=>{req.result.onversionchange=()=>req.result.close();resolve(req.result)};
 });
}
export async function readEvents(){
 const db=await open();
 return new Promise<EventRecord[]>((resolve,reject)=>{
  const r=db.transaction(store).objectStore(store).getAll();
  r.onsuccess=()=>resolve(r.result.sort((a,b)=>b.time.localeCompare(a.time)));
  r.onerror=()=>reject(r.error);
  db.close();
 });
}
// Check and insert in the same transaction, including when two tabs receive a sighting.
export async function saveEvent(e:EventRecord,merge?:{radius:number;minutes:number}){
 const db=await open();
 return new Promise<boolean>((resolve,reject)=>{
  const tx=db.transaction(store,'readwrite'), table=tx.objectStore(store);
  let saved=false;
  const put=()=>{table.put(e);saved=true};
  if(merge && !['driver','sos'].includes(e.type)){
   const start=new Date(Date.parse(e.time)-(e.type==='garbage'?merge.minutes:10)*60000).toISOString();
   const r=table.index('time').getAll(IDBKeyRange.lowerBound(start));
   r.onsuccess=()=>{if(!r.result.some(b=>repeated(e,b,merge.radius,merge.minutes)))put()};
  } else put();
  tx.oncomplete=()=>resolve(saved);
  tx.onabort=()=>reject(tx.error);
  db.close();
 });
}
