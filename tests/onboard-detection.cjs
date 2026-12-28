// Test fixtures only. No real camera, GPS or server writes.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
async function main(){
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try {
  for(const fail of ['none','main','road']){
   const p=await browser.newPage({permissions:['camera','geolocation'],geolocation:{latitude:1,longitude:1,accuracy:7}});
   const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   p.setDefaultTimeout(8000);
   await p.route('https://*.tile.openstreetmap.org/**',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'}));
   await p.route('**/api/review-queue',r=>r.fulfill({status:204}));
   const connections=[];
   await p.routeWebSocket(/\/api\/live/,ws=>{
    const lane=new URL(ws.url()).searchParams.get('lane')||'main';
    connections.push(lane);
    if(fail===lane){ws.send(JSON.stringify({type:'error',message:'TEST load failed'}));return}
    let seq=0;
    ws.send(JSON.stringify({type:'ready',device:'test'}));
    ws.onMessage(()=>{
     const labels=lane==='main'?['car','cattle']:lane==='road'?['pothole','road crack']:[];
     ws.send(JSON.stringify({type:'result',seq:++seq,boxes:labels.map((label,i)=>({label,score:.85,trackId:i+1,box:[.1,.2,.4,.5]})),decode_ms:0,preprocess_ms:0,inference_ms:0,postprocess_ms:0,server_ms:0}));
    });
   });
   const click=name=>p.getByRole('button',{name,exact:true}).click();
   await p.goto('http://localhost:3000/onboard/');
   await p.getByText('Network online',{exact:true}).waitFor();
   await p.getByLabel('BUS ID',{exact:true}).fill('TEST-ONLY');
   await click('Camera');
   await p.getByText(/Camera ready/).waitFor();
   await click('Start detection');
   await p.getByText('Not saved: GPS is off',{exact:true}).waitFor();
   const chips=p.getByRole('group',{name:'Detection overlays'}).getByRole('button');
   await chips.nth(fail==='main'?1:0).getByText('Detected').waitFor();
   assert.equal(await p.locator('#events select[aria-label^=Status]').count(),0);
   await click('Enable GPS');
   const count=fail==='main'?2:fail==='road'?1:3;
   await p.waitForFunction(n=>document.querySelectorAll('#events select[aria-label^=Status]').length===n,count);
   assert.equal(await chips.nth(0).getAttribute('data-state'),fail==='main'?'Unavailable':'Detected');
   assert.equal(await chips.nth(1).getAttribute('data-state'),fail==='road'?'Unavailable':'Detected');
   if(fail==='none'){
    for(let i=0;i<8;i++){await chips.nth(i).click();assert.equal(await chips.nth(i).getAttribute('aria-pressed'),'false')}
    const painted=()=>p.locator('.live-stage canvas').evaluate(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(n=>n));
    await p.waitForTimeout(200);assert.equal(await painted(),false);
    await chips.first().click();await p.waitForTimeout(200);assert.equal(await painted(),true);
    await p.getByLabel('Filter events by type').selectOption('cattle');
    assert.equal(await p.locator('#events select[aria-label^=Status]').count(),1);
    await p.locator('#surroundings summary').first().click();
    await p.getByText(/1.00000, 1.00000/).first().waitFor();
    assert(await p.getByLabel('Hold SOS for two seconds').isEnabled());
   }
   assert.deepEqual(connections.sort(),['extended','main','road']);
   await click('Stop detection');
   const records=await p.evaluate(()=>new Promise(resolve=>{
     const req=indexedDB.open('netra-onboard');
     req.onsuccess=()=>{const r=req.result.transaction('events').objectStore('events').getAll();r.onsuccess=()=>resolve(r.result)};
   }));
   assert.equal(records.length,count);
   assert(records.every(r=>r.trackId!=null && r.accuracyM===7 && r.status==='new' && !r.synced && !('snapshot' in r)));
   assert.deepEqual(errors,[]);
   console.log('PASS isolated test lanes, failed model:',fail,records.map(r=>r.type));
   await p.close();
  }
 } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
