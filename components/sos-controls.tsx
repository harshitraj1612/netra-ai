'use client';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Siren} from 'lucide-react';
import {emergencyKinds,incidents,persist,newIncident,type Incident} from '../lib/sos-store';
import {saveEvent,type EventRecord,type Fix} from '../lib/onboard-events';
import styles from './onboard-dashboard.module.css';

export default function SOSControls({busId,route,gps,onEvent,onConnection}:{busId:string;route:string;gps:Fix|null;onEvent:(e:EventRecord)=>void;onConnection:(s:'Error'|'Unavailable'|'Idle'|'Ready')=>void}){
 const [items,setItems]=useState<Incident[]>([]),[error,setError]=useState(''),[token,setToken]=useState(''),[contact,setContact]=useState('');
 const [test,setTest]=useState(false),[phase,setPhase]=useState<'idle'|'hold'|'countdown'>('idle'),[seconds,setSeconds]=useState(5),[kind,setKind]=useState('Other');
 const [ready,setReady]=useState(false);
 const [tokenDraft,setTokenDraft]=useState('');
 const dialog=useRef<HTMLDialogElement>(null);
 const holding=useRef<ReturnType<typeof setTimeout>|null>(null),deadline=useRef(0),latched=useRef(false);
 const inputs=useRef({busId,route,gps,test,kind,token});
 inputs.current={busId,route,gps,test,kind,token};
 const activeTest=useRef(false),busy=useRef(false),eventCallback=useRef(onEvent);eventCallback.current=onEvent;
 useEffect(()=>{setReady(true);void incidents().then(setItems).catch(()=>setError('SOS storage unavailable. Call 112.'));
 try{setToken(localStorage.getItem('netra-sos-token')||'');setTokenDraft(localStorage.getItem('netra-sos-token')||'');setContact(localStorage.getItem('netra-emergency-contact')||'')}catch{}
 return()=>{if(holding.current)clearTimeout(holding.current)};
 },[]);
 async function remember(e:Incident){
  e=await persist(e);setItems(old=>[e,...old.filter(x=>x.id!==e.id)].sort((a,b)=>b.time.localeCompare(a.time)));
  if(!e.test){
   const {test:_test,falseAlarm,falseAlarmDelivered,error:_error,...record}=e;
   await saveEvent(record);eventCallback.current(record);
  }
 }
 useEffect(()=>{
  let alive=true;
  const sync=async()=>{
   if(busy.current)return;busy.current=true;
   try{
    const rows=(await incidents()).sort((a,b)=>Number(a.synced)-Number(b.synced));
    for(const row of rows){
     if(!alive||inputs.current.test)return;
     if(row.test||row.delivery==='Cancelled')continue;
     if(row.delivery==='Acknowledged by Command Center'&&(!row.falseAlarm||row.falseAlarmDelivered))continue;
     if(!inputs.current.token){if(row.error!=='Not sent. Call 112.')await remember({...row,delivery:'Waiting for network',error:'Not sent. Call 112.'});continue}
     if(!navigator.onLine){if(!row.synced)await remember({...row,delivery:'Waiting for network',error:''});continue}
     try{
      const r=await fetch('/fleet-api/sos',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+inputs.current.token},
       body:JSON.stringify(row),signal:AbortSignal.timeout(8000)});
      const d=await r.json();
      if(!r.ok)throw Error(r.status===401?'Device token rejected. Call 112.':d.error||'Delivery unavailable. Call 112.');
      if(d.id!==row.id||!['Delivered','Acknowledged by Command Center'].includes(d.delivery))throw Error('Unverified server receipt. Call 112.');
      const current=(await incidents()).find(e=>e.id===row.id)??row;
      await remember({...current,delivery:d.delivery,synced:true,falseAlarmDelivered:!!d.falseAlarm,error:''});
     }catch(e){await remember({...row,delivery:row.synced?row.delivery:'Waiting for network',error:(row.synced?'Receipt confirmed; status check unavailable. ':'Not sent. Call 112. ')+(e as Error).message})}
    }
   }catch(e){if(alive)setError('SOS queue unavailable. Call 112.')}
   finally{busy.current=false}
  };
  void sync();const t=setInterval(()=>void sync(),5000);window.addEventListener('online',sync);
  return()=>{alive=false;clearInterval(t);window.removeEventListener('online',sync)};
 },[]);
 function release(){if(holding.current){clearTimeout(holding.current);holding.current=null}if(!latched.current)setPhase('idle')}
 function hold(){
  if(phase!=='idle'||holding.current)return;
  activeTest.current=inputs.current.test;latched.current=false;setPhase('hold');
  holding.current=setTimeout(()=>{holding.current=null;latched.current=true;deadline.current=Date.now()+5000;setSeconds(5);setPhase('countdown')},2000);
 }
 async function finish(cancel=false){
  latched.current=false;setPhase('idle');
  const v=inputs.current;
  const e=newIncident(v.busId,v.route,v.gps,v.kind,activeTest.current);
  if(cancel)e.delivery='Cancelled';
  else if(e.test)e.delivery='Delivered';
  else e.delivery=v.token&&navigator.onLine?'Sending':'Waiting for network';
  if(!cancel&&!e.test&&!v.token)e.error='Not sent. Call 112.';
  try{await remember(e)}catch{setError('SOS could not be saved. Call 112.');return}
  if(!cancel&&!e.test&&!v.gps&&navigator.geolocation){
   // Dispatch never waits for this optional fix.
   navigator.geolocation.getCurrentPosition(()=>{},()=>{},{timeout:5000,maximumAge:0});
  }
 }
 useEffect(()=>{
  if(phase!=='countdown')return;
  dialog.current?.showModal();
  dialog.current?.querySelector<HTMLButtonElement>('button')?.focus();
  const t=setInterval(()=>{const left=Math.ceil((deadline.current-Date.now())/1000);setSeconds(Math.max(0,left));if(left<=0){clearInterval(t);void finish()}},100);
  return()=>clearInterval(t);
 },[phase]);
 const latest=items.find(e=>e.test===test);
 useEffect(()=>{onConnection(!token?'Unavailable':latest?.error?'Error':latest?.synced?'Ready':'Idle')},[token,latest?.error,latest?.synced,onConnection]);
 const place=gps?gps.latitude.toFixed(6)+', '+gps.longitude.toFixed(6):'Location unavailable';
 const sms='SOS '+(busId||'Bus ID missing')+' '+route+' '+place;
 const trigger=<button className={styles.sos} aria-label="Hold SOS for two seconds" aria-describedby="sos-help"
 onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);hold()}} onPointerUp={release} onPointerCancel={release} onBlur={release}
 onKeyDown={e=>{if((e.key===' '||e.key==='Enter')&&!e.repeat){e.preventDefault();hold()}}} onKeyUp={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();release()}}}>
 <Siren size={17}/>{phase==='hold'?'Keep holding':'SOS'}</button>;
 return <>
 {ready&&document.getElementById('sos-trigger')&&createPortal(trigger,document.getElementById('sos-trigger')!)}
 <section className={styles.card} id="sos-status">
 <div className={styles.cardHead}><div><span className={styles.eyebrow}>EMERGENCY</span><h2>SOS status</h2></div><Siren size={18}/></div>
 {test&&<p className={styles.testBanner}>TEST MODE · Local simulation only</p>}
 <p id="sos-help" className={styles.note}>Hold SOS for 2 seconds. Then you have 5 seconds to cancel.</p>
 <p role="status">{test&&latest?'Simulated · ':''}{latest?.delivery??'No SOS sent'}</p>
 {latest?.error&&<p role="alert">{latest.error}</p>}
 {error&&<p role="alert">{error}</p>}
 {!token&&!test&&<p className={styles.note}>Not sent. Call 112. Connect an operator device token in SOS settings.</p>}
 <div className={styles.emergencyActions}>
 <a aria-disabled={test} href={test?undefined:'tel:112'}>Call <strong>112</strong></a>
 <a aria-disabled={test||!contact} href={!test&&contact?'sms:'+contact+'?body='+encodeURIComponent(sms):undefined}>Text emergency contact</a>
 </div>
 {latest&&<p className={styles.note}>{new Date(latest.time).toLocaleString()} · {latest.subtype} · {latest.lat==null?'Location missing':latest.lat.toFixed(5)+', '+latest.lng?.toFixed(5)} · {latest.busId||'Bus ID missing'}</p>}
 {latest&&latest.delivery!=='Cancelled'&&!latest.falseAlarm&&<button className={styles.export} onClick={()=>void remember({...latest,falseAlarm:true,falseAlarmDelivered:false}).catch(()=>setError('Could not save false alarm update.'))}>Send false alarm update</button>}
 {latest?.falseAlarm&&<p>{latest.falseAlarmDelivered?'False alarm update delivered':'False alarm update waiting for delivery'}</p>}
 <details className={styles.sighting}><summary>SOS settings</summary>
 <label>Operator device token<input type="password" autoComplete="off" value={tokenDraft} onChange={e=>setTokenDraft(e.target.value)} /></label>
 <button className={styles.export} onClick={()=>{localStorage.setItem('netra-sos-token',tokenDraft.trim());setToken(tokenDraft.trim())}}>Save device token</button>
 <label>Emergency contact<input type="tel" value={contact} onChange={e=>{const value=e.target.value.replace(/[^+0-9]/g,'');setContact(value);localStorage.setItem('netra-emergency-contact',value)}}/></label>
 <label><input type="checkbox" disabled={phase!=='idle'} checked={test} onChange={e=>setTest(e.target.checked)}/> Test mode</label>
 <p className={styles.note}>Test incidents stay on this device. Calls and texts are disabled in test mode. Live delivery pauses while test mode is on and resumes when it is off.</p>
 </details>
 </section>
 {phase==='countdown'&&<dialog ref={dialog} className={styles.sosCountdown} aria-label="SOS countdown" onCancel={e=>{e.preventDefault();void finish(true)}}>
 <div><h2>{activeTest.current?'TEST MODE · ':''}SOS sends in {seconds} seconds</h2>
 <label>Emergency type (optional)<select value={kind} onChange={e=>setKind(e.target.value)}>{emergencyKinds.map(k=><option key={k}>{k}</option>)}</select></label>
 <button autoFocus onClick={()=>void finish(true)}>Cancel SOS</button>
 <p>Choosing a type does not delay sending.</p></div>
 </dialog>}
 </>;
}
