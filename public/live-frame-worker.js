// No remote code or model download. Encode only the newest transferred bitmap.
let canvas;
self.onmessage=async({data})=>{
  const {bitmap,id,size,filter,gamma=1,whiteBalance=0}=data;
 try{
  const scale=Math.min(1,size/Math.max(bitmap.width,bitmap.height));
  const w=Math.max(1,Math.round(bitmap.width*scale)),h=Math.max(1,Math.round(bitmap.height*scale));
  if(!canvas)canvas=new OffscreenCanvas(w,h);
  if(canvas.width!==w)canvas.width=w;if(canvas.height!==h)canvas.height=h;
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  if(!ctx)throw Error('Canvas unavailable');
  ctx.filter=filter||'none';
  ctx.drawImage(bitmap,0,0,w,h);
  ctx.filter='none';
  if(Math.abs(gamma-1)>.01||Math.abs(whiteBalance)>.005){
   const image=ctx.getImageData(0,0,w,h),pixels=image.data,shift=whiteBalance*255,power=1/Math.max(.5,Math.min(2,gamma));
   for(let i=0;i<pixels.length;i+=4){pixels[i]=Math.max(0,Math.min(255,255*Math.pow(Math.max(0,Math.min(255,pixels[i]+shift))/255,power)));pixels[i+1]=Math.max(0,Math.min(255,255*Math.pow(pixels[i+1]/255,power)));pixels[i+2]=Math.max(0,Math.min(255,255*Math.pow(Math.max(0,Math.min(255,pixels[i+2]-shift))/255,power)))}
   ctx.putImageData(image,0,0);
  }
  const blob=await canvas.convertToBlob({type:'image/jpeg',quality:.75});
  const bytes=await blob.arrayBuffer();
  self.postMessage({id,bytes},[bytes]);
 }catch(e){self.postMessage({id,error:String(e)})}
 finally{bitmap.close()}
};
