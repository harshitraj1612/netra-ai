export interface DriverSample {
  now:number;
  face:boolean;
  eyesClosed?:boolean|null;
  jawOpen?:number|null;
  pitch?:number|null;
  eyesEnabled?:boolean;
  headEnabled?:boolean;
}
export interface DriverSnapshot {
  state:string;
  lastFaceAt:number|null;
  alarm:string|null;
  alertCount:number;
  lastAlertAt:number|null;
  eyeRatio:number;
  baselinePitch:number|null;
  calibrationStart:number|null;
  recoverySince:number|null;
  calibrated:boolean;
}
export const DEFAULT_DRIVER_THRESHOLDS:Readonly<Record<string,number>>;
export class DriverSafetyAnalyzer {
  constructor(thresholds?:Readonly<Record<string,number>>);
  state:string;
  alarm:string|null;
  alertCount:number;
  lastAlertAt:number|null;
  eyeRatio:number;
  baselinePitch:number|null;
  calibrationStart:number|null;
  recoverySince:number|null;
  start(now:number):void;
  reset(keepAlerts?:boolean):void;
  observe(sample:DriverSample):DriverSnapshot;
  tick(now:number):DriverSnapshot;
  snapshot():DriverSnapshot;
}
