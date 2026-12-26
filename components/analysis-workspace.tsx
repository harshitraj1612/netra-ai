'use client';
import {useEffect,useRef,useState} from 'react';
import dynamic from 'next/dynamic';
import {UploadCloud,Video,History,Settings2,Play,RefreshCw,Download,AlertTriangle,CheckCircle2,MapPin,X} from 'lucide-react';
const AnalysisMap=dynamic(()=>import('./analysis-map'),{ssr:false,loading:()=> <p>Loading GPS map…</p>});
const API=process.env.NEXT_PUBLIC_NETRA_API || '/api';
const LIMIT=500*1024*1024;
type Ev={type:string;confidence:number|null;severity:string;time:number;gps:{lat:number;lon:number}|null;depth_cm:number|null};
type Result={events:Ev[];models:Record<string,string>;sampled_frames:number;frames:number;duration:number;mean_vehicles_per_sample:number|null;peak_vehicles:number|null;counts:Record<string,number>;warnings:string[]};
type Job={id:string;filename:string;camera:string;status:string;stage:string;progress:number;error?:string;created:string;result?:Result};
type Item={key:string;file:File;url:string;camera:'Road'|'Driver';bus_id:string;route:string;start_time:string;gps?:File;progress:number;status:'ready'|'uploading'|'uploaded'|'error';error?:string;job?:Job};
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
 x.send(f);
 });
}
function formatTime(sec:number){return Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0')}
export default function AnalysisWorkspace(){
 const [tab,setTab]=useState<'New Analysis'|'History'|'Models'>('New Analysis');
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
    added.push({key:crypto.randomUUID(),file,url,camera:'Road',bus_id:'',route:'',start_time:'',progress:0,status:'ready'});
   });
   setError(errors.join(' · '));setQueue(q=>[...q,...added]);
 }
 function patch(key:string,p:Partial<Item>){setQueue(q=>q.map(i=>i.key===key?{...i,...p}:i))}
 async function doUpload(item:Item){if(uploadingRef.current.has(item.key)||item.job)return;uploadingRef.current.add(item.key);patch(item.key,{status:'uploading',progress:0,error:undefined});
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
 return <main className="analysis-shell"><aside className="analysis-nav"><div className="analysis-brand"><img className="analysis-brand-image" src="./netra-logo.webp" alt="NETRA logo" width={72} height={49}/><div>NETRA<span> AI</span><small>VIDEO INTELLIGENCE</small></div></div>
 <div className="analysis-navlabel">WORKSPACE</div>
 {([['New Analysis',UploadCloud],['History',History],['Models',Settings2]] as const).map(([name,Icon])=><button key={name} onClick={()=>setTab(name)} className={tab===name?'current':''}><Icon size={18}/>{name}</button>)}
 <div className="analysis-foot">Road safety · Review required<br/>No simulated data</div></aside>
 <section className="analysis-main"><header className="analysis-top"><span>OPERATIONS / {tab.toUpperCase()}</span><span className={online?'connected':'offline'}>{connection}</span><button className="a-btn subtle" onClick={()=>void refresh()}><RefreshCw size={14}/> Refresh</button></header>
 <div className="analysis-content"><div className="analysis-eyebrow">NETRA AI / EVIDENCE WORKSPACE</div><h1>{tab}</h1>
 {error&&<div className="a-error" role="alert"><AlertTriangle size={18}/>{error}<button onClick={()=>setError('')} aria-label="Dismiss error"><X size={18}/></button></div>}
 {tab==='New Analysis'&&<>
 <p className="a-muted">Upload actual road or driver footage. Add synchronized GPS only if available. Nothing is detected until you start analysis.</p>
 <div className={'a-drop '+(drag?'drag':'')} onDragOver={e=>{e.preventDefault();setDrag(true)}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);add(e.dataTransfer.files)}}>
 <UploadCloud size={42}/><h2>Drop your videos here</h2><p>Dashcam, CCTV or phone footage · MP4, MOV, AVI, MKV · Up to 500 MB each</p>
 <button className="a-btn primary" onClick={()=>input.current?.click()}>Browse videos</button><input ref={input} type="file" multiple accept=".mp4,.mov,.avi,.mkv" hidden onChange={e=>{if(e.target.files)add(e.target.files);e.target.value=''}}/>
 </div>
 {queue.map(item=><section className="a-card" key={item.key}><div className="a-cardhead"><h2><Video size={17}/> {item.file.name}</h2><span>{(item.file.size/1024/1024).toFixed(1)} MB</span>
 {item.status!=='uploading'&&!item.job&&<button className="a-btn subtle" onClick={()=>{URL.revokeObjectURL(item.url);setQueue(q=>q.filter(x=>x.key!==item.key))}}><X size={15}/> Remove</button>}</div>
 <div className="a-upload-grid"><div>{!previewErrors[item.key]?<video controls preload="metadata" src={item.url} onError={()=>setPreviewErrors(p=>({...p,[item.key]:true}))}/>:item.job?<video controls preload="metadata" src={endpoint('/jobs/'+item.job.id+'/preview')} onError={()=>setError('Server preview could not be decoded; see analysis status.')}/>:<div className="a-empty">This browser cannot preview the original codec. Upload for a browser-compatible preview.</div>}</div>
 <div className="a-fields"><label>Camera type<select value={item.camera} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{camera:e.target.value as Item['camera']})}><option>Road</option><option>Driver</option></select></label>
 <label>Bus ID (optional)<input value={item.bus_id} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{bus_id:e.target.value})}/></label>
 <label>Route (optional)<input value={item.route} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{route:e.target.value})}/></label>
 <label>Video start, local date & time<input type="datetime-local" value={item.start_time} disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{start_time:e.target.value})}/></label>
 <label>GPS (optional CSV or GPX)<input type="file" accept=".csv,.gpx" disabled={item.status==='uploading'||!!item.job} onChange={e=>patch(item.key,{gps:e.target.files?.[0]})}/></label><small>CSV columns: seconds, lat, lon. GPX requires actual video start time.</small>
 </div></div>
 {item.error&&<p className="a-error" role="alert">{item.error}</p>}
 <div className="a-progress-row"><progress max={100} value={item.job?.progress??item.progress}/><span>{item.job?item.job.stage:item.status==='uploading'?(item.progress===100?'Validating video…':'Uploading '+item.progress+'%'):item.status}</span></div>
 {!item.job?<button className="a-btn" disabled={!online||item.status==='uploading'} onClick={()=>void doUpload(item)}>{item.status==='error'?'Retry upload':'Upload video'}</button>:<div className="a-actions">{item.job.status==='uploaded'&&<button className="a-btn primary" disabled={!online||acting} onClick={()=>void start([item])}><Play size={17}/> Netra Analysis</button>}{(busy(item.job.status)||item.job.status==='uploaded')&&<button className="a-btn" disabled={item.job.status==='cancelling'} onClick={()=>void cancel(item.job!.id)}>Cancel</button>}<button className="a-btn subtle" onClick={()=>void openJob(item.job!.id)}>View status</button></div>}
 </section>)}
 <div className="a-actions"><button className="a-btn" disabled={!online||!queue.some(q=>q.status==='ready'||q.status==='error')} onClick={async()=>{for(const q of queueRef.current.filter(x=>x.status==='ready'||x.status==='error'))await doUpload(q)}}>Upload queued videos</button>
 <button className="a-btn primary big" disabled={!online||!ready.length||acting} onClick={()=>void start(ready)}><Play size={20}/> Netra Analysis {ready.length?('· '+ready.length+' ready'):''}</button></div>
 </>}
 {tab==='History'&&<><p className="a-muted">Saved uploads and analyses from this server. Select an entry to inspect progress or real results.</p><div className="a-history">{history.length?history.map(j=><button key={j.id} className={'a-history-item '+(selected?.id===j.id?'chosen':'')} onClick={()=>void openJob(j.id)}><Video size={20}/><div><b>{j.filename}</b><small>{j.camera} · {new Date(j.created).toLocaleString()}</small></div><span>{j.status} · {j.progress}%</span></button>):<div className="a-empty">No analyses saved yet.</div>}</div>
 {selected&&<section className="a-card"><div className="a-cardhead"><h2>{selected.filename}</h2><span>{selected.status}</span></div><div className="a-progress-row"><progress max={100} value={selected.progress}/><span>{selected.stage} · {selected.progress}%</span></div>
 {selected.error&&<p className="a-error">{selected.error}</p>}
 {selected.status==='uploaded'&&<button className="a-btn primary" disabled={acting} onClick={async()=>{setActing(true);try{setSelected(await request<Job>('/jobs/'+selected.id+'/start','POST'));void refresh()}catch(e){setError((e as Error).message)}finally{setActing(false)}}}>Netra Analysis</button>}
 {(busy(selected.status)||selected.status==='uploaded')&&<button className="a-btn" disabled={selected.status==='cancelling'} onClick={()=>void cancel(selected.id)}>Cancel</button>}
 {result&&<><div className="a-metrics">{[['Recorded events',result.events.length],['Frames analysed',result.sampled_frames],['Mean vehicles/frame',result.mean_vehicles_per_sample?.toFixed(1)??'Unavailable'],['Peak vehicles/frame',result.peak_vehicles??'Unavailable']].map(([label,value])=><div key={label}><small>{label}</small><strong>{value}</strong></div>)}</div>
 <video key={selected.id} ref={player} controls src={endpoint('/jobs/'+selected.id+'/video')} preload="metadata"/>
 <div className="a-timeline" aria-label="Event timeline">{result.events.map((e,i)=><button key={i} style={{left:Math.min(99,e.time/Math.max(.001,result.duration)*100)+'%'}} title={e.type+' at '+formatTime(e.time)} aria-label={e.type+' at '+formatTime(e.time)} onClick={()=>{if(player.current)player.current.currentTime=e.time}}/>)}</div>
 <div className="a-actions">{[['video?download=true','Annotated MP4'],['csv','CSV report'],['pdf','PDF report']].map(([path,label])=><a className="a-btn" key={path} href={endpoint('/jobs/'+selected.id+'/'+path)}><Download size={15}/>{label}</a>)}</div>
 <h2>Model coverage</h2>{Object.entries(result.models).map(([name,state])=><div className="a-model" key={name}><span>{name}</span><b className={state==='Loaded'?'connected':'offline'}>{state}</b></div>)}{Object.values(result.models).every(v=>v!=='Loaded')&&<p className="a-error">No detection models loaded. This video was processed but not evaluated for hazards.</p>}
 <h2>Event summary</h2><div className="a-actions">{Object.entries(result.counts).map(([k,v])=><span className="a-tag" key={k}>{k}: {v}</span>)}</div>
 <div className="a-eventlist">{result.events.length?result.events.map((e,i)=><button key={i} onClick={()=>{if(player.current){player.current.currentTime=e.time;player.current.scrollIntoView({block:'nearest'})}}}><img alt={'Detected '+e.type} loading="lazy" src={endpoint('/jobs/'+selected.id+'/snapshots/'+i)}/><div><b>{e.type}</b><span>{formatTime(e.time)} · {e.confidence===null?'Heuristic; confidence not calibrated':(e.confidence*100).toFixed(1)+'% model score'} · {e.severity}</span><small>{e.gps?e.gps.lat.toFixed(5)+', '+e.gps.lon.toFixed(5):'Location not available'}{e.type==='pothole'?' · Depth: unavailable (calibration required)':''}</small></div></button>):<p className="a-empty">No events recorded by the loaded models. This does not prove the footage is safe.</p>}</div>
 <h2><MapPin size={18}/> Event map</h2>{points.length?<AnalysisMap points={points}/>:<p className="a-empty">Location not available</p>}
 <h2>Limitations</h2>{result.warnings.map(w=><p className="a-muted" key={w}>{w}</p>)}
 </>}
 </section>}</>}
 {tab==='Models'&&<section className="a-card"><h2>Detector availability</h2><p className="a-muted">Only locally installed weights are used. Missing weights never produce detections.</p>{Object.entries(models).map(([name,state])=><div className="a-model" key={name}><span>{name}</span><b className={state.startsWith('Weights')?'connected':'offline'}>{state}</b></div>)}{!Object.keys(models).length&&<p className="a-empty">Backend unavailable. Model status cannot be checked.</p>}<a className="a-btn" href="https://github.com/harshitraj1612/netra-ai/blob/real-analysis/MODEL_SETUP.md" target="_blank" rel="noreferrer">Model setup and licence guide</a></section>}
 </div></section></main>
}
