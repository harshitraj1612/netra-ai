import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

let landmarker:FaceLandmarker|null=null;
let eyesEnabled=false;
let headEnabled=false;

self.onmessage=async(event:MessageEvent)=>{
 const message=event.data;
 try{
  if(message.type==='init'){
   const files=await FilesetResolver.forVisionTasks('/mediapipe/wasm');
   landmarker=await FaceLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetPath:'/mediapipe/face_landmarker.task',delegate:'CPU'},
    runningMode:'VIDEO',numFaces:1,outputFaceBlendshapes:false,outputFacialTransformationMatrixes:false,
   });
   self.postMessage({type:'ready'});return;
  }
  if(message.type==='configure'&&landmarker){
   eyesEnabled=!!message.eyes;headEnabled=!!message.head;
   await landmarker.setOptions({outputFaceBlendshapes:eyesEnabled,outputFacialTransformationMatrixes:headEnabled});
   self.postMessage({type:'configured',eyes:eyesEnabled,head:headEnabled});return;
  }
  if(message.type==='frame'&&landmarker){
   const bitmap=message.bitmap as ImageBitmap;
   try{
    const result=landmarker.detectForVideo(bitmap,message.time);
    const cats=eyesEnabled?(result.faceBlendshapes?.[0]?.categories??[]):[];
    const blend:Object=Object.fromEntries(cats.map(c=>[c.categoryName,c.score]));
    const matrix=headEnabled?result.facialTransformationMatrixes?.[0]?.data:null;
    let pitch:number|null=null;
    if(matrix&&matrix.length>=16)pitch=Math.atan2(matrix[9],matrix[10])*180/Math.PI;
    const get=(name:string)=>Number((blend as Record<string,number>)[name]??0);
    self.postMessage({type:'result',face:result.faceLandmarks.length>0,eyesEnabled,headEnabled,
     eyesClosed:eyesEnabled?(get('eyeBlinkLeft')+get('eyeBlinkRight'))/2>=.8:null,
     jawOpen:eyesEnabled?get('jawOpen'):null,pitch,at:message.time});
   }finally{bitmap.close()}
  }
 }catch(error){self.postMessage({type:'error',message:error instanceof Error?error.message:'Face model failed'})}
};
