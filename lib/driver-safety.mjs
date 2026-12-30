export const DEFAULT_DRIVER_THRESHOLDS=Object.freeze({eyesClosed:.8,eyeAlarmMs:1500,headDropDegrees:20,headAlarmMs:1500,faceLostMs:3000,recoveryMs:5000,drowsyRatio:.15,ratioWindowMs:60000,yawnOpen:.65,yawnHoldMs:800,yawnWindowMs:300000,yawnCount:3,calibrationMs:10000});
const average=values=>values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
export class DriverSafetyAnalyzer {
 constructor(thresholds=DEFAULT_DRIVER_THRESHOLDS){this.t=thresholds;this.reset()}
 reset(keepAlerts=false){const alertCount=keepAlerts?this.alertCount:0,lastAlertAt=keepAlerts?this.lastAlertAt:null;this.state='Off';this.lastFaceAt=null;this.calibrationStart=null;this.calibrated=false;this.calibrationPitch=[];this.baselinePitch=null;this.eyeClosedSince=null;this.headDropSince=null;this.recoverySince=null;this.samples=[];this.firstSampleAt=null;this.lastSampleAt=null;this.yawns=[];this.jawOpen=false;this.yawnStartedAt=null;this.alarm=null;this.alertCount=alertCount;this.lastAlertAt=lastAlertAt;this.eyeRatio=0}
 start(now){this.state='Calibrating';this.lastFaceAt=now;this.calibrationStart=now;this.calibrated=false;this.calibrationPitch=[];this.samples=[];this.firstSampleAt=null;this.lastSampleAt=null;this.yawns=[];this.jawOpen=false;this.alarm=null;this.eyeClosedSince=null;this.headDropSince=null;this.recoverySince=null}
 observe({now,face,eyesClosed=null,jawOpen=null,pitch=null,eyesEnabled=true,headEnabled=true}){
  if(!face){if(this.state==='Calibrating'){this.calibrationStart=null;this.calibrationPitch=[]}if(!this.alarm)this.state='Not monitoring';return this.snapshot()}
  this.lastFaceAt=now;
  if(!eyesEnabled&&!headEnabled){this.state='Not monitoring';return this.snapshot()}
  if(this.state==='Not monitoring')this.state=this.calibrated?'Awake':'Calibrating';
  if(this.state==='Calibrating'){
   if(eyesEnabled&&eyesClosed!==false){this.calibrationStart=now;this.calibrationPitch=[];return this.snapshot()}
   if(headEnabled&&Number.isFinite(pitch))this.calibrationPitch.push(pitch);
   if(this.calibrationStart===null)this.calibrationStart=now;
   if(now-this.calibrationStart>=this.t.calibrationMs){this.baselinePitch=headEnabled?average(this.calibrationPitch):null;this.calibrated=true;this.state='Awake'}
   return this.snapshot();
  }
  const headDropped=headEnabled&&this.baselinePitch!==null&&Number.isFinite(pitch)&&pitch-this.baselinePitch>=this.t.headDropDegrees;
  if(eyesEnabled&&eyesClosed!==null){this.firstSampleAt??=now;const duration=this.lastSampleAt===null?0:Math.min(1000,now-this.lastSampleAt);this.samples.push({now,closed:eyesClosed,duration});this.lastSampleAt=now;this.samples=this.samples.filter(s=>s.now>=now-this.t.ratioWindowMs);const span=this.t.ratioWindowMs;this.eyeRatio=span?this.samples.reduce((sum,s)=>sum+(s.closed?s.duration:0),0)/span:0;
   if(eyesClosed){this.eyeClosedSince??=now}else this.eyeClosedSince=null;
   if(jawOpen!==null){const open=jawOpen>=this.t.yawnOpen;if(open&&!this.jawOpen)this.yawnStartedAt=now;if(!open&&this.jawOpen&&this.yawnStartedAt!==null&&now-this.yawnStartedAt>=this.t.yawnHoldMs)this.yawns.push(now);this.jawOpen=open;if(!open)this.yawnStartedAt=null;this.yawns=this.yawns.filter(t=>t>=now-this.t.yawnWindowMs)}
  }
  if(headDropped)this.headDropSince??=now;else this.headDropSince=null;
  if(!this.alarm&&((this.eyeClosedSince!==null&&now-this.eyeClosedSince>=this.t.eyeAlarmMs)||(this.headDropSince!==null&&now-this.headDropSince>=this.t.headAlarmMs))){this.alarm=this.eyeClosedSince!==null&&now-this.eyeClosedSince>=this.t.eyeAlarmMs?'Eyes closed':'Head lowered';this.alertCount++;this.lastAlertAt=now}
  if(this.alarm){if(!eyesClosed&&!headDropped){this.recoverySince??=now;if(now-this.recoverySince>=this.t.recoveryMs){this.alarm=null;this.recoverySince=null;this.eyeClosedSince=null;this.headDropSince=null}}else this.recoverySince=null}
  const previous=this.state;
  if(this.alarm)this.state='Alarm';else if(eyesEnabled&&(this.eyeRatio>this.t.drowsyRatio||this.yawns.length>=this.t.yawnCount))this.state='Drowsy';else this.state='Awake';
  if(this.state==='Drowsy'&&previous!=='Drowsy'){this.alertCount++;this.lastAlertAt=now}
  return this.snapshot();
 }
 tick(now){if(this.lastFaceAt!==null&&now-this.lastFaceAt>=this.t.faceLostMs&&!this.alarm)this.state='Not monitoring';return this.snapshot()}
 snapshot(){return {state:this.state,lastFaceAt:this.lastFaceAt,alarm:this.alarm,alertCount:this.alertCount,lastAlertAt:this.lastAlertAt,eyeRatio:this.eyeRatio,baselinePitch:this.baselinePitch,calibrationStart:this.calibrationStart,recoverySince:this.recoverySince,calibrated:this.calibrated}}
}
