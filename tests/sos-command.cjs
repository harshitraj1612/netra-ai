
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
 try{
 const p=await browser.newPage({viewport:{width:1440,height:900},serviceWorkers:'block'});
 p.setDefaultTimeout(12000);
 await p.route('**/fleet-api/**',async r=>{
  const u=new URL(r.request().url());u.host='localhost:8101';
  const headers={...r.request().headers(),origin:'http://localhost:8101',host:'localhost:8101'};
  const response=await r.fetch({url:u.href,headers});await r.fulfill({response});
 });
 await p.goto('http://localhost:3000/?tab=command-center');
 await p.getByLabel('Username',{exact:true}).fill('admin');
 await p.getByLabel('Password',{exact:true}).fill('test-only-disposable-admin');
 await p.getByRole('button',{name:'Sign in',exact:true}).click();
 await p.getByRole('heading',{name:'Emergency SOS',exact:true}).waitFor();
 const api='http://localhost:8101/fleet-api';
 let r=await fetch(api+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:'test-only-disposable-admin'})});
 const cookie=r.headers.get('set-cookie').split(';')[0];
 r=await fetch(api+'/vehicles',{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify({registration:'TEST-COMMAND-'+randomUUID().slice(0,8)})});
 const device=await r.json(),id=randomUUID();
 const incident={id,subtype:'Fire',time:new Date().toISOString(),route:'TEST ONLY',lat:28.6,lng:77.2,accuracyM:5,gpsAgeS:1};
 r=await fetch(api+'/sos',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+device.token},body:JSON.stringify(incident)});assert.equal(r.status,200);
 const card=p.getByRole('article').filter({hasText:device.registration});
 await card.getByRole('button',{name:'Acknowledge SOS'}).click();
 await card.getByText(/Acknowledged/).waitFor();
 r=await fetch(api+'/sos',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+device.token},body:JSON.stringify(incident)});
 assert.equal((await r.json()).delivery,'Acknowledged by Command Center');
 if(process.env.NETRA_SCREENSHOTS)await p.screenshot({path:process.env.NETRA_SCREENSHOTS+'/command-sos-test.png'});
 console.log('PASS Command Center login, received SOS, acknowledgement and device receipt against disposable PostgreSQL');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
