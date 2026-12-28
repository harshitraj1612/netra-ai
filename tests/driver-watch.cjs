// Driver Watch browser checks. Uses Chromium's synthetic camera only; no real face or bus data.
// Run against the local Compose stack with CHROMIUM_EXECUTABLE set to Playwright Chromium.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const url='http://localhost:3000/onboard/';
const exe=process.env.CHROMIUM_EXECUTABLE;

async function main(){
 const browser=await chromium.launch({executablePath:exe,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
 try{
  const context=await browser.newContext({permissions:['camera'],viewport:{width:1440,height:1000}});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('INFO: Created TensorFlow Lite XNNPACK delegate for CPU.'))errors.push(m.text())});
  page.on('request',r=>requests.push(r.url()));
  await page.goto(url);
  await page.getByText('Network online',{exact:true}).waitFor();
  const roadBefore=await page.locator('#camera video').evaluate(v=>({src:v.getAttribute('src'),stream:!!v.srcObject}));
  const settings=page.locator('#driver-watch details');
  const eye=page.getByLabel('Enable blink and yawn analysis');
  const head=page.getByLabel('Enable head angle analysis');
  assert.equal(await eye.isChecked(),false);
  assert.equal(await head.isChecked(),false);
  assert.equal(await page.getByRole('button',{name:'Start monitoring',exact:true}).isEnabled(),false);
  await page.getByLabel('Camera role',{exact:true}).selectOption('Driver');
  await page.waitForFunction(()=>{const v=document.querySelector('#driver-watch video');return !!v?.srcObject&&v.videoWidth>0});
  assert.equal(await page.getByLabel('Camera role',{exact:true}).inputValue(),'Driver');
  assert.deepEqual(await page.locator('#camera video').evaluate(v=>({src:v.getAttribute('src'),stream:!!v.srcObject})),roadBefore,'driver feed must not replace the road preview');
  assert.equal(await page.getByRole('button',{name:'Start detection',exact:true}).isDisabled(),true);
  await settings.locator('summary').click();
  await eye.check();
  await page.getByLabel('Bus is stopped · driver eyes open').check();
  const modelResponse=page.waitForResponse(r=>r.url().endsWith('/mediapipe/face_landmarker.task'));
  await page.getByRole('button',{name:'Start monitoring',exact:true}).click();
  assert.equal((await modelResponse).status(),200);
  await page.waitForFunction(()=>/Not monitoring|Calibrating/.test(document.querySelector('#driver-watch').innerText),null,{timeout:30000});
  await page.getByText(/Frame latency\s+\d+ ms/).waitFor();
  assert.match(await page.locator('#driver-watch').innerText(),/Memory\s+Unavailable/);
  await page.waitForFunction(()=>document.querySelector('#driver-watch').innerText.includes('Face not visible for 3 seconds')||document.querySelector('#driver-watch').innerText.includes('Face not in this frame'),null,{timeout:12000});
  assert.doesNotMatch(await page.locator('#driver-watch').innerText(),/\bAwake\b/,'blank synthetic camera must never be reported Awake');
  assert(!requests.some(u=>/storage\.googleapis\.com|jsdelivr\.net|unpkg\.com/.test(u)),'MediaPipe model/runtime must load locally');
  await page.getByRole('button',{name:'Test alarm',exact:true}).click();
  await page.getByText('TEST ALARM',{exact:false}).first().waitFor();
  await page.waitForFunction(()=>!document.querySelector('#driver-watch').innerText.includes('TEST ALARM'),null,{timeout:7000});
  assert.equal(await page.locator('#events select[aria-label^="Status for"]').count(),0,'test alarm must not create a real event');
  await page.getByRole('button',{name:'Stop monitoring',exact:true}).click();
  assert.match(await page.locator('#driver-watch').innerText(),/Monitoring stopped/);
  assert.deepEqual(errors,[]);
  const out=process.env.NETRA_SCREENSHOTS;
  if(out){fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,'driver-watch.png'),fullPage:true})}
  console.log('PASS driver camera is separate, local model loads, blank face is never Awake, alarm test and stop');
  await context.close();

  const denied=await browser.newPage({viewport:{width:375,height:812}});
  await denied.addInitScript(()=>{Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>Promise.reject(new DOMException('Denied','NotAllowedError'))})});
  await denied.goto(url);
  await denied.getByText('Network online',{exact:true}).waitFor();
  await denied.getByLabel('Camera role',{exact:true}).selectOption('Driver');
  await denied.getByText(/Camera permission denied/).waitFor();
  assert.equal(await denied.getByLabel('Camera role',{exact:true}).inputValue(),'Driver');
  assert.equal(await denied.getByRole('button',{name:'Start detection',exact:true}).isDisabled(),true);
  assert(await denied.evaluate(()=>document.documentElement.scrollWidth===innerWidth),'375px denied-camera state must not overflow');
  console.log('PASS denied camera has a clear message and keeps the road panel intact at 375px');
  await denied.close();
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
