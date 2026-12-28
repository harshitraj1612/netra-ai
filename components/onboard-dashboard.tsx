'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, ScanLine, Siren, Volume2, Activity, AlertTriangle, Camera, ChevronDown, CircleHelp, Cloud, Gauge, MapPin, Radio, Settings2, ShieldCheck, WifiOff, Download, Menu, X, Bus, SlidersHorizontal, ChartNoAxesCombined, ArrowUpRight } from 'lucide-react';
import SOSControls from './sos-controls';
import DriverWatch from './driver-watch';
import LivePreview, { type LiveBox, type LiveStats } from './live-preview';
import dynamic from 'next/dynamic';
import styles from './onboard-dashboard.module.css';

const OnboardMap = dynamic(() => import('./onboard-map'), { ssr: false, loading: () => <div className={styles.mapBlank}>Loading map…</div> });
import {detectors,features,driver,sos,byType,reading,Confirmations,type Lane,type Monitor} from '../lib/detectors';
import {readEvents,saveEvent,label,roadEvent,type EventRecord} from '../lib/onboard-events';
const trafficClasses=detectors[0].classes;
const distanceM=(a:{latitude:number|null;longitude:number|null},b:{latitude:number;longitude:number})=>{if(a.latitude===null||a.longitude===null)return Infinity;const rad=Math.PI/180,lat=(a.latitude+b.latitude)/2*rad;return Math.hypot((a.latitude-b.latitude)*111320,(a.longitude-b.longitude)*111320*Math.cos(lat))};

type Health = 'Error' | 'Unavailable' | 'Idle' | 'Ready';
type DeviceMetrics = { heapUsed:number|null; heapLimit:number|null; deviceMemory:number|null; storageUsed:number|null; storageQuota:number|null; cacheCount:number|null; longTasks:number|null; sampledAt:number|null };

function Status({ value }: { value: Health }) {
  return <span className={`${styles.status} ${value === 'Ready' ? styles.good : value === 'Unavailable' || value === 'Error' ? styles.warn : ''}`}><i aria-hidden="true" />{value}</span>;
}

