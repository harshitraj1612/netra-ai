// No remote code or model download. Encode only the newest transferred bitmap.
let canvas;
self.onmessage=async({data})=>{
 const {bitmap,id,size}=data;
 try{
  const scale=Math.min(1,size/Math.max(bitmap.width,bitmap.height));
  const w=Math.max(1,Math.round(bitmap.width*scale)),h=Math.max(1,Math.round(bitmap.height*scale));
  if(!canvas)canvas=new OffscreenCanvas(w,h);
  if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('Canvas unavailable');
  ctx.drawImage(bitmap,0,0,w,h);
  const blob=await canvas.convertToBlob({type:'image/jpeg',quality:.75});
  const bytes=await blob.arrayBuffer();
  self.postMessage({id,bytes},[bytes]);
 }catch(e){self.postMessage({id,error:String(e)})}
 finally{bitmap.close()}
};
