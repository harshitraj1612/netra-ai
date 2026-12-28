// Only the public onboard shell and its local assets. Never intercept APIs,
// location requests, recordings, browser blobs or authenticated responses.
const name = 'netra-onboard-shell-v2';
const base = new URL('../', self.registration.scope);
const shell = new URL('onboard/',base).href;
const worker = new URL('live-frame-worker.js',base).href;
const staticRoot = new URL('_next/static/',base).href;
const localModels = new URL('mediapipe/',base).href;
const asset = url => url===worker || url.startsWith(staticRoot) || url.startsWith(localModels);
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(key=>key.startsWith('netra-onboard-shell-')&&key!==name).map(key=>caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('message',event=>{
  if(event.data?.type!=='prime' || !Array.isArray(event.data.assets))return;
  event.waitUntil((async()=>{
    const cache=await caches.open(name);
    const urls=[...new Set([worker,...event.data.assets.filter(url=>typeof url==='string'&&asset(url))])];
    try {
      await cache.addAll(urls);
      await cache.add(shell);
      event.ports[0]?.postMessage(true);
    } catch { event.ports[0]?.postMessage(false); }
  })());
});
self.addEventListener('fetch',event=>{
  const req=event.request;
  // The global stylesheet imports Inter. Fall back to the existing system font offline.
  if(req.destination==='style' && new URL(req.url).origin==='https://fonts.googleapis.com'){
    event.respondWith(fetch(req).catch(()=>new Response('',{headers:{'Content-Type':'text/css'}})));
    return;
  }
  if(req.method!=='GET'||(req.url!==shell&&!asset(req.url)))return;
  event.respondWith((async()=>{
    const cache=await caches.open(name);
    if(req.url.startsWith(staticRoot)){
      const hit=await cache.match(req);
      if(hit)return hit;
    }
    try{
      const res=await fetch(req);
      if(res.ok && req.url!==shell)await cache.put(req,res.clone()).catch(()=>{});
      return res;
    } catch(error) {
      const old=await cache.match(req);
      if(old)return old;
      throw error;
    }
  })());
});
