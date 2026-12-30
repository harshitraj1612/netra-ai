export type DetectionBox={label:string;score:number;box:number[];trackId?:number|null;displayId?:string;held?:boolean};
export type TrackStore={tracks:unknown[];nextId:number;lastSeq:number;lastResultAt:number|null};
export function createTrackStore():TrackStore;
export function acceptTracks(store:TrackStore,boxes:DetectionBox[],now:number,seq:number,show?:number,keep?:number,holdMs?:number):DetectionBox[]|null;
export function visibleTracks(store:TrackStore,now:number,holdMs?:number):DetectionBox[];
export function resetTracks(store:TrackStore):void;
