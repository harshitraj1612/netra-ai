
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true});
 try{
 const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
 const p=await context.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 let requests=0,ack=false;
 await p.route('**/fleet-api/sos',async r=>{
  requests++;const d=r.request().postDataJSON();
  await r.fulfill({json:{id:d.id,delivery:ack?'Acknowledged by Command Center':'Delivered',falseAlarm:!!d.falseAlarm}});
 });
 await p.goto('http://localhost:3000/onboard/');await p.getByText('Network online',{exact:true}).waitFor();
 const sos=p.getByLabel('Hold SOS for two seconds'),card=p.locator('#sos-status');
 await sos.click();await p.waitForTimeout(2100);assert.equal(await p.getByRole('dialog',{name:'SOS countdown'}).count(),0);
 async function hold(){await sos.focus();await p.keyboard.down('Space');await p.waitForTimeout(2200);await p.keyboard.up('Space');await p.getByRole('dialog',{name:'SOS countdown'}).waitFor();}
 await hold();await p.getByRole('button',{name:'Cancel SOS',exact:true}).click();await p.waitForTimeout(300);
 assert(await card.getByRole('status').textContent().then(s=>s.includes('Cancelled')));assert.equal(requests,0);
 await card.locator('summary').click();await card.getByLabel('Test mode',{exact:true}).check();
 await hold();
 if(process.env.NETRA_SCREENSHOTS){fs.mkdirSync(process.env.NETRA_SCREENSHOTS,{recursive:true});await p.screenshot({path:process.env.NETRA_SCREENSHOTS+'/sos-countdown-mobile.png'});}
 await p.waitForTimeout(5300);
 assert((await card.getByRole('status').textContent()).includes('Simulated'));
 assert.equal(await card.locator('a').first().getAttribute('href'),null);assert.equal(requests,0);
 await card.getByLabel('Test mode',{exact:true}).uncheck();
 await card.getByLabel('Operator device token').fill('isolated-browser-fixture');
 await card.getByRole('button',{name:'Save device token'}).click();
 await context.setOffline(true);
 await hold();await p.waitForTimeout(5300);
 assert((await card.getByRole('status').textContent()).includes('Waiting for network'));
 // Restore the network to fetch the document, but reject API delivery until queue persistence is checked.
 await p.unroute('**/fleet-api/sos');
 await p.route('**/fleet-api/sos',r=>r.abort());
 await context.setOffline(false);await p.reload();await p.getByLabel('Hold SOS for two seconds').waitFor();
 await p.waitForTimeout(500);assert((await card.getByRole('status').textContent()).includes('Waiting for network'));
 await p.unroute('**/fleet-api/sos');
 await p.route('**/fleet-api/sos',async r=>{requests++;const d=r.request().postDataJSON();assert.equal(d.lat,null);await r.fulfill({json:{id:d.id,delivery:ack?'Acknowledged by Command Center':'Delivered',falseAlarm:!!d.falseAlarm}})});
 await p.waitForTimeout(5500);assert.equal(await card.getByRole('status').textContent(),'Delivered');
 await card.locator('summary').click();await card.getByLabel('Test mode',{exact:true}).check();
 await p.waitForTimeout(500);const paused=requests;await p.waitForTimeout(5500);assert.equal(requests,paused);
 await card.getByLabel('Test mode',{exact:true}).uncheck();
 ack=true;await p.waitForTimeout(5500);assert.equal(await card.getByRole('status').textContent(),'Acknowledged by Command Center');
 await card.getByRole('button',{name:'Send false alarm update'}).click();await p.waitForTimeout(5500);
 assert(await card.getByText('False alarm update delivered',{exact:true}).count());
 const records=await p.evaluate(()=>new Promise((resolve,reject)=>{const r=indexedDB.open('netra-sos',1);r.onsuccess=()=>{const q=r.result.transaction('queue').objectStore('queue').getAll();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)}}));
 assert.equal(records.filter(e=>!e.test&&e.delivery!=='Cancelled').length,1);
 assert.equal(errors.length,0,errors.join('\n'));
 if(process.env.NETRA_SCREENSHOTS)await p.screenshot({path:process.env.NETRA_SCREENSHOTS+'/sos-delivered-mobile.png',fullPage:true});
 console.log('PASS SOS browser: tap guard, hold/countdown, cancellation, isolated test mode, offline persistence, receipt, acknowledgement, false alarm, no page errors');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
