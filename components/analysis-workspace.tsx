'use client';
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {UploadCloud,Video,History,Settings2,Play,RefreshCw,Download,AlertTriangle,CheckCircle2,MapPin,X,Bus,Clock3,FileCheck2,ScanLine,ChevronRight,Info,LayoutDashboard,ShieldAlert,Activity,Eye,Menu} from 'lucide-react';
import LivePreview from './live-preview';
import ReviewQueue from './review-queue';
import {OnboardUnit,CommandCenter} from './fleet-console';
import OperationsOverview,{type OperationsTab} from './operations-overview';
const AnalysisMap=dynamic(()=>import('./analysis-map'),{ssr:false,loading:()=> <p>Loading GPS map…</p>});
const API=process.env.NEXT_PUBLIC_NETRA_API || '/api';
const LIMIT=500*1024*1024;
type Ev={source?:string;type:string;confidence:number|null;severity:string;time:number;gps:{lat:number;lon:number}|null;depth_cm:number|null};
type Result={events:Ev[];models:Record<string,string>;sampled_frames:number;frames:number;duration:number;mean_vehicles_per_sample:number|null;peak_vehicles:number|null;counts:Record<string,number>;warnings:string[]};
type Metadata={bus_id?:string;route?:string;start_time?:string;gps_source?:string;manual_gps?:{lat:number;lon:number;seconds:number}|null};
type Job={metadata?:Metadata;id:string;filename:string;camera:string;status:string;stage:string;progress:number;error?:string;created:string;result?:Result};
type Item={key:string;file:File;url:string;camera:'Road'|'Driver';bus_id:string;route:string;start_time:string;gps?:File;lat:string;lon:string;gps_seconds:string;progress:number;status:'ready'|'uploading'|'uploaded'|'error';error?:string;job?:Job};
type WorkspaceTab='New Analysis'|'History'|'Models'|'Live Detection'|'Onboard Device'|'Command Center'|OperationsTab;
const WORKSPACE_TABS:WorkspaceTab[]=['New Analysis','History','Models','Live Detection','Onboard Device','Command Center','Overview','Events','GPS Map','Fleet','Driver Safety','Analytics'];
const busy=(s:string)=>['queued','running','cancelling'].includes(s);
function endpoint(path:string){return API+path}
async function request<T>(path:string,method='GET'):Promise<T>{
 const res=await fetch(endpoint(path),{method,cache:'no-store'});
 if(!res.ok){let error='HTTP '+res.status;try{const d=await res.json();error=typeof d.detail==='string'?d.detail:error}catch{}throw new Error(error)}
 return res.json();
}
function upload(item:Item,onProgress:(p:number)=>void):Promise<Job>{
 return new Promise((resolve,reject)=>{
 const x=new XMLHttpRequest();x.open('POST',endpoint('/jobs'));x.responseType='json';
 x.upload.onprogress=e=>{if(e.lengthComputable)onProgress(Math.round(e.loaded/e.total*100))};
 x.onerror=()=>reject(new Error('Upload failed: backend unavailable or network interrupted'));
 x.onload=()=>x.status===201?resolve(x.response):reject(new Error(typeof x.response?.detail==='string'?x.response.detail:'Upload failed (HTTP '+x.status+')'));
 const f=new FormData();f.append('video',item.file);f.append('camera',item.camera);f.append('bus_id',item.bus_id);f.append('route',item.route);
 if(item.start_time)f.append('start_time',new Date(item.start_time).toISOString());if(item.gps)f.append('gps',item.gps);
 if(item.lat.trim()||item.lon.trim()){f.append('latitude',item.lat.trim());f.append('longitude',item.lon.trim());f.append('gps_seconds',item.gps_seconds.trim());}
 x.send(f);
 });
}
function coordError(lat:string,lon:string,seconds:string){if(!lat.trim()&&!lon.trim())return '';if(!lat.trim()||!lon.trim())return 'Enter both latitude and longitude.';const a=Number(lat),b=Number(lon),t=Number(seconds);if(!Number.isFinite(a)||!Number.isFinite(b)||a < -90||a > 90||b < -180||b > 180)return 'Latitude must be −90 to 90 and longitude −180 to 180.';if(!seconds.trim()||!Number.isFinite(t)||t<0)return 'Enter the known video time in seconds (0 or greater).';return '';}
function formatTime(sec:number){return Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0')}
export default function AnalysisWorkspace(){
 const [tab,setTab]=useState<WorkspaceTab>('New Analysis');
 const [routeReady,setRouteReady]=useState(false);
 const [navOpen,setNavOpen]=useState(false);
 const [busDefault,setBusDefault]=useState('');const [routeDefault,setRouteDefault]=useState('');const [latDefault,setLatDefault]=useState('');const [lonDefault,setLonDefault]=useState('');const [secondsDefault,setSecondsDefault]=useState('0');const [clock,setClock]=useState<Date|null>(null);
 useEffect(()=>{setClock(new Date());const timer=setInterval(()=>setClock(new Date()),1000);return()=>clearInterval(timer)},[]);
 useEffect(()=>{
  const requested = new URLSearchParams(window.location.search).get('tab');
  // Accept the onboard menu's bookmarked slug and the workspace's original tab names.
  const destination = requested === 'command-center' ? 'Command Center' : requested;
  const match = WORKSPACE_TABS.find(name => name === destination);
  if (match) setTab(match);
  setRouteReady(true);
 },[]);
 useEffect(()=>{if(!routeReady)return;const url=new URL(window.location.href);if(tab==='New Analysis')url.searchParams.delete('tab');else url.searchParams.set('tab',tab);window.history.replaceState(null,'',url.pathname+url.search+url.hash)},[tab,routeReady]);
 const [queue,setQueue]=useState<Item[]>([]);const [history,setHistory]=useState<Job[]>([]);const [models,setModels]=useState<Record<string,string>>({});
 const [online,setOnline]=useState(false);const [connection,setConnection]=useState('Checking backend…');const [error,setError]=useState('');const [selected,setSelected]=useState<Job|null>(null);const [drag,setDrag]=useState(false);const [previewErrors,setPreviewErrors]=useState<Record<string,boolean>>({});const [acting,setActing]=useState(false);
 const input=useRef<HTMLInputElement>(null);const player=useRef<HTMLVideoElement>(null);const urls=useRef<string[]>([]);const queueRef=useRef<Item[]>([]);const uploadingRef=useRef(new Set<string>());
 useEffect(()=>{queueRef.current=queue},[queue]);
 useEffect(()=>()=>urls.current.forEach(u=>URL.revokeObjectURL(u)),[]);
 async function refresh(){
  try{const [h,j]=await Promise.all([request<{models:Record<string,string>}>('/health'),request<Job[]>('/jobs')]);setOnline(true);setConnection('Backend connected');setModels(h.models);setHistory(j);
    setQueue(old=>old.map(q=>q.job?{...q,job:j.find(k=>k.id===q.job?.id)||q.job}:q));
  }catch{setOnline(false);setConnection('Backend unavailable — start Docker Compose. GitHub Pages cannot run FastAPI.')}
 }
 useEffect(()=>{void refresh();const timer=setInterval(()=>void refresh(),3000);return()=>clearInterval(timer)},[]);
 const selectedId=selected?.id;const selectedStatus=selected?.status;
 useEffect(()=>{if(!selectedId||!selectedStatus||!busy(selectedStatus))return;const timer=setInterval(()=>{request<Job>('/jobs/'+selectedId).then(setSelected).catch(e=>setError(e.message))},1500);return()=>clearInterval(timer)},[selectedId,selectedStatus]);
 function add(files:FileList|File[]){
   const errors:string[]=[];const added:Item[]=[];
   Array.from(files).forEach(file=>{
    if(!/\.(mp4|mov|avi|mkv)$/i.test(file.name)||!file.size||file.size>LIMIT){errors.push(file.name+': choose a non-empty MP4, MOV, AVI or MKV ≤ 500 MB');return}
    const url=URL.createObjectURL(file);urls.current.push(url);
    added.push({key:crypto.randomUUID(),file,url,camera:'Road',bus_id:busDefault.trim().toUpperCase(),route:routeDefault.trim(),start_time:'',lat:latDefault,lon:lonDefault,gps_seconds:secondsDefault,progress:0,status:'ready'});
   });
   setError(errors.join(' · '));setQueue(q=>[...q,...added]);
 }
 function patch(key:string,p:Partial<Item>){setQueue(q=>q.map(i=>i.key===key?{...i,...p}:i))}
 async function doUpload(item:Item){if(uploadingRef.current.has(item.key)||item.job)return;const validation=item.gps&&(item.lat.trim()||item.lon.trim())?'Use a GPS file or a manual point, not both.':coordError(item.lat,item.lon,item.gps_seconds);if(validation){patch(item.key,{status:'error',error:validation});return}uploadingRef.current.add(item.key);patch(item.key,{status:'uploading',progress:0,error:undefined});
  try{const j=await upload(item,p=>patch(item.key,{progress:p}));patch(item.key,{status:'uploaded',job:j,progress:100});void refresh()}
  catch(e){patch(item.key,{status:'error',error:(e as Error).message})}finally{uploadingRef.current.delete(item.key)}
 }
 async function start(items:Item[]){setActing(true);setError('');
  try{for(const item of items){if(item.job?.status!=='uploaded')continue;const j=await request<Job>('/jobs/'+item.job.id+'/start','POST');patch(item.key,{job:j});setSelected(j)}void refresh();setTab('History')}
  catch(e){setError((e as Error).message)}finally{setActing(false)}
 }
 async function openJob(id:string){setError('');try{setSelected(await request<Job>('/jobs/'+id));setTab('History')}catch(e){setError((e as Error).message)}}
 async function cancel(id:string){try{const j=await request<Job>('/jobs/'+id+'/cancel','POST');setSelected(old=>old?.id===id?j:old);void refresh()}catch(e){setError((e as Error).message)}}
 const ready=queue.filter(q=>q.job?.status==='uploaded');const result=selected?.result;
 const points=result?.events.flatMap(e=>e.gps?[{...e.gps,type:e.type,time:e.time}]:[])||[];
 return <main className="analysis-shell"><aside className="analysis-nav"><div className="analysis-brand"><img className="analysis-brand-image" src="./netra-brand.svg" alt="NETRA — connected road safety" width={240} height={152}/><div className="brand-caption">ROAD SAFETY <span>INTELLIGENCE</span></div></div>
 <button className="mobile-nav-toggle" aria-expanded={navOpen} aria-controls="workspace-navigation" onClick={()=>setNavOpen(v=>!v)}><Menu size={19}/> Menu</button><div id="workspace-navigation" className={'workspace-navigation '+(navOpen?'open':'')}><div className="analysis-navlabel">WORKSPACE</div>
 {([['Overview',LayoutDashboard],['New Analysis',UploadCloud],['Live Detection',Video],['Onboard Device',Bus],['Events',ShieldAlert],['GPS Map',MapPin],['Fleet',Bus],['Driver Safety',Eye],['Analytics',Activity],['History',History],['Models',Settings2]] as const).map(([name,Icon])=><button key={name} onClick={()=>{setTab(name);setNavOpen(false)}} aria-current={tab===name?'page':undefined} className={tab===name?'current':''}><Icon size={18}/>{name}</button>)}
 <a className="analysis-nav-bus" href="/bus"><Bus size={18}/> Public bus tracker</a>
 </div><div className="analysis-foot">Road safety intelligence</div></aside>
 <section className="analysis-main"><header className="analysis-top"><h1 className="top-page-name">{tab}</h1><div className="fleet-view-switch"><a className="a-btn primary" href="/onboard/">Home · Onboard Unit</a><button className={'a-btn '+(tab==='Command Center'?'primary':'')} onClick={()=>setTab('Command Center')}>Command Center</button></div><div className="a-clock"><Clock3 size={17}/><div><strong>{clock?clock.toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour12:true,hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—'}</strong><small>{clock?clock.toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric'}):'—'} · IST</small></div></div><span className={'a-connection '+(online?'connected':'offline')}><i/>{connection}</span><button className="a-btn subtle" onClick={()=>void refresh()}><RefreshCw size={14}/> Refresh</button></header>
 <div className={'analysis-content '+(tab==='Live Detection'||tab==='Onboard Device'?'live-content':'')}>
 {error&&<div className="a-error" role="alert"><AlertTriangle size={18}/>{error}<button onClick={()=>setError('')} aria-label="Dismiss error"><X size={18}/></button></div>}
 {tab==='Live Detection'&&<LivePreview/>}
 {tab==='Onboard Device'&&<OnboardUnit/>}
 {tab==='Command Center'&&<CommandCenter/>}
 {tab!=='Onboard Device'&&tab!=='Command Center'&&tab!=='Live Detection'&&tab!=='New Analysis'&&tab!=='History'&&tab!=='Models'&&<OperationsOverview key={tab} tab={tab} api={API} onJob={id=>void openJob(id)} onNew={(bus,route)=>{if(bus||route){setBusDefault(bus||'');setRouteDefault(route||'')}setTab('New Analysis')}}/>}
 {tab==='New Analysis'&&<>
 <p className="a-muted a-intro">Turn road and driver footage into actionable evidence. Add your bus details, upload a video and start NETRA Analysis. Review the findings before reporting.</p>
 <div className="a-steps" aria-label="Analysis workflow">{[{n:1,title:'Identify the bus',desc:'Bus number, route and optional GPS',Icon:Bus},{n:2,title:'Upload footage',desc:'Preview and validate your video',Icon:UploadCloud},{n:3,title:'Analyse & review',desc:'Inspect evidence and export reports',Icon:ScanLine}].map(({n,title,desc,Icon})=><div className="a-step" key={n}><span className="a-step-icon"><Icon size={20}/></span><div><small>STEP 0{n}</small><b>{title}</b><p>{desc}</p></div></div>)}</div>
 <section className="a-card a-context"><div className="a-cardhead"><h2><Bus size={21}/> Vehicle & location details</h2><span className="a-softtag">Applied to new videos</span></div><p className="a-muted">Identify the bus for government reporting. You can edit these details separately for each video before uploading.</p>
 <div className="a-fields a-context-fields"><label>Bus registration number<input placeholder="e.g. BR 50 AB 1234" maxLength={200} value={busDefault} onChange={e=>setBusDefault(e.target.value.toUpperCase())}/><small>Enter the actual registration number.</small></label><label>Route (optional)<input placeholder="e.g. Supaul – Patna" maxLength={200} value={routeDefault} onChange={e=>setRouteDefault(e.target.value)}/></label></div>
 <div className="a-coordinate-heading"><MapPin size={18}/><b>GPS coordinates (optional)</b></div><div className="a-fields a-coordinate-fields"><label>Latitude<input inputMode="decimal" placeholder="−90 to 90" value={latDefault} onChange={e=>setLatDefault(e.target.value)}/></label><label>Longitude<input inputMode="decimal" placeholder="−180 to 180" value={lonDefault} onChange={e=>setLonDefault(e.target.value)}/></label><label>Video time (seconds)<input type="number" min="0" step="any" value={secondsDefault} onChange={e=>setSecondsDefault(e.target.value)}/></label></div>
 {coordError(latDefault,lonDefault,secondsDefault)&&<p className="a-inline-error">{coordError(latDefault,lonDefault,secondsDefault)}</p>}
 <div className="a-info"><Info size={16}/><span>Enter coordinates only for a known point in the actual footage. A single point is matched within five seconds of an event; for a moving bus, upload synchronized GPX/CSV instead. No location is guessed.</span></div>
 </section>
 <div className={'a-drop '+(drag?'drag':'')} onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);add(e.dataTransfer.files)}}>
 <span className="a-upload-icon"><UploadCloud size={32}/></span><h2>Drag & drop your videos</h2><p>Dashcam, CCTV or phone footage. Add multiple videos in one session.</p><div className="a-formats"><span>MP4</span><span>MOV</span><span>AVI</span><span>MKV</span><small>Up to 500 MB each</small></div>
 <button className="a-btn primary" onClick={()=>input.current?.click()}>Browse videos</button><input ref={input} type="file" multiple accept=".mp4,.mov,.avi,.mkv" hidden onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=''}}/>
 </div>
 {queue.map(item=><section className="a-card" key={item.key}><div className="a-cardhead"><h2><Video size={17}/> {item.file.name}</h2><span>{(item.file.size/1024/1024).toFixed(1)} MB</span>
 {item.status!=='uploading'&&!item.job&&<button className="a-btn subtle" onClick={()=>{URL.revokeObjectURL(item.url);setQueue(q=>q.filter(x=>x.key!==item.key))}}><X size={15}/> Remove</button>}</div>
 <div className="a-upload-grid"><div>{!previewErrors[item.key]?<video controls preload="metadata" src={item.url} onError={()=>setPreviewErrors(p=>({...p,[item.key]:true}))}/>:item.job?<video controls preload="metadata" src={endpoint('/jobs/'+item.job.id+'/preview')} onError={()=>setError('Server preview could not be decoded; see analysis status.')}/>:<div className="a-empty">This browser cannot preview the original codec. Upload for a browser-compatible preview.</div>}</div>
 <div className="a-fields"><label>Camera type<select value={item.camera} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{camera:e.target.value as Item['camera']})}><option>Road</option><option>Driver</option></select></label>
 <label>Bus registration number<input placeholder="Enter actual bus number" maxLength={200} value={item.bus_id} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{bus_id:e.target.value.toUpperCase()})}/></label>
 <label>Route (optional)<input value={item.route} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{route:e.target.value})}/></label>
 <label>Video start, local date & time<input type="datetime-local" value={item.start_time} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{start_time:e.target.value})}/></label>
 <label>GPS file (optional CSV or GPX)<input type="file" accept=".csv,.gpx" disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{gps:e.target.files?.[0],...(e.target.files?.[0]?{lat:'',lon:''}:{})})}/></label><small>CSV columns: seconds, lat, lon. GPX requires actual video start time.</small>
 <label>Latitude (manual)<input inputMode="decimal" placeholder="−90 to 90" value={item.lat} disabled={item.status==='uploading'||!!item.job||!!item.gps} onChange={e=>patch(item.key,{lat:e.target.value})}/></label>
 <label>Longitude (manual)<input inputMode="decimal" placeholder="−180 to 180" value={item.lon} disabled={item.status==='uploading'||!!item.job||!!item.gps} onChange={e=>patch(item.key,{lon:e.target.value})}/></label>
 <label>GPS video time (seconds)<input type="number" min="0" step="any" value={item.gps_seconds} disabled={item.status==='uploading'||!!item.job||!!item.gps} onChange={e=>patch(item.key,{gps_seconds:e.target.value})}/></label><small>Use either a timed GPS point or a GPS file. {coordError(item.lat,item.lon,item.gps_seconds)}</small>
 </div></div>
 {item.error&&<p className="a-error" role="alert">{item.error}</p>}
 <div className="a-progress-row"><progress max={100} value={item.job?.progress??item.progress}/><span>{item.job?item.job.stage:item.status==='uploading'?(item.progress===100?'Validating video…':'Uploading '+item.progress+'%'):item.status}</span></div>
 {!item.job?<button className="a-btn" disabled={!online||item.status==='uploading'} onClick={()=>void doUpload(item)}>{item.status==='error'?'Retry upload':'Upload video'}</button>:<div className="a-actions">{item.job.status==='uploaded'&&<button className="a-btn primary" disabled={!online||acting} onClick={()=>void start([item])}><Play size={17}/> Netra Analysis</button>}{(busy(item.job.status)||item.job.status==='uploaded')&&<button className="a-btn" disabled={item.job.status==='cancelling'} onClick={()=>void cancel(item.job!.id)}>Cancel</button>}<button className="a-btn subtle" onClick={()=>void openJob(item.job!.id)}>View status</button></div>}
 </section>)}
 <div className="a-actions a-workflow-actions"><div className="a-queue-status"><FileCheck2 size={19}/><div><b>{queue.length?queue.length+' video'+(queue.length===1?'':'s')+' in queue':'No videos selected'}</b><small>{ready.length?ready.length+' ready to analyse':'Upload a valid video to enable analysis.'}</small></div></div><button className="a-btn" disabled={!online||!queue.some(q=>q.status==='ready'||q.status==='error')} onClick={async()=>{for(const q of queueRef.current.filter(x=>x.status==='ready'||x.status==='error'))await doUpload(q)}}>Upload queued videos</button>
 <button className="a-btn primary big" disabled={!online||!ready.length||acting} onClick={()=>void start(ready)}><Play size={20}/> Netra Analysis {ready.length?('· '+ready.length+' ready'):''}</button></div>
 </>}
 {tab==='History'&&<><p className="a-muted">This server keeps the five newest analysis records. Older completed records move to a 24-hour undo window; active jobs are preserved.</p><div className="a-history">{history.length?history.map(j=><button key={j.id} className={'a-history-item '+(selected?.id===j.id?'chosen':'')} onClick={()=>void openJob(j.id)}><Video size={20}/><div><b>{j.filename}</b><small>{j.metadata?.bus_id?'Bus '+j.metadata.bus_id+' · ':''}{j.camera} · {new Date(j.created).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} IST</small></div><span>{j.status} · {j.progress}%</span></button>):<div className="a-empty">No analyses saved yet.</div>}</div>
 {selected&&<section className="a-card"><div className="a-cardhead"><h2>{selected.filename}</h2><span>{selected.status}</span></div><div className="a-job-meta"><div><small>Bus registration</small><b>{selected.metadata?.bus_id||'Not provided'}</b></div><div><small>Route</small><b>{selected.metadata?.route||'Not provided'}</b></div><div><small>GPS source</small><b>{selected.metadata?.gps_source||'Not recorded'}</b></div>{selected.metadata?.manual_gps&&<div><small>Supplied GPS point at {selected.metadata.manual_gps.seconds}s</small><b>Lat {selected.metadata.manual_gps.lat.toFixed(6)} · Lon {selected.metadata.manual_gps.lon.toFixed(6)}</b></div>}</div><div className="a-progress-row"><progress max={100} value={selected.progress}/><span>{selected.stage} · {selected.progress}%</span></div>
 {selected.error&&<p className="a-error">{selected.error}</p>}
 {selected.status==='uploaded'&&<button className="a-btn primary" disabled={acting} onClick={async()=>{setActing(true);try{setSelected(await request<Job>('/jobs/'+selected.id+'/start','POST'));void refresh()}catch(e){setError((e as Error).message)}finally{setActing(false)}}}>Netra Analysis</button>}
 {(busy(selected.status)||selected.status==='uploaded')&&<button className="a-btn" disabled={selected.status==='cancelling'} onClick={()=>void cancel(selected.id)}>Cancel</button>}
 {result&&<><div className="a-metrics">{[['Recorded events',result.events.length],['Frames analysed',result.sampled_frames],['Mean vehicles/frame',result.mean_vehicles_per_sample?.toFixed(1)??'Unavailable'],['Peak vehicles/frame',result.peak_vehicles??'Unavailable']].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
 <video key={selected.id} ref={player} controls src={endpoint('/jobs/'+selected.id+'/video')} preload="metadata"/>
 <div className="a-timeline" aria-label="Event timeline">{result.events.map((e,i)=><button key={i} style={{left:Math.min(99,e.time/Math.max(.001,result.duration)*100)+'%'}} title={e.type+' at '+formatTime(e.time)} aria-label={e.type+' at '+formatTime(e.time)} onClick={()=>{if(player.current)player.current.currentTime=e.time}}/>)}</div>
 <div className="a-actions">{[['video?download=true','Annotated MP4'],['csv','CSV report'],['pdf','PDF report']].map(([path,label])=><a className="a-btn" key={path} href={endpoint('/jobs/'+selected.id+'/'+path)}><Download size={15}/>{label}</a>)}</div>
 <h2>Model coverage at analysis time</h2><p className="a-muted">Saved results reflect the engines loaded for this video. New model installations require a new analysis.</p>{Object.entries(result.models).map(([name,state])=><div className="a-model" key={name}><span>{name}</span><b className={state==='Loaded'?'connected':'offline'}>{state}</b></div>)}{Object.values(result.models).every(v=>v!=='Loaded')&&<p className="a-error">No detection models loaded. This video was processed but not evaluated for hazards.</p>}
 <h2>Event summary</h2><div className="a-actions"><span className="a-tag">Cattle sightings: {result.models['COCO vehicles and cattle']==='Loaded'?(result.counts.cattle??0):'Not evaluated'}</span>{result.models['Grounding DINO hazard screening']==='Loaded'&&<span className="a-tag">Possible additional cattle: {result.counts['possible cattle']??0}</span>}{Object.entries(result.counts).map(([k,v])=><span className="a-tag" key={k}>{k}: {v}</span>)}</div>
 <div className="a-eventlist">{result.events.length?result.events.map((e,i)=><button key={i} onClick={()=>{if(player.current){player.current.currentTime=e.time;player.current.scrollIntoView({block:'nearest'})}}}><img alt={'Detected '+e.type} loading="lazy" src={endpoint('/jobs/'+selected.id+'/snapshots/'+i)}/><div><b>{e.type==='cattle'?'Cattle sighting':e.type}</b><span>{formatTime(e.time)} · {e.confidence===null?'Heuristic; confidence not calibrated':(e.confidence*100).toFixed(1)+'% model score'} · {e.severity}{e.source?' · '+e.source:''}</span><small>{e.gps?'Latitude '+e.gps.lat.toFixed(6)+' · Longitude '+e.gps.lon.toFixed(6):'Location not available'}{e.type==='pothole'?' · Depth: unavailable (calibration required)':''}</small></div></button>):<p className="a-empty">No events recorded by the loaded models. This does not prove the footage is safe.</p>}</div>
 <h2><MapPin size={18}/> Event map & GPS coordinates</h2>{points.length?<AnalysisMap points={points}/>:<p className="a-empty">Location not available</p>}
 <h2>Limitations</h2>{result.warnings.map(w=><p className="a-muted" key={w}>{w}</p>)}
 </>}
 </section>}</>}
 {tab==='Models'&&<section className="a-card"><h2>Detector availability</h2><p className="a-muted">Verified means the model actually loaded and processed test frames on this computer. The optional third-party road-damage model is experimental; review the source and licences. Missing weights never produce detections.</p>
 {Object.keys(models).length>0&&<><h2>Downloadable models · local inference</h2>{Object.entries(models).filter(([name])=>['COCO vehicles and cattle','Driver facial landmarks','Road damage (pothole & crack)'].includes(name)).map(([name,state])=><div className="a-model" key={name}><span>{name}</span><b className={state.startsWith('Verified')?'connected':'offline'}>{state}</b></div>)}
 {['COCO vehicles and cattle','Driver facial landmarks','Road damage (pothole & crack)'].some(name=>!models[name]?.startsWith('Verified'))&&<div className="a-info"><Info size={16}/><div><b>One or more downloadable models need setup</b><p>On the computer hosting NETRA, review the model licences, then run the repair command from the project directory. It downloads on the host and copies the weights into Docker. No videos or analysis history are deleted.</p><code className="a-command">bash scripts/setup-all.sh --accept-model-licenses</code></div></div>}
 <h2>Extended road & driver screening</h2><div className="a-model"><span>Grounding DINO hazard screening</span><b className={models['Grounding DINO hazard screening']?.startsWith('Verified')?'connected':'offline'}>{models['Grounding DINO hazard screening']||'Not installed'}</b></div>
 <p className="a-muted">Experimental candidates: roadside garbage and litter, waterlogging, open drainage, divider and boundary sightings/damage, cattle and driver phone use. Not confirmation of a violation or damage. Use human review.</p>
 <div className="a-model"><span>Cattle sighting (YOLO11)</span><b className={models['COCO vehicles and cattle']?.startsWith('Verified')?'connected':'offline'}>{models['COCO vehicles and cattle']||'Not installed'}</b></div>
 {!models['Grounding DINO hazard screening']?.startsWith('Verified')&&<div className="a-info"><Info size={16}/><div>Install the extended model on the host after reviewing its licence:<code className="a-command">bash scripts/setup-all.sh --accept-model-licenses</code></div></div>}
 <h2>Optional specialist checkpoints · training required</h2>{Object.entries(models).filter(([name])=>!['COCO vehicles and cattle','Driver facial landmarks','Road damage (pothole & crack)','Grounding DINO hazard screening'].includes(name)).map(([name,state])=><div className="a-model" key={name}><span>{name}</span><b className={state.startsWith('Verified')?'connected':'offline'}>{state==='Model not installed'?(name==='pothole'&&models['Road damage (pothole & crack)']?.startsWith('Verified')?'ONNX alternative verified · specialist optional':name!=='pothole'&&models['Grounding DINO hazard screening']?.startsWith('Verified')?'Experimental screening available · specialist optional':'Model not installed — trained weights required'):state}</b></div>)}</>}
 {!Object.keys(models).length&&<p className="a-empty">Backend unavailable. Model status cannot be checked.</p>}<div className="a-actions"><button className="a-btn" onClick={()=>void refresh()}><RefreshCw size={14}/> Refresh model status</button><a className="a-btn" href="https://github.com/harshitraj1612/netra-ai/blob/real-analysis/MODEL_SETUP.md" target="_blank" rel="noreferrer">Model setup and licence guide</a></div><ReviewQueue/></section>}
 </div></section></main>
}