export default function OnboardDashboard() {
  const [now, setNow] = useState<Date | null>(null);
  const [busId, setBusId] = useState('');
  const [route, setRoute] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const drawer = useRef<HTMLDialogElement>(null);
  const config = useRef<HTMLDivElement>(null);
  const [gpsOn,setGpsOn]=useState(false),[gps,setGps]=useState<{latitude:number;longitude:number;accuracy:number;speed:number|null;heading:number|null;at:number}|null>(null),[gpsMessage,setGpsMessage]=useState('GPS permission not requested');
  const [networkOnline,setNetworkOnline]=useState(false);
  const [events,setEvents]=useState<EventRecord[]>([]),[stats,setStats]=useState<LiveStats|null>(null),[visible,setVisible]=useState<LiveBox[]>([]),[analysis,setAnalysis]=useState(false),[dbReady,setDbReady]=useState(false);
  const [trafficHistory,setTrafficHistory]=useState<(number|null)[]>(Array(60).fill(null)),[roadHistory,setRoadHistory]=useState<Array<{pothole:number;crack:number}|null>>(Array(60).fill(null)),[mergeDistance,setMergeDistance]=useState(15),[mergeMinutes,setMergeMinutes]=useState(10);
  const [gpsTrail,setGpsTrail]=useState<{latitude:number;longitude:number;at:number}[]>([]);
  const trafficRef=useRef<number|null>(null),roadRef=useRef<{pothole:number;crack:number}|null>(null);
  const [cacheState,setCacheState]=useState('Checking');
  const [deviceMetrics,setDeviceMetrics]=useState<DeviceMetrics>({heapUsed:null,heapLimit:null,deviceMemory:null,storageUsed:null,storageQuota:null,cacheCount:null,longTasks:null,sampledAt:null});
  const [sosConnection,setSosConnection]=useState<Health>('Unavailable');
  const [cameraRole,setCameraRole]=useState<'Road'|'Driver'>('Road');
  const [driverHealth,setDriverHealth]=useState<Health>('Idle');
  const [driverSound,setDriverSound]=useState(false);
  const [driverAlarm,setDriverAlarm]=useState<string|null>(null);
  const [driverNotice,setDriverNotice]=useState<string|null>(null);
  useEffect(()=>{
    if(!('serviceWorker' in navigator)){setCacheState('Unavailable');return}
    const channel=new MessageChannel();
    channel.port1.onmessage=e=>setCacheState(e.data?'Cached':'Unavailable');
    void navigator.serviceWorker.register('../onboard-cache.js',{scope:'./'})
      .then(()=>navigator.serviceWorker.ready).then(reg=>{
        if(!navigator.onLine){setCacheState('Offline');return}
        const assets=performance.getEntriesByType('resource').map(r=>r.name).filter(s=>s.startsWith(location.origin+'/')&&s.includes('/_next/static/'));
        reg.active?.postMessage({type:'prime',assets},[channel.port2]);
      }).catch(()=>setCacheState('Unavailable'));
    return ()=>channel.port1.close();
  },[]);
  const traffic=useMemo(()=>visible.reduce<Record<string,number>>((a,b)=>trafficClasses.includes(b.label)?(a[b.label]=(a[b.label]||0)+1,a):a,{}),[visible]);
  const trafficTotal=Object.values(traffic).reduce((a,b)=>a+b,0), trafficLevel=trafficTotal<5?'Low':trafficTotal<15?'Medium':trafficTotal<25?'High':'Congested';

  useEffect(()=>{let alive=true;readEvents().then(v=>{if(alive){setEvents(v);setDbReady(true)}}).catch(()=>{setDbReady(false);setStorageError('Offline storage unavailable. Close older NETRA tabs and reload.')});return()=>{alive=false}},[]);
  useEffect(()=>{const update=()=>setNetworkOnline(navigator.onLine);update();window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}},[]);
  useEffect(()=>{try{const s=localStorage.getItem('netra-onboard-dedupe-v1');if(s){const v=JSON.parse(s);if(Number.isFinite(v.distance))setMergeDistance(Math.min(100,Math.max(1,v.distance)));if(Number.isFinite(v.minutes))setMergeMinutes(Math.min(120,Math.max(1,v.minutes)))}}catch{}},[]);
  useEffect(()=>{
    let alive=true, longTasks=0;
    const observer=typeof PerformanceObserver!=='undefined'&&PerformanceObserver.supportedEntryTypes?.includes('longtask')?new PerformanceObserver(list=>{longTasks+=list.getEntries().length}):null;
    try{observer?.observe({type:'longtask',buffered:true})}catch{}
    const sample=async()=>{
      const performanceMemory=(performance as Performance&{memory?:{usedJSHeapSize:number;jsHeapSizeLimit:number}}).memory;
      let storageUsed:number|null=null,storageQuota:number|null=null,cacheCount:number|null=null;
      try{const estimate=await navigator.storage?.estimate();storageUsed=typeof estimate?.usage==='number'?estimate.usage:null;storageQuota=typeof estimate?.quota==='number'?estimate.quota:null}catch{}
      try{cacheCount='caches'in window?(await caches.keys()).length:null}catch{}
      if(alive)setDeviceMetrics({heapUsed:performanceMemory?.usedJSHeapSize??null,heapLimit:performanceMemory?.jsHeapSizeLimit??null,deviceMemory:(navigator as Navigator&{deviceMemory?:number}).deviceMemory??null,storageUsed,storageQuota,cacheCount,longTasks,sampledAt:Date.now()});
    };
    void sample();const id=window.setInterval(()=>void sample(),10000);
    return()=>{alive=false;window.clearInterval(id);observer?.disconnect()};
  },[]);
  useEffect(()=>{try{localStorage.setItem('netra-onboard-dedupe-v1',JSON.stringify({distance:mergeDistance,minutes:mergeMinutes}))}catch{}},[mergeDistance,mergeMinutes]);
  useEffect(()=>{const id=window.setInterval(()=>{setTrafficHistory(old=>[...old.slice(-59),trafficRef.current]);setRoadHistory(old=>[...old.slice(-59),roadRef.current])},1000);return()=>window.clearInterval(id)},[]);
  useEffect(()=>{if(!gpsOn)return;setGpsTrail([]); if(!navigator.geolocation){setGpsMessage('GPS unavailable in this browser');return}const id=navigator.geolocation.watchPosition(p=>{const at=Date.now(),point={latitude:p.coords.latitude,longitude:p.coords.longitude,at};setGps({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,speed:p.coords.speed,heading:p.coords.heading,at});setGpsMessage('GPS connected')},e=>{setGps(null);setGpsMessage(e.code===1?'Location permission denied':e.code===2?'GPS signal unavailable':'GPS timed out')},{enableHighAccuracy:true,maximumAge:5000,timeout:15000});return()=>{navigator.geolocation.clearWatch(id);setGps(null);setGpsTrail([])}},[gpsOn]);
  const [monitor,setMonitor]=useState<Monitor|null>(null);
  const [hidden,setHidden]=useState<string[]>([]);
  const [filter,setFilter]=useState('all');
  const [storageError,setStorageError]=useState('');
  const confirmations=useRef(new Confirmations());
  const freshGps=gps && Date.now()-gps.at<=30000 ? gps : null;
  function onObserved(boxes:LiveBox[],lane:Lane,threshold:number,live:boolean) {
    if(!live)return;
    const confirmed=confirmations.current.observe(boxes,lane,performance.now(),threshold,!!freshGps&&!!busId.trim()&&dbReady);
    if(!freshGps)return;
    for(const box of confirmed){
      const event=roadEvent(box,freshGps,busId,route);
      void saveEvent(event,{radius:mergeDistance,minutes:mergeMinutes}).then(saved=>{
        if(saved)setEvents(old=>[event,...old]);
      }).catch(()=>{confirmations.current.reset();setStorageError('Could not save the event on this device.')});
    }
  }
  async function updateStatus(event:EventRecord,status:EventRecord['status']){
    const next={...event,status,synced:false};
    try {
      await saveEvent(next);
      setEvents(old=>old.map(x=>x.id===event.id?next:x));
    } catch {setStorageError('Status change could not be saved.')}
  }
  function exportCsv(){
    const columns:(keyof EventRecord)[]=['id','type','subtype','severity','confidence','trackId','busId','route','lat','lng','accuracyM','gpsAgeS','speed','heading','time','status','delivery','synced'];
    const rows=[columns,...events.map(e=>columns.map(k=>e[k]))];
    const blob=new Blob([rows.map(r=>r.map(x=>'"'+String(x??'').replaceAll('"','""')+'"').join(',')).join('\n')],{type:'text/csv'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='netra-onboard-events.csv';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  useEffect(()=>{ confirmations.current.reset(); },[busId,route]);
  const openSOS=(e:EventRecord)=>e.type==='sos' && e.status!=='resolved' && e.delivery?.toLowerCase()!=='cancelled';
  const log=events.filter(e=>openSOS(e)||(Date.now()-Date.parse(e.time)<300000 && (filter==='all'||filter===e.type)))
    .sort((a,b)=>Number(openSOS(b))-Number(openSOS(a)));
  const roadReading=reading(detectors[1],monitor);
  const damageReading=roadReading.state==='Off'?reading(detectors[2],monitor):roadReading;
  const trafficReady=reading(detectors[0],monitor).count!==undefined;
  trafficRef.current=trafficReady?trafficTotal:null;
  const savingMessage=storageError || (monitor&&!monitor.driver ? monitor.replay?'Local video · Preview only. No location records saved.':
    !freshGps?(gpsOn?'Not saved: no fresh GPS fix':'Not saved: GPS is off'):!busId.trim()?'Enter a Bus ID to save road events.':'':'');
  const strip=<>
    <div className={styles.strip} role="group" aria-label="Detection overlays">
      {detectors.map(f=>{
        const {state,count,reason}=reading(f,monitor);
        const shown=!hidden.includes(f.id);
        return <button key={f.id} type="button" aria-pressed={shown} title={reason+' · '+(shown?'Hide':'Show')+' overlay'}
          onClick={()=>setHidden(old=>shown?[...old,f.id]:old.filter(id=>id!==f.id))} data-state={state}>
          <f.icon size={17} color={shown?f.color:undefined}/>
          <b>{f.name}</b>
          {f.id!=='divider'&&<strong>{count??'—'}</strong>}
          <small>{state}{!shown?' · Hidden':''}</small>
        </button>;
      })}
    </div>
    {savingMessage&&<p className={styles.saving} role="status">{savingMessage}</p>}
  </>;
  function openMenu() {
    setConfigOpen(false);
    drawer.current?.showModal();
    setDrawerOpen(true);
  }

  function closeMenu() {
    drawer.current?.close();
    setDrawerOpen(false);
    menuButton.current?.focus({ preventScroll: true });
  }

  function openDetectionSettings() {
    // Expand before native fragment navigation, so the heading stays in view.
    const target = document.getElementById('detection-settings');
    if (target instanceof HTMLDetailsElement) target.open = true;
    closeMenu();
  }

  useEffect(() => {
    const expandLinkedSettings = () => {
      if (window.location.hash !== '#detection-settings') return;
      const target = document.getElementById('detection-settings');
      if (target instanceof HTMLDetailsElement && !target.open) {
        target.open = true;
        target.scrollIntoView({ block: 'start' });
      }
    };
    expandLinkedSettings();
    window.addEventListener('hashchange', expandLinkedSettings);
    return () => window.removeEventListener('hashchange', expandLinkedSettings);
  }, []);

  useEffect(() => {
    if (!configOpen) return;
    const outside = (event: Event) => {
      if (!config.current?.contains(event.target as Node)) setConfigOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setConfigOpen(false);
      config.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [configOpen]);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Keep the rate tied to one continuous, monitored GPS session.
  const coverage = !!freshGps && !!busId.trim() && !monitor?.replay && roadReading.count!==undefined;
  useEffect(()=>{setGpsTrail([])},[busId,route,coverage]);
  useEffect(()=>{
    if(!coverage || !gps)return;
    setGpsTrail(old=>{
      const last=old.at(-1);
      if(last && gps.at-last.at<10000)return old;
      return [...old,gps].slice(-360);
    });
  },[coverage,gps,busId,route]);
  const hourEvents=events.filter(e=>Date.now()-Date.parse(e.time)<=60*60*1000),potholeCount=hourEvents.filter(e=>label(e)==='pothole').length,crackCount=hourEvents.filter(e=>label(e)==='road crack').length;
  const potholePriorityCounts={low:hourEvents.filter(e=>label(e)==='pothole'&&e.severity==='low').length,medium:hourEvents.filter(e=>label(e)==='pothole'&&e.severity==='medium').length,high:hourEvents.filter(e=>label(e)==='pothole'&&(e.severity==='high'||e.severity==='critical')).length};
  const freshRoadBoxes=monitor?.road.latestAgeMs!==null&&monitor?.road.latestAgeMs!==undefined&&monitor.road.latestAgeMs<=750?monitor.road.latestBoxes:[];
  const livePotholePriorityCounts={low:0,medium:0,high:0};for(const box of freshRoadBoxes.filter(b=>b.label==='pothole')){const priority=detectors[1].severity(box);livePotholePriorityCounts[priority==='critical'?'high':priority]++}
  const maxPotholePriority=Math.max(1,...Object.values(livePotholePriorityCounts));
  roadRef.current=monitor?.road.latestAgeMs!==null&&monitor?.road.latestAgeMs!==undefined&&monitor.road.latestAgeMs<=750?{pothole:monitor.road.latest.pothole||0,crack:monitor.road.latest['road crack']||0}:null;
  const trendStart=Date.now()-60*60*1000,trendBins=Array.from({length:6},(_,i)=>({pothole:hourEvents.filter(e=>label(e)==='pothole'&&Date.parse(e.time)>=trendStart+i*10*60*1000&&Date.parse(e.time)<trendStart+(i+1)*10*60*1000).length,crack:hourEvents.filter(e=>label(e)==='road crack'&&Date.parse(e.time)>=trendStart+i*10*60*1000&&Date.parse(e.time)<trendStart+(i+1)*10*60*1000).length}));
  const trendMax=Math.max(1,...trendBins.flatMap(b=>[b.pothole,b.crack])),trendPath=(key:'pothole'|'crack')=>trendBins.map((b,i)=>`${i?'L':'M'} ${i*48} ${46-b[key]/trendMax*40}`).join(' ');
  const roadMax=Math.max(1,...roadHistory.flatMap(v=>v?[v.pothole,v.crack]:[])),roadPath=(key:'pothole'|'crack')=>roadHistory.map((v,i)=>v===null?'':`${i&&roadHistory[i-1]!==null?'L':'M'} ${i*4} ${46-(v[key]/roadMax)*40}`).join(' ');
  const hourTrail=gpsTrail.filter(p=>Date.now()-p.at<=60*60*1000);let coveredKm=0;for(let i=1;i<hourTrail.length;i++)coveredKm+=distanceM(hourTrail[i-1],hourTrail[i])/1000;
  const sessionStart=hourTrail[0]?.at??Infinity,sessionPotholes=hourEvents.filter(e=>label(e)==='pothole'&&e.busId===busId.trim()&&e.route===route.trim()&&Date.parse(e.time)>=sessionStart).length;
  const potholeDensity=coveredKm>=0.1?(sessionPotholes/coveredKm).toFixed(1):'—';

  return <main className={styles.shell} id="overview">
    <header className={styles.header}>
      <div className={styles.identity}>
        <button ref={menuButton} className={styles.iconBtn} onClick={openMenu}
          aria-label="Open feature menu" aria-haspopup="dialog" aria-controls="feature-menu" aria-expanded={drawerOpen}>
          <Menu size={22} />
        </button>
        <a href="/onboard/" className={styles.brand}>
          <span className={styles.logo}><img src="/netra-icon.svg" alt="" width="40" height="40" /></span>
          <span><b>NETRA</b><small>ONBOARD UNIT</small></span>
        </a>
        <span id="sos-trigger"/>
      </div>
      <span className={styles.clock}>
        {now ? now.toLocaleTimeString('en-IN', { hour12: false }) : '--:--:--'}
        <small>{now ? now.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—'}</small>
      </span>
      <div className={styles.fields}>
        <label>BUS ID<input value={busId} onChange={e => setBusId(e.target.value.toUpperCase())} placeholder="Enter bus ID" maxLength={40} /></label>
        <label>ROUTE<input value={route} onChange={e => setRoute(e.target.value)} placeholder="Enter route" maxLength={100} /></label>
      </div>
      <span className={styles.net}>
        {networkOnline ? <Cloud size={16}/> : <WifiOff size={16}/>}
        {networkOnline ? 'Network online' : 'Network offline'}
      </span>
      <button className={styles.gpsButton} onClick={() => setGpsOn(v => !v)} aria-pressed={gpsOn}>
        <MapPin size={17}/>{gpsOn ? gpsMessage : 'Enable GPS'}
      </button>
      <div className={styles.configWrap} ref={config}>
        <button className={styles.iconBtn} onClick={() => setConfigOpen(v => !v)} aria-expanded={configOpen} aria-label="Configuration">
          <Settings2 size={20} />
        </button>
        {configOpen && <div className={styles.config}>
          <b>Configuration</b>
          <span>Camera access is requested when you select Camera.</span>
          <span>Maps use device GPS and OpenStreetMap.</span>
          <span>Custom models are unavailable.</span>
          <a href="/">Open analysis workspace</a>
        </div>}
      </div>
      <a className={styles.command} href="/?tab=command-center"><ShieldCheck size={17} /> Command Center</a>
    </header>

    <div className={styles.grid}>
      <section className={`${styles.card} ${styles.videoCard}`} id="camera">
        <div className={styles.cardHead}><div><span className={styles.eyebrow}>ROAD CAMERA</span><h2>Onboard view</h2></div><span className={styles.stream}><i /> {analysis?'ANALYSIS ACTIVE':'ANALYSIS OFF'}</span></div>
        <LivePreview tracked onboard cameraRole={cameraRole} emergency={events.find(openSOS)?'SOS · '+events.find(openSOS)?.delivery:undefined} driverEmergency={driverAlarm} driverNotice={driverNotice} onCamera={role=>{setCameraRole(role);if(role==='Driver')document.getElementById('driver-watch')?.scrollIntoView({behavior:'smooth',block:'center'})}} strip={strip} hidden={hidden} onObserved={onObserved}
          onMonitor={value=>{
            if(!value) confirmations.current.reset();
            setMonitor(value);
            setVisible(value?.mainFresh && !value.driver ? value.boxes : []);
          }} onStats={setStats}
          onAnalysisChange={active => {
            setAnalysis(active);
            if (!active) { setStats(null); setVisible([]); }
          }}/>
        <div className={styles.privacy}><ShieldCheck size={15} /> Events are stored locally with GPS. Snapshots stay disabled until face and number plate blurring is verified.</div>
        <div className={styles.telemetry}><span>GPS {gps?`${gps.latitude.toFixed(5)}, ${gps.longitude.toFixed(5)} ±${Math.round(gps.accuracy)}m`:'Unavailable'}</span><span>Detector {stats?.samples?`${stats.avgDetectFps.toFixed(1)} FPS · ${stats.mean.latency.toFixed(1)} ms`:'Unavailable'}</span><span>Event cache {events.length}</span></div>
      </section>

      <aside className={styles.left}>
        <section className={styles.card} id="traffic-density">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>TRAFFIC DENSITY</span><h2>Road activity</h2></div><Gauge size={18} /></div>
          <div className={styles.traffic}><strong>{trafficReady?trafficTotal:'—'}</strong><span>{trafficReady?trafficLevel:'Waiting for camera detections'}</span></div>
          <p className={styles.vehicleList}>{trafficClasses.map(k=><span key={k}>{k} {trafficReady?(traffic[k]||0):'—'}</span>)}</p>
          <div className={styles.trafficChart} role="img" aria-label="Traffic detections per second, trailing 60 seconds"><svg viewBox="0 0 240 54" preserveAspectRatio="none"><path d="M0 6H240 M0 26H240 M0 50H240" fill="none" stroke="#263547" strokeWidth="1" vectorEffect="non-scaling-stroke"/><path d={trafficHistory.map((v,i)=>v===null?'':`${trafficHistory[i-1]!=null?'L':'M'} ${i*4} ${50-Math.min(46,v*2)}`).join(' ')} fill="none" stroke="#42c9e8" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg><span>{trafficReady?'Live visible-vehicle detections · last 60 seconds':'Graph starts when camera detections arrive'}</span></div>
          <div className={styles.scale}><span>Low &lt;5</span><span>Medium 5–14</span><span>High 15–24</span><span>Congested 25+</span></div>
        </section>
        <section className={`${styles.card} ${styles.potholeDensity}`} id="pothole-density" aria-label="Road defect density">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>LAST 60 MINUTES</span><h2>Pothole density</h2></div><ChartNoAxesCombined size={18}/></div>
          <div className={styles.densityStats}><div><strong>{potholeCount}</strong><small>Pothole sightings</small></div><div><strong>{crackCount}</strong><small>Crack sightings</small></div><div><strong>{potholeDensity}</strong><small>Potholes / km</small></div></div>
          <div className={styles.defectChart} role="img" aria-label={`GPS-tagged road defects over the last 60 minutes: potholes ${potholeCount}, cracks ${crackCount}`}><svg viewBox="0 0 240 52" preserveAspectRatio="none"><path d="M0 6H240 M0 26H240 M0 46H240" fill="none" stroke="#263547" strokeWidth="1" vectorEffect="non-scaling-stroke"/><path d={trendPath('pothole')} fill="none" stroke="#ff9977" strokeWidth="2" vectorEffect="non-scaling-stroke"/><path d={trendPath('crack')} fill="none" stroke="#f6b85a" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg><div><span><i data-series="pothole"/>Potholes</span><span><i data-series="crack"/>Cracks</span><small>10 min intervals · GPS-tagged events</small></div></div>
          <div className={styles.priorityChart} role="img" aria-label={`Current pothole screening priority: ${livePotholePriorityCounts.high} high, ${livePotholePriorityCounts.medium} medium, ${livePotholePriorityCounts.low} low`}><strong>Live-frame screening priority</strong>{(['high','medium','low'] as const).map(level=><div className={styles.priorityRow} data-priority={level} key={level}><span>{level[0].toUpperCase()+level.slice(1)}</span><div><i style={{width:`${livePotholePriorityCounts[level]/maxPotholePriority*100}%`}}/></div><b>{livePotholePriorityCounts[level]}</b></div>)}<small>{damageReading.state==='Unavailable'?'Model unavailable — no live priority can be calculated.':damageReading.state==='Off'?'Pothole analysis is off.':`Saved in last 60 min · High ${potholePriorityCounts.high} · Medium ${potholePriorityCounts.medium} · Low ${potholePriorityCounts.low}`}</small></div>
        </section>
        <section className={styles.card}>
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>ROAD DEFECTS</span><h2>Hazard detector</h2></div><AlertTriangle size={18} /></div>
          <div className={styles.detector}><span>Potholes &amp; cracks</span><Status value={damageReading.state==='Off'?'Idle':damageReading.state==='Unavailable'?'Unavailable':'Ready'} /></div>
          <div className={styles.roadChart} role="img" aria-label="Live road model detections per second, potholes and cracks"><svg viewBox="0 0 240 52" preserveAspectRatio="none"><path d="M0 6H240 M0 26H240 M0 46H240" fill="none" stroke="#263547" strokeWidth="1" vectorEffect="non-scaling-stroke"/><path d={roadPath('pothole')} fill="none" stroke="#ff9977" strokeWidth="2" vectorEffect="non-scaling-stroke"/><path d={roadPath('crack')} fill="none" stroke="#f6b85a" strokeWidth="2" vectorEffect="non-scaling-stroke"/></svg><div><span><i data-series="pothole"/>Potholes</span><span><i data-series="crack"/>Cracks</span></div><small>{damageReading.state==='Unavailable'?'Waiting for road model results.':damageReading.state==='Off'?'Start pothole or crack analysis to populate this graph.':'Live candidate detections · last 60 seconds'}</small></div>
          <p className={styles.note}>Experimental road damage screening. {damageReading.reason} A zero count does not mean the road is clear.</p>
        </section>
        <section className={styles.card} id="surroundings">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>LAST SIGHTINGS</span><h2>Road surroundings</h2></div><ScanLine size={18}/></div>
          {detectors.slice(4).map(f=>{
            const last=events.find(e=>e.type===f.id);
            const {state,reason}=reading(f,monitor);
            return <details key={f.id} className={styles.sighting}>
              <summary><f.icon size={16}/><span>{f.name}</span><small>{state}</small><ChevronDown size={14}/></summary>
              <p>{reason} {f.id==='cattle'?'Cow class only. Buffalo detection is unavailable.':''}</p>
              <p>{last?new Date(last.time).toLocaleString()+' · '+(last.lat!=null&&last.lng!=null?last.lat.toFixed(5)+', '+last.lng.toFixed(5):'Location unavailable'):'No saved sighting'}</p>
            </details>
          })}
        </section>
        <section className={`${styles.card} ${styles.deviceHealth}`} id="device-health">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>DEVICE · 02</span><h2>Device health</h2></div><Activity size={18}/></div>
          <p className={styles.deviceSummary}>Browser-visible runtime and storage readings. Values refresh every 10 seconds.</p>
          <div className={styles.featureHealthHead}>Device telemetry <small>{deviceMetrics.sampledAt?`Updated ${new Date(deviceMetrics.sampledAt).toLocaleTimeString()}`:'Sampling…'}</small></div>
          <div className={styles.telemetryGrid}>
            <div><span>Browser memory</span><strong>{deviceMetrics.heapUsed===null?'Unavailable':`${(deviceMetrics.heapUsed/1024/1024).toFixed(0)} MB`}</strong><small>{deviceMetrics.heapLimit===null?'Heap usage not exposed':`of ${(deviceMetrics.heapLimit/1024/1024).toFixed(0)} MB JS heap limit`}</small></div>
            <div><span>Approx. device RAM</span><strong>{deviceMetrics.deviceMemory===null?'Unavailable':`~${deviceMetrics.deviceMemory} GB`}</strong><small>Browser-reported estimate</small></div>
            <div><span>Site storage</span><strong>{deviceMetrics.storageUsed===null?'Unavailable':`${(deviceMetrics.storageUsed/1024/1024).toFixed(1)} MB`}</strong><small>{deviceMetrics.storageQuota===null?'Usage estimate unavailable':`of ${(deviceMetrics.storageQuota/1024/1024).toFixed(0)} MB origin quota`}</small></div>
            <div><span>Offline cache entries</span><strong>{deviceMetrics.cacheCount===null?'Unavailable':deviceMetrics.cacheCount}</strong><small>Cache Storage buckets</small></div>
            <div><span>Main-thread stalls</span><strong>{deviceMetrics.longTasks===null?'Unavailable':deviceMetrics.longTasks}</strong><small>{deviceMetrics.longTasks===null?'Long-task API unavailable':'Tasks over 50 ms this session'}</small></div>
            <div><span>CPU utilization</span><strong>Unavailable</strong><small>Browser does not expose system CPU load</small></div>
            <div><span>CPU temperature</span><strong>Unavailable</strong><small>Not exposed by browser security APIs</small></div>
          </div>
          <details className={styles.debug}><summary>Cache and diagnostics <ChevronDown size={14} /></summary><p>IndexedDB events: {events.length} · AI latency: {stats?.samples?stats.mean.latency.toFixed(1)+' ms':'Unavailable'} · JS heap: {deviceMetrics.heapUsed===null?'Unavailable':`${(deviceMetrics.heapUsed/1024/1024).toFixed(0)} MB`}</p>
            <p>Offline page · {cacheState}</p>
            <p>Vehicles · {monitor?.mainError || (stats?stats.detectFps.toFixed(1)+' FPS':'Idle')}</p>
            {[monitor?.road,monitor?.extended].map((s,i)=><p key={i}>{i?'Extended screening':'Road damage'} · {s?s.status+' · '+s.fps.toFixed(1)+' FPS':'Idle'}</p>)}
          </details>
        </section>
      </aside>

      <aside className={styles.right}>
        <section className={`${styles.card} ${styles.mapCard}`} id="map">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>POSITION</span><h2>Fleet map</h2></div><MapPin size={18} /></div>
          {gps?<OnboardMap position={[gps.latitude,gps.longitude]} events={events}/>:<div className={styles.mapBlank}><MapPin size={23} /><b>{gpsOn?gpsMessage:'Waiting for GPS'}</b><span>Enable location to show the real bus position. No sample positions are shown.</span></div>}
          <div className={styles.mapMeta}><span>Speed {gps?.speed===null||!gps?'—':`${(gps.speed*3.6).toFixed(1)} km/h`}</span><span>Heading {gps?.heading===null||!gps?'—':`${Math.round(gps.heading)}°`}</span><span>Accuracy {gps?`${Math.round(gps.accuracy)}m`:'—'}</span></div>
        </section>
        <section className={styles.card} id="events">
          <div className={styles.cardHead}><div><span className={styles.eyebrow}>LAST FIVE MINUTES</span><h2>Event log</h2></div><span className={styles.count}>{log.length}</span></div>
          <select className={styles.filter} aria-label="Filter events by type" value={filter} onChange={e=>setFilter(e.target.value)}>
            <option value="all">All event types</option>
            {[...new Set([...features.map(f=>f.id),...events.map(e=>e.type)])].map(id=><option key={id} value={id}>{byType(id)?.name??id}</option>)}
          </select>
          <div className={styles.rows}>
          {log.length?log.map(e=>{
            const Icon=byType(e.type)?.icon??Activity;
            return <div className={styles.eventRow} key={e.id}>
              <b><Icon size={16}/> {label(e)}</b>
              <small>{new Date(e.time).toLocaleTimeString()} · {e.lat!=null&&e.lng!=null?e.lat.toFixed(4)+', '+e.lng.toFixed(4):'Location unavailable'} · {e.confidence===null?'Unscored':Math.round(e.confidence*100)+'%'}</small>
              {e.type==='sos'?<small>{e.delivery??'Delivery unknown'}</small>:
              <select aria-label={'Status for '+label(e)} value={e.status} onChange={x=>void updateStatus(e,x.target.value as EventRecord['status'])}>
                <option value="new">New</option><option value="reported">Reported</option><option value="resolved">{e.type==='garbage'?'Cleaned':'Resolved'}</option>
              </select>}
            </div>;
          }):<div className={styles.empty}><Activity size={17}/><span>{filter==='all'?'No detected events':'No matching events'}</span><small>{freshGps?'Confirmed road events appear here.':'Enable GPS to location tag and save events.'}</small></div>}
          </div>
        </section>
        <SOSControls onConnection={setSosConnection} busId={busId} route={route} gps={gps} onEvent={e=>setEvents(old=>[e,...old.filter(x=>x.id!==e.id)])}/>
        <a className={styles.creatorCredit} href="https://harshit-profileone.vercel.app/#work" target="_blank" rel="noreferrer" aria-label="Designed and built by Harshit Raj. Open creator portfolio in a new tab.">
          <span className={styles.creatorMonogram}>HR</span>
          <span className={styles.creatorText}><small>DESIGNED &amp; BUILT BY</small><strong>Harshit Raj</strong></span>
          <span className={styles.creatorLink}>Portfolio <ArrowUpRight size={15}/></span>
        </a>
      </aside>
      <DriverWatch requested={cameraRole==='Driver'} busId={busId} route={route} gps={gps} onEvent={e=>setEvents(old=>[e,...old.filter(x=>x.id!==e.id)])} onHealth={setDriverHealth} onSound={setDriverSound} onAlarm={setDriverAlarm} onNotice={setDriverNotice}/>
      <section className={`${styles.card} ${styles.healthCard}`} id="health">
        <div className={styles.cardHead}><div><span className={styles.eyebrow}>SYSTEM · 01</span><h2>Health</h2></div><CircleHelp size={18} /></div>
        <div className={styles.healthRow}><span><Radio size={14} /> Analysis</span><Status value={analysis?'Ready':'Idle'} /></div>
        <div className={styles.healthRow}><span><Camera size={14} /> Camera and detector</span><Status value={stats?'Ready':'Idle'} /></div>
        <div className={styles.healthRow}><span><MapPin size={14} /> GPS</span><Status value={gps?'Ready':gpsOn?'Unavailable':'Idle'} /></div>
        <div className={styles.healthRow}><span><Cloud size={14} /> Offline store</span><Status value={dbReady?'Ready':'Unavailable'} /></div>
        <div className={styles.healthRow}><span><ScanLine size={14}/> Road models</span><Status value={monitor?.mainError?'Error':!monitor||monitor.driver?'Idle':monitor.mainFresh && damageReading.count!==undefined?'Ready':'Unavailable'}/></div>
        <div className={styles.healthRow}><span><Eye size={14}/> Driver camera</span><Status value={driverHealth}/></div>
        <div className={styles.healthRow}><span><Volume2 size={14}/> Alert sound</span><Status value={driverSound?'Ready':'Idle'}/></div>
        <div className={styles.healthRow}><span><Siren size={14}/> SOS connection</span><Status value={sosConnection}/></div>
        <div className={styles.featureHealthHead}>Feature readiness</div>
        <div className={styles.featureHealth}>{features.map(f=>{const r=reading(f,monitor);const value:Health=f.id==='driver'?driverHealth:f.id==='sos'?sosConnection:r.state==='Detected'||r.state==='Watching'?'Ready':r.state==='Off'?'Idle':r.state==='Error'?'Error':'Unavailable';return <div key={f.id}><span>{f.name}</span><Status value={value}/></div>})}</div>
      </section>
    </div>

    <section className={`${styles.card} ${styles.garbage}`} id="garbage">
      <div className={styles.cardHead}><div><span className={styles.eyebrow}>MUNICIPAL REPORTING</span><h2>Garbage intelligence</h2></div><Status value={reading(detectors[3],monitor).count===undefined?'Unavailable':'Ready'} /></div>
      <div className={styles.garbageGrid}><div><b>{events.filter(e=>e.type==='garbage'&&e.status==='new').length}</b><span>New events</span></div><div><b>{events.filter(e=>e.type==='garbage'&&e.status==='reported').length}</b><span>Reported</span></div><div><b>{events.filter(e=>e.type==='garbage'&&e.status==='resolved').length}</b><span>Cleaned</span></div><div className={styles.garbageEmpty}><p>Garbage and litter screening is experimental. Trained custom classes and privacy-safe snapshots are unavailable.</p><div className={styles.dedupe}><label>Merge radius (m)<input type="number" min="1" max="100" value={mergeDistance} onChange={e=>setMergeDistance(Math.min(100,Math.max(1,Number(e.target.value)||1)))}/></label><label>Window (min)<input type="number" min="1" max="120" value={mergeMinutes} onChange={e=>setMergeMinutes(Math.min(120,Math.max(1,Number(e.target.value)||1)))}/></label></div><button className={styles.export} onClick={exportCsv}><Download size={14}/> Export events CSV</button></div></div>
    </section>
    <footer className={styles.footer}><span><img src="/netra-icon.svg" alt="" width="20" height="20"/> NETRA · ONBOARD UNIT</span><span><i /> NO DEMO DATA · REAL DEVICE DATA ONLY</span></footer>
    <dialog ref={drawer} id="feature-menu" className={styles.drawer} aria-labelledby="menu-title"
      onCancel={event => { event.preventDefault(); closeMenu(); }}
      onClick={event => { if (event.target === event.currentTarget) closeMenu(); }}>
      <nav aria-label="Onboard navigation">
        <div className={styles.drawerHead}>
          <div><span className={styles.eyebrow}>NETRA NAVIGATION</span><h2 id="menu-title">Feature menu</h2></div>
          <button className={styles.iconBtn} onClick={closeMenu} aria-label="Close feature menu"><X size={21}/></button>
        </div>
        <div className={styles.drawerGroup}>
          <span>ONBOARD</span>
          <a href="#overview" onClick={closeMenu}><Activity size={18}/> Overview</a>
          <a href="#camera" onClick={closeMenu}><Camera size={18}/> Camera and AI analysis</a>
          <a href="#detection-settings" onClick={openDetectionSettings}><SlidersHorizontal size={18}/> Detection settings</a>
        </div>
        <div className={styles.drawerGroup}>
          <span>ROAD INTELLIGENCE</span>
          <a href="#traffic-density" onClick={closeMenu}><Gauge size={18}/> Traffic density</a>
          <a href="#pothole-density" onClick={closeMenu}><AlertTriangle size={18}/> Potholes and cracks</a>
          <a href="#garbage" onClick={closeMenu}><ChartNoAxesCombined size={18}/> Garbage intelligence</a>
        </div>
        <div className={styles.drawerGroup}>
          <span>FLEET AND RECORDS</span>
          <a href="#map" onClick={closeMenu}><MapPin size={18}/> GPS and event map</a>
          <a href="#events" onClick={closeMenu}><Activity size={18}/> Event log</a>
          <a href="/bus/" onClick={closeMenu}><Bus size={18}/> Public bus tracker</a>
        </div>
        <p className={styles.drawerFoot}>Live values appear only when a camera, GPS or authorized feed provides them.</p>
      </nav>
    </dialog>
  </main>;
}
