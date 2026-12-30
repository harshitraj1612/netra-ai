import { Car, CircleDashed, GitBranch, Trash2, Beef, Construction, Waves, Route, Eye, Siren, PawPrint } from 'lucide-react';
import type { DetectionBox } from './live-tracks.mjs';
import type { HazardStats } from './live-hazard-lane';

export type Severity = 'low'|'medium'|'high'|'critical';
export type Lane = 'main'|'road'|'extended';
export type Monitor = {
  boxes: DetectionBox[];
  enabled: string[];
  mainFresh: boolean;
  mainError:string;
  road: HazardStats;
  extended: HazardStats;
  sound: boolean;
  replay: boolean;
  driver: boolean;
};
const defaults = {
  camera:'Road', confidence:.5, minimumFrames:3, cooldownMs:2000, enabled:true,
  severity: (_box:DetectionBox):Severity => 'medium',
  reason:'', experimental:false, save:true
};
function detector(id:string,name:string,icon:typeof Car,color:string,lane:Lane,model:string|null,
                  classes:string[],options:Partial<typeof defaults>={}) {
  return {...defaults,id,name,icon,color,lane,model,classes,...options};
}
const coco='yolo11n.pt', damage='road-damage.onnx';
const potholePriority=(box:DetectionBox):Severity=>{
  const area=Math.max(0,box.box[2]-box.box[0])*Math.max(0,box.box[3]-box.box[1]);
  if(box.score>=.85&&area>=.025)return 'high';
  if(box.score>=.65&&area>=.008)return 'medium';
  return 'low';
};
export const detectors = [
  detector('vehicles','Vehicles',Car,'#42c9e8','main',coco,['car','motorcycle','bus','truck','bicycle'],{save:false}),
  detector('pothole','Potholes',CircleDashed,'#ff9977','road',damage,['pothole'],{experimental:true,severity:potholePriority}),
  detector('crack','Cracks',GitBranch,'#f6b85a','road',damage,['road crack'],{experimental:true}),
  detector('garbage','Garbage',Trash2,'#55d7ac','extended','grounding-dino',['garbage / litter','possible garbage'],{experimental:true,minimumFrames:2,cooldownMs:6000}),
  detector('cattle','Cattle',Beef,'#f6b85a','main',coco,['cattle']),
  detector('drain','Open drain',Construction,'#ffa87c','extended',null,['possible open drain','open drain','missing manhole cover','broken drain cover'],{reason:'Trained drain and cover detector missing.'}),
  detector('water','Water logging',Waves,'#71ceff','extended',null,['possible waterlogging','water logging'],{reason:'Road and water segmentation model missing.'}),
  detector('divider','Divider and lanes',Route,'#c2b3ff','extended',null,['road divider sighting','possible divider damage','road boundary sighting','possible boundary damage','lane line','road edge'],{reason:'Lane, edge and divider model missing.'}),
];
export const animal = detector('animal','Animals',PawPrint,'#f6b85a','main',coco,['dog','possible goat','possible other animal']);
export const driver = detector('driver','Driver watch',Eye,'#f6b85a','main',null,[],{camera:'Driver',reason:'Live driver monitoring is not connected.'});
export const sos = detector('sos','SOS',Siren,'#f16c73','main',null,[],{camera:'None',reason:'Emergency delivery is not connected.'});
export const features=[...detectors,animal,driver,sos];
export const featureFor=(label:string)=>features.find(f=>f.classes.includes(label));
export const byType=(type:string)=>features.find(f=>f.id===type);
export function reading(f:typeof detectors[number], m:Monitor|null) {
  if (!f.model) return {state:'Unavailable',reason:f.reason};
  if (!m || m.driver || !f.enabled || !f.classes.some(c=>m.enabled.includes(c))) return {state:'Off',reason:'No active road analysis for this class.'};
  const lane=f.lane==='main'?null:m[f.lane];
  const fresh=lane ? lane.status==='Screening active' && lane.latestAgeMs!==null && lane.latestAgeMs<=(f.lane==='road'?750:1200) : m.mainFresh;
  if(!lane&&m.mainError)return {state:'Unavailable',reason:m.mainError};
  if (!fresh) return {state:'Unavailable',reason:lane && lane.status!=='Screening active'?lane.status:'Waiting for a fresh result.'};
  const count=m.boxes.filter(b=>f.classes.includes(b.label)).length;
  return {state:count?'Detected':'Watching',count,reason:f.experimental?'Experimental screening':'COCO detection'};
}

// Only distinct accepted observations count. Held or interpolated boxes are for display.
export class Confirmations {
  private tracks = new Map<string,{at:number,hits:number,saved:boolean}>();
  reset(){ this.tracks.clear(); }
  observe(boxes:DetectionBox[], lane:Lane, now:number, threshold:number, canSave:boolean) {
    const result:DetectionBox[]=[];
    for(const [key,item] of this.tracks) if(now-item.at>10000) this.tracks.delete(key);
    const seen=new Set<string>();
    for(const b of boxes){
      const f=featureFor(b.label), id=b.displayId??b.trackId;
      if(!f?.model || !f.enabled || !f.save || b.held || id==null || !Number.isFinite(b.score))continue;
      const key=[lane,b.label,id].join(':');
      if(seen.has(key)) continue;
      seen.add(key);
      const previous=this.tracks.get(key);
      const item=previous && now-previous.at<=f.cooldownMs ? previous : {at:now,hits:0,saved:false};
      item.at=now;
      if(b.score >= (threshold ?? f.confidence)) item.hits++;
      this.tracks.set(key,item);
      if(item.hits>=f.minimumFrames && !item.saved && canSave){
        item.saved=true;
        result.push(b);
      }
    }
    return result;
  }
}
