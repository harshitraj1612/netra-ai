import test from 'node:test';
import assert from 'node:assert/strict';
import {createTrackStore,acceptTracks,visibleTracks,resetTracks} from '../lib/live-tracks.mjs';
function trace(moving){
 const s=createTrackStore();let prevRaw=true,prevStable=true,rawDrops=0,stableDrops=0,rawMissing=0,stableMissing=0,ids=new Set();
 for(let i=0;i<30;i++){const now=i*100,shift=moving?i*.009:0;const miss=[5,6,15,22,23].includes(i),low=[9,10,18,26].includes(i);const boxes=miss?[]:[{label:"car",score:low?.35:.83,box:[.1+shift,.2,.3+shift,.55],trackId:12}];acceptTracks(s,boxes,now,i+1);const raw=boxes.some(b=>b.score>=.4),v=visibleTracks(s,now),stable=v.length>0;if(!raw&&prevRaw)rawDrops++;if(!stable&&prevStable)stableDrops++;if(!raw)rawMissing++;if(!stable)stableMissing++;v.forEach(b=>ids.add(b.displayId));prevRaw=raw;prevStable=stable}
 return {moving,updates:30,rawDrops,stableDrops,rawMissing,stableMissing,ids:ids.size}
}
for(const moving of [false,true])test(moving?'moving object with intermittent scores':'stationary object with intermittent scores',()=>{
 const r=trace(moving);console.log('TRACK_DROPOUT',JSON.stringify(r));
 assert.equal(r.rawDrops,6);assert.equal(r.stableDrops,0);assert.equal(r.rawMissing,9);assert.equal(r.stableMissing,0);assert.equal(r.ids,1);
});
test('grace, low-score acquisition, stale ordering and reset',()=>{
 const s=createTrackStore(),box={label:'car',score:.8,box:[.1,.1,.3,.3],trackId:1};
 acceptTracks(s,[box],0,1);acceptTracks(s,[],100,2);
 assert.equal(visibleTracks(s,499).length,1);assert.equal(visibleTracks(s,500).length,0);
 assert.equal(acceptTracks(s,[box],501,1),null);
 acceptTracks(s,[{...box,score:.35}],600,3);assert.equal(visibleTracks(s,600).length,0);
 acceptTracks(s,[box],700,4);acceptTracks(s,[{...box,box:[.2,.2,.4,.4]}],800,5);
 const b=visibleTracks(s,850)[0].box;assert.ok(Math.abs(b[0]-.15)<1e-9);assert.ok(Math.abs(b[2]-.35)<1e-9);
 resetTracks(s);assert.equal(visibleTracks(s,900).length,0)
});
test('distinct objects maintain distinct IDs and low confidence only sustains existing tracks',()=>{
 const s=createTrackStore(),a={label:'car',score:.8,box:[.1,.1,.3,.3],trackId:1},b={label:'car',score:.9,box:[.6,.6,.8,.8],trackId:2};
 acceptTracks(s,[a,b],0,1);const initial=visibleTracks(s,0).map(x=>x.displayId);
 acceptTracks(s,[{...b,score:.35},{...a,score:.35},{...a,trackId:3,score:.35,box:[.4,.4,.5,.5]}],100,2);
 assert.deepEqual(visibleTracks(s,100).map(x=>x.displayId),initial);
});
