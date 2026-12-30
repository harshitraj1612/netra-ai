'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Eye,EyeOff,Camera,CameraOff,Volume2,AlertTriangle,ShieldAlert,ScanFace} from 'lucide-react';
import {DriverSafetyAnalyzer} from '../lib/driver-safety.mjs';
import type {EventRecord,Fix} from '../lib/onboard-events';
import styles from './onboard-dashboard.module.css';

type State='Off'|'Calibrating'|'Awake'|'Drowsy'|'Alarm'|'Not monitoring';
type Health='Idle'|'Ready'|'Unavailable'|'Error';
type Sample={type:'result';face:boolean;eyesEnabled:boolean;headEnabled:boolean;eyesClosed:boolean|null;jawOpen:number|null;pitch:number|null;at:number};
const stateHealth=(state:State,running:boolean,failed:boolean):Health=>failed?'Error':!running?'Idle':state==='Not monitoring'?'Unavailable':'Ready';

export default function DriverWatch({requested,busId,route,gps,onEvent,onHealth,onSound,onAlarm,onNotice}:{requested:boolean;busId:string;route:string;gps:Fix|null;onEvent:(event:EventRecord)=>void;onHealth:(value:Health)=>void;onSound:(ready:boolean)=>void;onAlarm:(value:string|null)=>void;onNotice:(value:string|null)=>void}){
 const video=useRef<HTMLVideoElement>(null),stream=useRef<MediaStream|null>(null),worker=useRef<Worker|null>(null),audio=useRef<AudioContext|null>(null),wake=useRef<WakeLockSentinel|null>(null),analyzer=useRef(new DriverSafetyAnalyzer()),timer=useRef<ReturnType<typeof setTimeout>|null>(null),testTimer=useRef<ReturnType<typeof setInterval>|null>(null),testAlarmRef=useRef(false),inFlight=useRef(false),enabled=useRef({eyes:false,head:false}),monitoring=useRef(false),warningAt=useRef(0),lastAlarmSound=useRef(0),generation=useRef(0),outputs=useRef({onEvent,onHealth,onSound,onAlarm,onNotice});
 outputs.current={onEvent,onHealth,onSound,onAlarm,onNotice};
 const [state,setState]=useState<State>('Off'),[devices,setDevices]=useState<MediaDeviceInfo[]>([]),[deviceId,setDeviceId]=useState(''),[message,setMessage]=useState('Camera is off. Select Driver in Camera role or start here.'),[failed,setFailed]=useState(false),[sound,setSound]=useState(false),[eyes,setEyes]=useState(false),[head,setHead]=useState(false),[calibration,setCalibration]=useState(10),[hidden,setHidden]=useState(false),[testAlarm,setTestAlarm]=useState(false),[busy,setBusy]=useState(false),[busStopped,setBusStopped]=useState(false),[latency,setLatency]=useState<number|null>(null);
 enabled.current={eyes,head};
 const tone=useCallback((frequency:number,duration:number,gainValue:number)=>{const ctx=audio.current;if(!ctx||ctx.state!=='running')return;try{const oscillator=ctx.createOscillator(),gain=ctx.createGain();oscillator.type='sine';oscillator.frequency.value=frequency;gain.gain.value=gainValue;oscillator.connect(gain);gain.connect(ctx.destination);oscillator.start();oscillator.stop(ctx.currentTime+duration)}catch{}},[]);
 const update=(next:State)=>{setState(next);outputs.current.onHealth(stateHealth(next,monitoring.current,failed));outputs.current.onAlarm(next==='Alarm'?analyzer.current.alarm??'Driver safety alarm':null);outputs.current.onNotice(next==='Not monitoring'?'Driver camera not monitoring':null)};
 const stopPreview=useCallback(()=>{generation.current++;if(stream.current){stream.current.getTracks().forEach(t=>t.stop());stream.current=null}if(video.current){video.current.pause();video.current.srcObject=null}setDevices([]);setDeviceId('')},[]);
 const acquire=useCallback(async(id=deviceId)=>{
  if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera access is unavailable in this browser or page context.');
  const next=await navigator.mediaDevices.getUserMedia({audio:false,video:{...(id?{deviceId:{exact:id}}:{facingMode:'user'}),width:{ideal:640},height:{ideal:480},frameRate:{ideal:15,max:30}}});
  const old=stream.current;stream.current=next;
  if(video.current){video.current.srcObject=next;await video.current.play().catch(()=>{})}
  old?.getTracks().forEach(t=>t.stop());
  const found=await navigator.mediaDevices.enumerateDevices();const cameras=found.filter(x=>x.kind==='videoinput');setDevices(cameras);const active=next.getVideoTracks()[0]?.getSettings().deviceId||'';setDeviceId(active);
  return next;
 },[deviceId]);
 useEffect(()=>{
  if(!requested||stream.current)return;
  const current=generation.current;
  void acquire().then(()=>{if(current===generation.current)setMessage('Driver camera preview · monitoring is off.')}).catch(e=>{if(current!==generation.current)return;setMessage((e as Error).name==='NotReadableError'?'Driver camera is busy. Choose a second camera or device; the road camera was left running.':(e as Error).name==='NotAllowedError'?'Camera permission denied. Allow camera access, then select Driver again.':String((e as Error).message||'Camera unavailable'));setFailed(true);outputs.current.onHealth('Error')});
  },[requested,acquire]);
 useEffect(()=>{if(requested)return;if(!monitoring.current&&stream.current){stopPreview();setMessage('Camera is off. Select Driver in Camera role or start here.')}},[requested,stopPreview]);
 useEffect(()=>{
  if(!monitoring.current||!worker.current)return;
  worker.current.postMessage({type:'configure',eyes,head});
  if(!eyes&&!head){analyzer.current.state='Not monitoring';update('Not monitoring');setMessage('Enable at least one analysis output to monitor. Outputs are off by default.')}
  else if(analyzer.current.state==='Not monitoring'){analyzer.current.start(performance.now());update('Calibrating')}
 },[eyes,head]);
 const cleanupMonitor=useCallback((keepPreview:boolean)=>{
  monitoring.current=false;inFlight.current=false;if(timer.current)clearTimeout(timer.current);timer.current=null;worker.current?.terminate();worker.current=null;void wake.current?.release().catch(()=>{});wake.current=null;audio.current?.close().catch(()=>{});audio.current=null;setSound(false);outputs.current.onSound(false);outputs.current.onAlarm(null);outputs.current.onNotice(null);analyzer.current.reset(true);update('Off');if(!keepPreview)stopPreview();
 },[stopPreview]);
 const logAlert=useCallback((subtype:string,severity:'high'|'critical')=>{
  const event:EventRecord={id:crypto.randomUUID(),type:'driver',subtype,severity,confidence:null,trackId:null,busId:busId.trim(),route:route.trim(),lat:gps?.latitude??null,lng:gps?.longitude??null,accuracyM:gps?.accuracy??null,gpsAgeS:gps?Math.max(0,(Date.now()-gps.at)/1000):null,speed:gps?.speed??null,heading:gps?.heading??null,time:new Date().toISOString(),status:'new',delivery:null,synced:false};
  void import('../lib/onboard-events').then(({saveEvent})=>saveEvent(event)).then(()=>outputs.current.onEvent(event)).catch(()=>setMessage('Driver alert could not be stored. Camera processing remains on device.'));
 },[busId,gps,route]);
 const onWorkerMessage=useCallback((event:MessageEvent)=>{
  const data=event.data;
  if(data.type==='ready'){worker.current?.postMessage({type:'configure',eyes:enabled.current.eyes,head:enabled.current.head});setMessage('On-device face model ready. Calibrating requires a stopped bus and eyes open.');return}
  if(data.type==='configured')return;
  if(data.type==='error'){setFailed(true);setMessage('Face model unavailable: '+data.message+' Driver watch stopped.');cleanupMonitor(true);setFailed(true);outputs.current.onHealth('Error');return}
  if(data.type!=='result')return;
  inFlight.current=false;
  const sample=data as Sample,now=performance.now();
  setLatency(Math.max(0,Math.round(now-sample.at)));
  if(!sample.eyesEnabled&&!sample.headEnabled){update('Not monitoring');return}
  const before=analyzer.current.state;
  const result=analyzer.current.observe({now,face:sample.face,eyesEnabled:sample.eyesEnabled,headEnabled:sample.headEnabled,eyesClosed:sample.eyesClosed,jawOpen:sample.jawOpen,pitch:sample.pitch});
  update(result.state as State);if(testAlarmRef.current){setState('Alarm');outputs.current.onAlarm('TEST ALARM')}
  if(result.state==='Calibrating'&&result.calibrationStart!==null)setCalibration(Math.max(0,Math.ceil((10000-(now-result.calibrationStart))/1000)));
  if(result.state==='Alarm'&&now-lastAlarmSound.current>850){lastAlarmSound.current=now;tone(960,.45,.42)}
  if(result.state==='Alarm'&&before!=='Alarm'){
   const kind=result.alarm??'Driver safety alarm';setMessage('Alarm repeats until eyes are open and head is up for 5 seconds.');logAlert(kind,'critical');
  }else if(result.state==='Drowsy'&&before!=='Drowsy'){
   const kind=(result.eyeRatio??0)>.15?'Eyes closed for more than 15% of the last minute':'Three yawns in five minutes';setMessage(kind+' · caution');logAlert(kind,'high');tone(570,.25,.25);
  }
 },[cleanupMonitor,logAlert,tone]);
 const start=async()=>{
  if(busy||monitoring.current)return;setBusy(true);setFailed(false);setMessage('Starting the private on-device monitor…');
  try{
   if(!stream.current)await acquire();
   const Ctx=window.AudioContext;if(!Ctx)throw Error('Alert sound is unavailable. Monitoring did not start.');
   const context=new Ctx();audio.current=context;await context.resume();if(context.state!=='running')throw Error('Tap Start monitoring again to unlock alert sound.');setSound(true);outputs.current.onSound(true);
   const w=new Worker(new URL('../lib/driver-face-worker.ts',import.meta.url),{type:'module'});worker.current=w;
   await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Face model load timed out.')),30000);w.onmessage=e=>{if(e.data.type==='ready'){clearTimeout(timeout);resolve()}else if(e.data.type==='error'){clearTimeout(timeout);reject(Error(e.data.message))}};w.onerror=e=>{clearTimeout(timeout);reject(Error(e.message||'Face model worker failed'))};w.postMessage({type:'init'})});
   w.onmessage=onWorkerMessage;monitoring.current=true;analyzer.current.start(performance.now());update(eyes||head?'Calibrating':'Not monitoring');
   if(!eyes&&!head)setMessage('Monitoring is off until eyes/blinks or head angle is enabled in settings.');
   try{wake.current=await navigator.wakeLock?.request('screen')??null}catch{setMessage('Screen wake lock unavailable. Keep NETRA visible during monitoring.')}
   let last=0;const tick=async()=>{if(!monitoring.current)return;const v=video.current;if(v&&!document.hidden&&v.readyState>=2&&!inFlight.current&&performance.now()-last>=200){last=performance.now();inFlight.current=true;try{const bitmap=await createImageBitmap(v);worker.current?.postMessage({type:'frame',bitmap,time:performance.now()},[bitmap])}catch{inFlight.current=false}}timer.current=setTimeout(tick,50)};void tick();
   setMessage('Face model loading complete · 10-second calibration with bus stopped and driver eyes open.');
  }catch(e){const text=(e as Error).message||'Driver monitor unavailable';setFailed(true);setMessage(text.includes('NotReadableError')?'Driver camera is busy. Choose a second camera or device; the road camera was left running.':text);cleanupMonitor(true);setFailed(true);outputs.current.onHealth('Error')}
  finally{setBusy(false)}
 };
 const stop=()=>{if(analyzer.current.alarm){setMessage('Alarm remains active until eyes are open and head is up for 5 seconds.');return}cleanupMonitor(true);setBusStopped(false);setMessage('Monitoring stopped. Driver camera preview is still local.')};
 const test=async()=>{if(!audio.current||audio.current.state!=='running'){setMessage('Start monitoring first to unlock alert sound.');return}testAlarmRef.current=true;setTestAlarm(true);setState('Alarm');outputs.current.onAlarm('TEST ALARM');tone(960,.5,.42);const end=Date.now()+4000;if(testTimer.current)clearInterval(testTimer.current);testTimer.current=setInterval(()=>{if(Date.now()>=end){if(testTimer.current)clearInterval(testTimer.current);testTimer.current=null;testAlarmRef.current=false;setTestAlarm(false);update(analyzer.current.state as State)}else tone(960,.35,.42)},700)};
 useEffect(()=>{
  const clock=setInterval(()=>{if(!monitoring.current)return;const now=performance.now(),s=analyzer.current.tick(now);if(s.state==='Not monitoring'){update('Not monitoring');const absent=now-(s.lastFaceAt??now);setMessage(absent>=3000?'Face not visible for 3 seconds. Check camera position and lighting.':'Face not in this frame. Checking camera view.');if(absent>=3000&&Date.now()-warningAt.current>2500){warningAt.current=Date.now();tone(520,.2,.18)}}},250);
  const visibility=()=>{setHidden(document.hidden);if(document.hidden&&monitoring.current){setMessage('Page hidden · monitoring reliability is reduced. Return to NETRA.');tone(520,.5,.3)}else if(!document.hidden&&monitoring.current){void navigator.wakeLock?.request('screen').then(x=>wake.current=x).catch(()=>{});setMessage('NETRA visible · on-device monitoring resumed.')}};
  document.addEventListener('visibilitychange',visibility);return()=>{clearInterval(clock);document.removeEventListener('visibilitychange',visibility);if(testTimer.current)clearInterval(testTimer.current);testAlarmRef.current=false;cleanupMonitor(false)};
 },[cleanupMonitor,tone]);
 const active=monitoring.current;
 const statusIcon=state==='Alarm'?<ShieldAlert size={17}/>:state==='Not monitoring'?<EyeOff size={17}/>:state==='Off'?<CameraOff size={17}/>:<Eye size={17}/>;
 const stateText=testAlarm?'TEST ALARM':state;
 const fixText=gps?`GPS ${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)} ±${Math.round(gps.accuracy)}m`:'GPS location missing';
 return <section className={'a-card '+styles.driverWatch} id="driver-watch">
  <div className="a-cardhead"><div><h2><ScanFace size={20}/> Driver watch</h2><p className="a-muted">On-device face cues · no face images, landmarks or video are saved</p></div><span className={state==='Alarm'?'a-error':'a-muted'}>{statusIcon} {stateText}</span></div>
  <div className={styles.driverVideoWrap}><video ref={video} className={styles.driverVideo} autoPlay muted playsInline aria-label="Local driver camera preview"/><div className={styles.driverVideoOverlay} hidden={!!stream.current}>Driver camera preview</div>{(state==='Alarm'||state==='Not monitoring'||testAlarm)&&<div className={styles.driverVideoAlert} role={state==='Alarm'||testAlarm?'alert':'status'}>{testAlarm?'TEST ALARM · Driver alert sound':state==='Alarm'?`DRIVER ALARM · ${analyzer.current.alarm}`:'NOT MONITORING · Face not visible'}</div>}</div>
  {hidden&&<p role="alert" className={styles.driverWarning}><AlertTriangle size={16}/> Page is hidden. Driver monitoring may be throttled; return to NETRA.</p>}
  <div className={styles.driverControls}>
   <label>Driver camera<select aria-label="Driver camera device" value={deviceId} disabled={active} onChange={e=>{const id=e.target.value;setDeviceId(id);void acquire(id).catch(error=>setMessage('Could not switch driver camera: '+error.message))}}><option value="">Default / front camera</option>{devices.map((d,i)=><option key={d.deviceId||i} value={d.deviceId}>{d.label||'Camera '+(i+1)}</option>)}</select></label>
   <label className={styles.driverStopped}><input type="checkbox" checked={busStopped} disabled={active} onChange={e=>setBusStopped(e.target.checked)}/> Bus is stopped · driver eyes open</label>
   {!active?<button className="a-btn primary" disabled={busy||!busStopped||(!eyes&&!head)||(gps?.speed!==null&&gps?.speed!==undefined&&gps.speed>.5)} onClick={()=>void start()}><Camera size={16}/> {busy?'Loading…':'Start monitoring'}</button>:<button className="a-btn" onClick={stop}><CameraOff size={16}/> Stop monitoring</button>}
   <button className="a-btn" disabled={!active||testAlarm} onClick={()=>void test()}>Test alarm</button>
  </div>
  <p className={styles.driverMessage} role="status">{message}</p>
  <div className={styles.driverMetrics}><span>Alerts this trip <b>{analyzer.current.alertCount}</b></span><span>Last alert <b>{analyzer.current.lastAlertAt===null?'—':new Date(Date.now()-(performance.now()-analyzer.current.lastAlertAt)).toLocaleTimeString()}</b></span><span>GPS <b>{fixText}</b></span><span>Face model <b>{failed?'Error':active?'Ready':'Idle'}</b></span><span>Frame latency <b>{latency===null?'Unavailable':`${latency} ms`}</b></span><span>Memory <b>Unavailable</b></span></div>
  <details className={styles.driverSettings}><summary>Monitoring settings</summary><label><input type="checkbox" checked={eyes} onChange={e=>setEyes(e.target.checked)}/> Enable blink and yawn analysis</label><label><input type="checkbox" checked={head} onChange={e=>setHead(e.target.checked)}/> Enable head angle analysis</label><p>Both outputs start off. Enable at least one output before starting. Calibration runs for 10 seconds and needs a stopped bus and open eyes. Eye closure ≥80% for 1.5 seconds or a head drop for 1.5 seconds starts a repeating alarm. Drowsy caution: eyes closed for more than 15% of the last minute, or three sustained yawns in five minutes. Head angle is relative to calibration. These thresholds have not been validated on local bus video.</p><p>Camera frames, face landmarks and recordings stay out of storage and are not sent to a server. MediaPipe may send API usage and performance metrics to Google; see the bundled privacy notice. This aid does not diagnose fatigue or replace driver rest. A single-camera phone may not support simultaneous road and driver feeds. Select a second camera or device if the driver preview reports the camera is busy.</p><span><Volume2 size={15}/> Alert sound {sound?'unlocked':'not unlocked'}</span></details>
  {state==='Calibrating'&&<p className={styles.driverCalibration} aria-live="polite">Calibration · {calibration}s remaining</p>}
 </section>;
}
