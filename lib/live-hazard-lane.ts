import {createTrackStore,acceptTracks,visibleTracks,resetTracks,type DetectionBox} from './live-tracks.mjs';
// The worker is exported alongside the root page, including under a base path.
export function createFrameWorker() {
 return new Worker(location.pathname.endsWith('/onboard/') ? '../live-frame-worker.js' : './live-frame-worker.js');
}
export type HazardLane='road'|'extended';
export type HazardStats={status:string;samples:number;fps:number;meanLatency:number;meanInference:number;stale:number;busy:number;latest:Record<string,number>;latestBoxes:DetectionBox[];latestAgeMs:number|null};
export const emptyHazard=(status='Off'):HazardStats=>({status,samples:0,fps:0,meanLatency:0,meanInference:0,stale:0,busy:0,latest:{},latestBoxes:[],latestAgeMs:null});
export function createHazardLane(lane:HazardLane,video:HTMLVideoElement,camera:'Road'|'Driver',confidence:number,keep:number,onResult:(boxes:DetectionBox[])=>void,enabledClasses?:string[],getCorrection?:()=>{filter:string;gamma:number;whiteBalance:number}){
 const store=createTrackStore(),canvas=document.createElement('canvas'),allowed=enabledClasses?new Set(enabledClasses):null;
 const interval=lane==='road'?250:2500,maxAge=lane==='road'?750:1200;
 let state=emptyHazard('Connecting'),active=true,ready=false,seq=0,epoch=0,lastCapture=-Infinity,lastAccepted=-Infinity,lastSample=-Infinity,started=performance.now(),sum=0,infer=0;
 let pending:{seq:number;epoch:number;at:number}|null=null,worker:Worker|undefined,ws:WebSocket|undefined;
 const prefix=lane==='road'?'R':'H';
 function names(boxes:DetectionBox[]){return boxes.map(b=>({...b,displayId:prefix+(b.displayId||'')}))}
 function stopError(message:string){ready=false;pending=null;state.status=message;resetTracks(store);ws?.close();worker?.terminate()}
 function send(bytes:ArrayBuffer,id:number){if(!active||!pending||pending.seq!==id)return;if(ws?.readyState===WebSocket.OPEN&&ws.bufferedAmount===0)ws.send(bytes);else stopError('Connection unavailable')}
 try{if(typeof OffscreenCanvas!=='undefined'&&typeof createImageBitmap!=='undefined'){worker=createFrameWorker();worker.onmessage=e=>{if(e.data.error)stopError(String(e.data.error));else send(e.data.bytes,e.data.id)};worker.onerror=()=>stopError('Frame worker unavailable')}}catch{worker=undefined}
 const endpoint=new URL('/api/live-hazards',location.href);endpoint.protocol=endpoint.protocol==='https:'?'wss:':'ws:';endpoint.searchParams.set('lane',lane);endpoint.searchParams.set('camera',camera);endpoint.searchParams.set('keep_confidence',String(keep));
 try{ws=new WebSocket(endpoint);
 ws.onmessage=e=>{if(!active)return;try{const r=JSON.parse(e.data);
 if(r.type==='error'){stopError(r.message||'Model unavailable');return}
 if(r.type==='ready'){ready=true;started=performance.now();state.status='Ready · CPU';return}
 if(!pending||r.seq!==pending.seq)return;
 const p=pending;pending=null;
 if(r.type==='busy'){state.busy++;return}if(r.type!=='result')return;
 const now=performance.now(),age=now-p.at;state.samples++;sum+=age;infer+=Number(r.inference_ms)||0;state.meanLatency=sum/state.samples;state.meanInference=infer/state.samples;
 if(p.epoch!==epoch||video.seeking){state.stale++;return}
 const boxes=((Array.isArray(r.boxes)?r.boxes:[]) as DetectionBox[]).filter(b=>!allowed||allowed.has(b.label));
 state.latest=boxes.filter(b=>b.score>=confidence).reduce<Record<string,number>>((a,b)=>(a[b.label]=(a[b.label]||0)+1,a),{});state.latestBoxes=boxes.filter(b=>b.score>=confidence).map(b=>({...b,box:[...b.box]}));lastSample=p.at;
 if(age>maxAge){state.stale++;state.status=`Delayed sample · ${Math.max(1,Math.round(age/1000))}s old; overlay omitted`;return}
 const observed=acceptTracks(store,boxes,now,p.seq,confidence,keep);
 if(observed!==null){lastAccepted=p.at;state.status='Screening active';onResult(names(observed))}
 }catch(e){stopError(String(e))}};
 ws.onerror=()=>stopError('Hazard connection unavailable');ws.onclose=()=>{if(active&&(ready||state.status==='Connecting'))stopError('Disconnected — restart detection')};
 }catch(e){stopError(String(e))}
 function tick(now:number){
 if(!active||!ready||video.paused||video.seeking||video.ended||video.readyState<2||!video.videoWidth)return;
 if(pending){if(now-pending.at>30000)stopError('Hazard inference timed out');return}
 if(now-lastCapture<interval)return;
 lastCapture=now;const id=++seq;pending={seq:id,epoch,at:now};
 if(worker){void createImageBitmap(video).then(bitmap=>{if(!active||!pending||pending.seq!==id){bitmap.close();return}const c=getCorrection?.()||{filter:'none',gamma:1,whiteBalance:0};worker!.postMessage({bitmap,id,size:640,...c},[bitmap])}).catch(e=>stopError(String(e)));return}
 const scale=Math.min(1,640/Math.max(video.videoWidth,video.videoHeight)),w=Math.max(1,Math.round(video.videoWidth*scale)),h=Math.max(1,Math.round(video.videoHeight*scale));if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
 const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});if(!ctx){stopError('Capture unavailable');return}const c=getCorrection?.()||{filter:'none',gamma:1,whiteBalance:0};ctx.filter=c.filter;ctx.drawImage(video,0,0,w,h);ctx.filter='none';if(Math.abs(c.gamma-1)>.01||Math.abs(c.whiteBalance)>.005){const image=ctx.getImageData(0,0,w,h),pixels=image.data,shift=c.whiteBalance*255,power=1/Math.max(.5,Math.min(2,c.gamma));for(let i=0;i<pixels.length;i+=4){pixels[i]=Math.max(0,Math.min(255,255*Math.pow(Math.max(0,Math.min(255,pixels[i]+shift))/255,power)));pixels[i+1]=Math.max(0,Math.min(255,255*Math.pow(pixels[i+1]/255,power)));pixels[i+2]=Math.max(0,Math.min(255,255*Math.pow(Math.max(0,Math.min(255,pixels[i+2]-shift))/255,power)))}ctx.putImageData(image,0,0)}
 canvas.toBlob(b=>{if(!b){stopError('Encoding unavailable');return}void b.arrayBuffer().then(bytes=>send(bytes,id)).catch(e=>stopError(String(e)))},'image/jpeg',.8);
 }
 return {tick,visible(now:number){if(now-lastAccepted>maxAge){resetTracks(store);return []}return names(visibleTracks(store,now))},stats(now:number):HazardStats{return {...state,latest:{...state.latest},latestBoxes:state.latestBoxes.map(b=>({...b,box:[...b.box]})),latestAgeMs:Number.isFinite(lastSample)?now-lastSample:null,fps:state.samples/Math.max(.001,(now-started)/1000)}},reset(){epoch++;resetTracks(store);lastAccepted=-Infinity;lastSample=-Infinity;state.latest={};state.latestBoxes=[]},close(){active=false;ready=false;ws?.close();worker?.terminate();resetTracks(store)}};
}
