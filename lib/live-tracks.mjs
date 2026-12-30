function createTrackStore(){return {tracks:[],nextId:1,lastSeq:0,lastResultAt:null}}

function overlap(a,b){const x=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0])),y=Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));return x*y/Math.max(1e-8,(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-x*y)}

function geometry(t,now){const mix=Math.min(1,Math.max(0,(now-t.updatedAt)/100));return t.target.map((v,i)=>t.from[i]+(v-t.from[i])*mix)}

function expire(store,now,holdMs=400){store.tracks=store.tracks.filter(t=>t.missingSince===null||now-t.missingSince<holdMs)}

function visibleTracks(store,now,holdMs=400){expire(store,now,holdMs);return store.tracks.map(t=>({label:t.label,score:t.score,box:geometry(t,now),trackId:t.serverId,displayId:t.displayId,held:t.missingSince!==null}))}

function acceptTracks(store,boxes,now,seq,show=.5,keep=.3,holdMs=400){
 if(!Number.isFinite(seq)||seq<=store.lastSeq)return null;
 store.lastSeq=seq;store.lastResultAt=now;expire(store,now,holdMs);
 const candidates=(Array.isArray(boxes)?boxes:[]).filter(b=>typeof b.label==='string'&&Number.isFinite(b.score)&&b.score>=keep&&Array.isArray(b.box)&&b.box.length===4&&b.box.every(Number.isFinite)&&b.box[2]>b.box[0]&&b.box[3]>b.box[1]).slice(0,60).map(b=>({...b,box:b.box.map(x=>Math.max(0,Math.min(1,x)))}));
 const old=store.tracks.slice(),used=new Set(),matched=new Map(),pairs=[];
 for(let i=0;i<candidates.length;i++)for(let j=0;j<old.length;j++){
  const b=candidates[i],t=old[j];if(b.label!==t.label)continue;
  const same=(b.displayId!=null&&t.sourceId===b.displayId)||(b.trackId!=null&&t.serverId!=null&&b.trackId===t.serverId);
  const iou=Math.max(overlap(b.box,t.target),overlap(b.box,geometry(t,now)));
  const threshold=b.trackId!=null&&t.serverId!=null&&!same?.55:.15;
  if(same||iou>=threshold)pairs.push({i,j,rank:(same?2:0)+iou});
 }
 pairs.sort((a,b)=>b.rank-a.rank);
 for(const p of pairs){if(!matched.has(p.i)&&!used.has(p.j)){matched.set(p.i,p.j);used.add(p.j)}}
 const observed=[];
 for(let i=0;i<candidates.length;i++){
  const b=candidates[i],j=matched.get(i);let t;
  if(j!==undefined){
   t=old[j];t.from=geometry(t,now);t.target=b.box;t.updatedAt=now;t.score=.7*t.score+.3*b.score;t.missingSince=null;if(b.trackId!=null)t.serverId=b.trackId;if(b.displayId!=null)t.sourceId=b.displayId;
  }else if(b.score>=show){t={displayId:'L'+store.nextId++,serverId:b.trackId??null,sourceId:b.displayId??null,label:b.label,score:b.score,from:b.box,target:b.box,updatedAt:now,missingSince:null};store.tracks.push(t)}
  if(t)observed.push({...b,label:t.label,trackId:t.serverId,displayId:t.displayId,held:false});
 }
 for(let j=0;j<old.length;j++)if(!used.has(j)&&old[j].missingSince===null)old[j].missingSince=now;
 if(store.tracks.length>120)store.tracks=store.tracks.sort((a,b)=>(a.missingSince===null?0:1)-(b.missingSince===null?0:1)||b.updatedAt-a.updatedAt).slice(0,120);
 return observed;
}

function resetTracks(store){store.tracks=[];store.lastSeq=0;store.lastResultAt=null}
export {createTrackStore,visibleTracks,acceptTracks,resetTracks};
