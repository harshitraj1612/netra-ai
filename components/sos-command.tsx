'use client';
import {useEffect,useRef,useState} from 'react';
type Row={id:string;registration:string;received_at:string;acknowledged_at:string|null;false_alarm_at:string|null;payload:{subtype:string;busId:string;route:string;lat:number|null;lng:number|null;accuracyM:number|null;gpsAgeS:number|null;time:string}};
export default function SOSCommand(){
 const [rows,setRows]=useState<Row[]>([]),[error,setError]=useState(''),[sound,setSound]=useState(false);
 const audio=useRef<AudioContext|null>(null),seen=useRef(new Set<string>());
 async function refresh(){
  try{const r=await fetch('/fleet-api/sos',{cache:'no-store'});if(!r.ok)throw Error('SOS queue unavailable');const data:Row[]=await r.json();
   if(data.some(e=>!e.acknowledged_at&&!seen.current.has(e.id))&&audio.current?.state==='running'){
    const a=audio.current,o=a.createOscillator(),g=a.createGain();o.frequency.value=880;g.gain.value=.15;o.connect(g);g.connect(a.destination);o.start();o.stop(a.currentTime+.4);
   }
   seen.current=new Set(data.map(e=>e.id));setRows(data);setError('');
  }catch(e){setError((e as Error).message)}
 }
 useEffect(()=>{void refresh();const t=setInterval(()=>void refresh(),3000);return()=>{clearInterval(t);void audio.current?.close()}},[]);
 return <section className="a-card"><h2>Emergency SOS</h2><p>New incidents appear first. Acknowledgement confirms receipt by an operator.</p>
 <button className="a-btn" onClick={async()=>{audio.current??=new AudioContext();await audio.current.resume();setSound(true);seen.current.clear();void refresh()}}>{sound?'Alert sound enabled':'Enable SOS alert sound'}</button>
 {error&&<p role="alert">{error} · Displayed records may be old.</p>}
 {!rows.length&&<p>No received SOS incidents.</p>}
 {rows.map(e=><article className="a-card" key={e.id}><h3>{e.payload.subtype} · {e.registration}</h3>
 <p>{e.payload.route||'Route missing'} · {new Date(e.payload.time).toLocaleString()}</p>
 <p>{e.payload.lat==null?'Location missing':e.payload.lat+', '+e.payload.lng+' · accuracy '+(e.payload.accuracyM??'unknown')+' m · GPS age '+(e.payload.gpsAgeS??'unknown')+' s'}</p>
 {e.false_alarm_at&&<p>False alarm reported · {new Date(e.false_alarm_at).toLocaleString()}</p>}
 {e.acknowledged_at?<p>Acknowledged · {new Date(e.acknowledged_at).toLocaleString()}</p>:<button className="a-btn" onClick={async()=>{try{const r=await fetch('/fleet-api/sos/'+e.id+'/ack',{method:'POST'});if(!r.ok)throw Error('Acknowledgement failed');await refresh()}catch(e){setError((e as Error).message)}}}>Acknowledge SOS</button>}
 </article>)}</section>;
}
