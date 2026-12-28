import type {EventRecord} from './onboard-events';
export type Incident=EventRecord & {test:boolean;falseAlarm?:boolean;falseAlarmDelivered?:boolean;error?:string};
function open(){return new Promise<IDBDatabase>((resolve,reject)=>{
 const r=indexedDB.open('netra-sos',1);r.onupgradeneeded=()=>r.result.createObjectStore('queue',{keyPath:'id'});
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
})}
export async function incidents(){const db=await open();return new Promise<Incident[]>((resolve,reject)=>{
 const r=db.transaction('queue').objectStore('queue').getAll();r.onsuccess=()=>resolve(r.result.sort((a,b)=>b.time.localeCompare(a.time)));r.onerror=()=>reject(r.error);db.close();
})}
export async function persist(e:Incident){const db=await open();return new Promise<Incident>((resolve,reject)=>{
 const tx=db.transaction('queue','readwrite'),store=tx.objectStore('queue');
 let saved=e;
 const get=store.get(e.id);
 get.onsuccess=()=>{
  const old=get.result as Incident|undefined;
  if(old){
   saved={...e,synced:old.synced||e.synced,falseAlarm:old.falseAlarm||e.falseAlarm,
    falseAlarmDelivered:old.falseAlarmDelivered||e.falseAlarmDelivered};
   if(old.delivery==='Acknowledged by Command Center')saved.delivery=old.delivery;
   else if(old.synced&&!e.synced)saved.delivery=old.delivery;
  }
  store.put(saved);
 };
 tx.oncomplete=()=>resolve(saved);tx.onabort=()=>reject(tx.error);db.close();
})}
export const emergencyKinds=['Accident','Medical','Fire','Breakdown','Security','Incident seen on road','Other'];
export function newIncident(busId:string,route:string,fix:{latitude:number;longitude:number;accuracy:number;at:number;speed:number|null;heading:number|null}|null,subtype:string,test:boolean):Incident{
 return {id:crypto.randomUUID(),type:'sos',subtype,severity:'critical',confidence:null,trackId:null,busId,route,
 lat:fix?.latitude??null,lng:fix?.longitude??null,accuracyM:fix?.accuracy??null,gpsAgeS:fix?Math.max(0,(Date.now()-fix.at)/1000):null,
 speed:fix?.speed??null,heading:fix?.heading??null,time:new Date().toISOString(),status:'new',delivery:'Sending',synced:false,test};
}
