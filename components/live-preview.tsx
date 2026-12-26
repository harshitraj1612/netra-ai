'use client';
import {useEffect,useRef,useState} from 'react';
import {Activity,Camera,Video,StopCircle,UploadCloud,Download} from 'lucide-react';
type Box={label:string;score:number;box:number[]};
type Track=Box&{from:number[];velocity:number[];stamp:number};
type Size=320|416|640;
type Sample={capture:number;encode:number;decode:number;preprocess:number;inference:number;postprocess:number;transport:number;draw:number;latency:number};
type Stats={fps:number;detectFps:number;avgFps:number;avgDetectFps:number;skipped:number;stale:number;frames:number;samples:number;mean:Sample;p95:number;device:string;size:Size};
const zero=():Sample=>({capture:0,encode:0,decode:0,preprocess:0,inference:0,postprocess:0,transport:0,draw:0,latency:0});
function iou(a:number[],b:number[]){const x=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]));const y=Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));return x*y/Math.max(.000001,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-x*y)}
function position(t:Track,now:number){const elapsed=Math.max(0,now-t.stamp);const mix=Math.min(1,elapsed/85);return t.box.map((v,i)=>Math.max(0,Math.min(1,t.from[i]+(v-t.from[i])*mix+t.velocity[i]*Math.min(120,Math.max(0,elapsed-85)))))}
function match(prev:Track[],boxes:Box[],now:number){const used=new Set<number>();return boxes.map(b=>{let index=-1,score=.15;prev.forEach((p,i)=>{const s=p.label===b.label&&!used.has(i)?iou(p.box,b.box):0;if(s>score){index=i;score=s}});if(index<0)return {...b,from:b.box,velocity:[0,0,0,0],stamp:now};used.add(index);const p=prev[index];return {...b,from:position(p,now),velocity:b.box.map((v,i)=>Math.max(-.0015,Math.min(.0015,(v-p.box[i])/Math.max(40,now-p.stamp)))),stamp:now}})}
const rounded=(v:number)=>Number.isFinite(v)?v.toFixed(1):'—';
export default function LivePreview(){
 const video=useRef<HTMLVideoElement>(null),overlay=useRef<HTMLCanvasElement>(null),file=useRef<HTMLInputElement>(null),stream=useRef<MediaStream|null>(null),url=useRef<string|null>(null),generation=useRef(0);
 const [source,setSource]=useState(''),[size,setSize]=useState<Size>(320),[running,setRunning]=useState(false),[message,setMessage]=useState('Select a camera or a local video.'),[stats,setStats]=useState<Stats|null>(null),[comparison,setComparison]=useState<Partial<Record<Size,Stats>>>({});
 function clearSource(){generation.current++;setRunning(false);stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;if(url.current)URL.revokeObjectURL(url.current);url.current=null;const v=video.current;if(v){v.pause();v.srcObject=null;v.removeAttribute('src');v.load()}setSource('');setStats(null);setComparison({})}
 async function camera(){clearSource();const token=generation.current;try{if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera access requires localhost or HTTPS.');const s=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30}},audio:false});if(token!==generation.current){s.getTracks().forEach(t=>t.stop());return}stream.current=s;const v=video.current!;v.srcObject=s;await v.play();setSource('Camera');setMessage('Camera ready. Start detection.')}catch(e){setMessage((e as Error).message)}}
 function load(f:File){clearSource();const v=video.current!;url.current=URL.createObjectURL(f);v.src=url.current;v.loop=true;setSource(f.name);void v.play().catch(()=>setMessage('Press play on the video.'));setMessage('Video ready. Start detection.')}
 useEffect(()=>()=>{generation.current++;stream.current?.getTracks().forEach(t=>t.stop());if(url.current)URL.revokeObjectURL(url.current)},[]);
 useEffect(()=>{
  if(!running||!source)return;
  const v=video.current!,c=overlay.current!,ctx=c.getContext('2d');if(!ctx){setRunning(false);return}
  let active=true,ready=false,inFlight=false,ws:WebSocket|undefined,worker:Worker|undefined,device='Starting',raf=0,vfc=0,id=0,frames=0,skipped=0,done=0,lastPresented:number|undefined,lastMedia=-1,lastFrame=0,lastDone=0,seekGeneration=0,stale=0;
  let tracks:Track[]=[],samples:Sample[]=[],sum=zero(),started=performance.now(),windowTime=started,windowFrames=0,windowDone=0;
  let pending:{id:number;start:number;capture:number;encodeStart:number;encode:number;sent:number;generation:number}|null=null;
  let drawSample:Sample|null=null;
  setStats(null);setMessage('Connecting to live detector…');
  const sampleCanvas=document.createElement('canvas');
  const fail=(text:string)=>{if(active){active=false;setMessage(text);setRunning(false)}};
  const send=(bytes:ArrayBuffer,seq:number)=>{if(!active||!pending||pending.id!==seq)return;pending.encode=performance.now()-pending.encodeStart;pending.sent=performance.now();if(ws?.readyState===WebSocket.OPEN&&ws.bufferedAmount===0)ws.send(bytes);else fail('Live connection stalled. Restart detection.')};
  try{if(typeof OffscreenCanvas!=='undefined'&&typeof createImageBitmap!=='undefined'){worker=new Worker('./live-frame-worker.js');worker.onmessage=e=>{if(e.data.error)fail(e.data.error);else send(e.data.bytes,e.data.id)};worker.onerror=()=>fail('Frame worker failed; restart with a supported browser.')}}catch{worker=undefined}
  function capture(){
   if(!ready||inFlight||v.paused||v.ended||v.readyState<2||!v.videoWidth)return;
   inFlight=true;const seq=++id,t=performance.now();pending={id:seq,start:t,capture:0,encodeStart:t,encode:0,sent:0,generation:seekGeneration};
   if(worker){void createImageBitmap(v).then(bitmap=>{if(!active||!pending||pending.id!==seq){bitmap.close();return}pending.capture=performance.now()-t;pending.encodeStart=performance.now();worker!.postMessage({bitmap,id:seq,size},[bitmap])}).catch(e=>fail(String(e)));return}
   const scale=Math.min(1,size/Math.max(v.videoWidth,v.videoHeight));sampleCanvas.width=Math.max(1,Math.round(v.videoWidth*scale));sampleCanvas.height=Math.max(1,Math.round(v.videoHeight*scale));
   const sc=sampleCanvas.getContext('2d',{alpha:false});if(!sc){fail('Capture canvas unavailable');return}sc.drawImage(v,0,0,sampleCanvas.width,sampleCanvas.height);pending.capture=performance.now()-t;pending.encodeStart=performance.now();
   sampleCanvas.toBlob(b=>{if(!b){fail('Frame encoding failed');return}void b.arrayBuffer().then(bytes=>send(bytes,seq)).catch(e=>fail(String(e)))},'image/jpeg',.75);
  }
  const onVideoFrame=(now:number,meta?:VideoFrameCallbackMetadata)=>{
   if(!active)return;
   const n=meta?.presentedFrames;const delta=n===undefined||lastPresented===undefined?1:Math.max(1,n-lastPresented);lastPresented=n;frames+=delta;lastFrame=now;
   if(!ready||inFlight||v.paused)skipped+=delta;else{skipped+=delta-1;capture()}
   if(typeof v.requestVideoFrameCallback==='function')vfc=v.requestVideoFrameCallback(onVideoFrame);
  };
  if(typeof v.requestVideoFrameCallback==='function')vfc=v.requestVideoFrameCallback(onVideoFrame);
  const resetTracking=()=>{seekGeneration++;tracks=[];lastDone=0;lastPresented=undefined};v.addEventListener('seeking',resetTracking);
  function paint(now:number){
   if(!active)return;const begin=performance.now();
   if(typeof v.requestVideoFrameCallback!=='function'&&v.readyState>=2&&!v.paused&&v.currentTime!==lastMedia){lastMedia=v.currentTime;onVideoFrame(now)}
   const w=v.clientWidth,h=v.clientHeight,dpr=Math.min(2,window.devicePixelRatio||1);
   if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr)}
   ctx!.setTransform(dpr,0,0,dpr,0,0);ctx!.clearRect(0,0,w,h);
   if(!v.paused&&now-lastDone<750&&now-lastFrame<750){
    ctx!.lineWidth=2;ctx!.font='600 12px system-ui';
    for(const track of tracks){const [x1,y1,x2,y2]=position(track,now);const x=x1*w,y=y1*h,bw=(x2-x1)*w,bh=(y2-y1)*h;if(bw<=0||bh<=0)continue;
     ctx!.strokeStyle='#66e1b9';ctx!.strokeRect(x,y,bw,bh);
     const label=track.label+' '+Math.round(track.score*100)+'%';const tw=ctx!.measureText(label).width+10;
     ctx!.fillStyle='#113f36';ctx!.fillRect(x,Math.max(0,y-20),tw,20);ctx!.fillStyle='#eafdf7';ctx!.fillText(label,x+5,Math.max(14,y-6));
    }
   }
   if(drawSample&&pending){drawSample.draw=performance.now()-begin;drawSample.latency=performance.now()-pending.start;const measured=drawSample;samples.push(measured);if(samples.length>300)samples.shift();for(const k of Object.keys(sum) as (keyof Sample)[])sum[k]+=measured[k];done++;drawSample=null;pending=null;inFlight=false}
   if(ready&&now-windowTime>=1000){const elapsed=(now-windowTime)/1000;const mean=zero();for(const k of Object.keys(mean) as (keyof Sample)[])mean[k]=done?sum[k]/done:0;const sorted=samples.map(x=>x.latency).sort((a,b)=>a-b);const sessionSeconds=Math.max(.001,(now-started)/1000);const s:Stats={fps:(frames-windowFrames)/elapsed,detectFps:(done-windowDone)/elapsed,avgFps:frames/sessionSeconds,avgDetectFps:done/sessionSeconds,skipped,stale,frames,samples:done,mean,p95:sorted[Math.max(0,Math.ceil(sorted.length*.95)-1)]||0,device,size};setStats(s);if(done)setComparison(old=>({...old,[size]:s}));windowTime=now;windowFrames=frames;windowDone=done}
   if(pending&&now-pending.start>30000)fail('Detection timed out. Stop other analyses and restart.');
   raf=requestAnimationFrame(paint);
  }
  raf=requestAnimationFrame(paint);
  const endpoint=new URL('/api/live',window.location.href);endpoint.protocol=endpoint.protocol==='https:'?'wss:':'ws:';endpoint.searchParams.set('size',String(size));
  ws=new WebSocket(endpoint);ws.onmessage=e=>{if(!active)return;try{const r=JSON.parse(e.data);if(r.type==='error'){fail(r.message);return}if(r.type==='ready'){device=r.device;ready=true;started=windowTime=performance.now();frames=windowFrames=done=windowDone=skipped=0;lastPresented=undefined;setMessage('Detector ready · '+device.toUpperCase()+' · '+size+' px');return}if(r.type!=='result'||!pending)return;const now=performance.now();if(now-pending.start<=500&&pending.generation===seekGeneration&&!v.seeking){tracks=match(tracks,r.boxes,now);lastDone=now}else{tracks=[];lastDone=0;stale++}drawSample={capture:pending.capture,encode:pending.encode,decode:r.decode_ms,preprocess:r.preprocess_ms,inference:r.inference_ms,postprocess:r.postprocess_ms,transport:Math.max(0,now-pending.sent-r.server_ms),draw:0,latency:0};}catch(e){fail(String(e))}};
  ws.onerror=()=>fail('WebSocket unavailable. Verify Docker and the live inference service.');ws.onclose=()=>{if(active)fail('Live detection disconnected. Start again.')};
  return()=>{active=false;cancelAnimationFrame(raf);if(vfc&&typeof v.cancelVideoFrameCallback==='function')v.cancelVideoFrameCallback(vfc);v.removeEventListener('seeking',resetTracking);worker?.terminate();ws?.close();ctx.clearRect(0,0,c.width,c.height)};
 },[running,source,size]);
 function report(){const data={source,measurements:comparison,notes:'640 px reference versus optimized 320/416 px, same live pipeline; not historical website measurements. Latency is frame capture to overlay decision (including suppressed stale results), not sensor-to-screen. Transport is roundtrip residual; p95 uses up to 300 latest samples.'};const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='netra-live-performance.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
 return <section className="a-card live-panel"><div className="a-cardhead"><h2><Activity size={20}/> Real-time object preview</h2><span>{message}</span></div>
 <p className="a-muted">Live YOLO11n vehicle, cattle, person and phone-object preview. Heavy road-hazard and driver-behavior analysis remains in New Analysis. Preview does not save recordings or establish phone use.</p>
 <div className="a-actions"><button className="a-btn" onClick={()=>void camera()}><Camera size={17}/> Camera</button><button className="a-btn" onClick={()=>file.current?.click()}><UploadCloud size={17}/> Play local video</button><input ref={file} type="file" accept="video/*" hidden onChange={e=>{const f=e.target.files?.[0];if(f)load(f);e.target.value=''}}/>
 <label className="live-size">Model size <select value={size} disabled={running} onChange={e=>setSize(Number(e.target.value) as Size)}><option value="320">320 px · fast</option><option value="416">416 px · balanced</option><option value="640">640 px · reference</option></select></label>
 <button className="a-btn primary" disabled={!source||running} onClick={()=>setRunning(true)}><Video size={16}/> Start detection</button><button className="a-btn" disabled={!running} onClick={()=>{setRunning(false);setMessage('Detection stopped; video continues playing.')}}><StopCircle size={16}/> Stop detection</button><button className="a-btn" disabled={!source} onClick={clearSource}>Close source</button></div>
 <div className="live-stage"><video ref={video} autoPlay muted playsInline controls loop/><canvas ref={overlay} aria-hidden="true"/></div>
 <div className="o-metrics">{[['Video FPS',stats?rounded(stats.fps):'—'],['Detection FPS',stats?rounded(stats.detectFps):'—'],['Mean latency',stats?.samples?rounded(stats.mean.latency)+' ms':'—'],['Frames skipped',stats?stats.skipped:'—']].map(([label,val])=><div className="o-metric" key={label}><small>{label}</small><strong>{val}</strong></div>)}</div>
 <h2>Measured pipeline timing</h2><div className="a-metrics live-timing">{(Object.keys(zero()) as (keyof Sample)[]).map(k=><div key={k}><small>{k==='transport'?'Transport / server overhead':k}</small><strong>{stats?.samples?rounded(stats.mean[k])+' ms':'—'}</strong></div>)}</div>
 <p className="a-muted">Device: {stats?.device||'—'} · Samples: {stats?.samples||0} · Recent p95 latency: {stats?.samples?rounded(stats.p95)+' ms':'—'} · Stale results suppressed: {stats?.stale||0}. Capture-to-overlay decision latency excludes camera sensor delay. Results older than 500 ms are measured but not drawn; slow inference cannot put delayed boxes on the current scene. Transport is a round-trip residual, not one-way network time. Skipped frames are intentionally not sent. Keep the source playing for comparable measurements; on browsers without video-frame callbacks FPS is an estimate. Box motion is short-lived interpolation/extrapolation, not independent object tracking.</p>
 <h2>Reference vs optimized measurements</h2><p className="a-muted">Run 640 px reference and 320 or 416 px on the same source, then compare. These are measured on the new live pipeline, not historical measurements of the old offline analyser.</p>
 <div className="o-table-wrap"><table className="o-table"><thead><tr><th>Size</th><th>Device</th><th>Video FPS (mean)</th><th>Detection FPS (mean)</th><th>Mean latency</th><th>p95</th><th>Samples</th></tr></thead><tbody>{([640,416,320] as Size[]).map(n=>{const s=comparison[n];return <tr key={n}><td>{n} px</td><td>{s?.device||'Not measured'}</td><td>{s?rounded(s.avgFps):'—'}</td><td>{s?rounded(s.avgDetectFps):'—'}</td><td>{s?rounded(s.mean.latency)+' ms':'—'}</td><td>{s?rounded(s.p95)+' ms':'—'}</td><td>{s?.samples||0}</td></tr>})}</tbody></table></div><button className="a-btn" disabled={!Object.keys(comparison).length} onClick={report}><Download size={15}/> Export performance JSON</button>
 </section>
}
