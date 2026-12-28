// Browser regression checks for the production build. Requires Node and Playwright Chromium.
// Run with node tests/onboard-layout.cjs against the local fleet-enabled Compose stack.
// Optional NETRA_SCREENSHOTS sets a directory for screenshots of real idle states.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const url = 'http://localhost:3000/onboard/';
const out = process.env.NETRA_SCREENSHOTS;
const devices = [
  [375,812,'phone'],[390,844],[430,932],[559,844],[560,840],[620,840],[767,900],
  [768,1024],[949,979,'tablet'],[1024,768],[1119,780],[1120,800],[1279,900],
  [1280,800],[1440,900,'desktop'],[1920,1080]
];
const button = (page, name) => page.getByRole('button', {name, exact:true});
const link = (page, name) => page.getByRole('link', {name, exact:true});
const ready = page => page.getByText('Network online',{exact:true}).waitFor();
async function capture(page, name, fullPage=false) {
  if (!out) return;
  fs.mkdirSync(out,{recursive:true});
  await page.screenshot({path:path.join(out, name+'.png'),fullPage});
}
async function openMenu(page) {
  await button(page,'Open feature menu').click();
  const dialog = page.getByRole('dialog');
  await dialog.evaluate(e => Promise.all(e.getAnimations().map(a=>a.finished)));
  assert.equal((await dialog.boundingBox()).x,0);
  assert.equal(await dialog.getByRole('link').count(),9);
  assert(await button(page,'Close feature menu').evaluate(e=>e===document.activeElement));
}
async function layout(page) {
  for (const [width,height,name] of devices) {
    await page.setViewportSize({width,height});
    const metrics = await page.evaluate(() => {
      const rect = sel => document.querySelector(sel).getBoundingClientRect();
      const problems = [];
      // Compare painted geometry, accounting for the mobile scrolling viewport.
      const paintedRect = el => {
        const r=el.getBoundingClientRect();let a={left:r.left,right:r.right,top:r.top,bottom:r.bottom};
        for(let p=el;p;p=p.parentElement){
          const style=getComputedStyle(p);
          if(style.position==='fixed')break;
          if(p!==el && /(auto|scroll|hidden|clip)/.test(style.overflowY)){
            const b=p.getBoundingClientRect();a.top=Math.max(a.top,b.top);a.bottom=Math.min(a.bottom,b.bottom);
          }
        }
        return a;
      };
      const dock=document.querySelector('#sos-trigger');
      if(innerWidth<768 && dock.getBoundingClientRect().top < document.querySelector('main').getBoundingClientRect().bottom)
        problems.push(['SOS dock','covers scrolling controls']);
      const header = [...document.querySelectorAll('header > *')];
      const controls = [...document.querySelectorAll('header a,header button,header input,main button,select,summary,#garbage input')];
      const cards = [...document.querySelectorAll('main > div > aside > section,#camera,#garbage')];
      for (const group of [header, Array.from(new Set(controls)),cards]) {
        for (const [i,el] of group.entries()) {
          if (!el.checkVisibility()) continue;
          const a = el.getBoundingClientRect();
          if (a.left<0 || a.right>innerWidth+1 || el.scrollWidth>el.clientWidth+2) problems.push([el.tagName,el.className,'overflow']);
          if (el.matches('button,select,summary,header a') && a.height<48) problems.push([el.className,'small',a.height]);
          for (const other of group.slice(i+1)) {
            if(!other.checkVisibility() || el.contains(other) || other.contains(el)) continue;
            const b = paintedRect(other),painted=paintedRect(el);
            if(Math.min(painted.right,b.right)>Math.max(painted.left,b.left)+1 && Math.min(painted.bottom,b.bottom)>Math.max(painted.top,b.top)+1)
              problems.push([el.className,other.className,'overlap']);
          }
        }
      }
      return {problems,scrollWidth:document.documentElement.scrollWidth,
        menu:rect('header button'),logo:rect('header a'),camera:rect('#camera'),left:rect('#traffic-density'),
        right:rect('#map'),video:rect('.live-stage'),header:rect('header'),report:rect('#garbage')};
    });
    const {problems,scrollWidth,menu,logo,camera,left,right,video,header,report} = metrics;
    assert.deepEqual(problems,[],width+'px '+JSON.stringify(problems));
    assert(scrollWidth<=width && menu.right<=logo.left && header.bottom<=camera.top);
    assert(Math.abs(video.width/video.height-16/9)<0.001);
    assert(Math.abs(report.width-header.width)<1);
    if (width>=1280) {
      assert(left.right<camera.left && camera.right<right.left);
      assert(left.top===camera.top && right.top===camera.top);
      assert(Math.abs(left.width*2-camera.width)<1 && Math.abs(left.width-right.width)<1);
      assert(video.bottom<height);
    } else {
      assert(camera.bottom<left.top && Math.abs(camera.width-header.width)<1);
      assert(width<768 ? right.top>left.bottom : right.top===left.top && left.right<right.left);
    }
    const strip=page.getByRole('group',{name:'Detection overlays'});
    assert.equal(await strip.getByRole('button').count(),8);
    if(width===1440) assert(await strip.evaluate(e=>e.getBoundingClientRect().bottom<=900));
    if(width<768) assert(await page.locator('#driver-watch').evaluate(e=>e.getBoundingClientRect().top>=document.querySelector('#camera').getBoundingClientRect().bottom));
    const config=button(page,'Configuration');
    await config.click();
    const bounds = await link(page,'Open analysis workspace').boundingBox();
    assert(bounds.x>=0 && bounds.x+bounds.width<=width);
    await page.keyboard.press('Escape');
    assert(await config.evaluate(el=>el===document.activeElement));
    await config.evaluate(el=>el.blur());
    if (name) {
      await capture(page,name);
      await capture(page,name+'-full',true);
      await openMenu(page);
      await capture(page,name+'-menu');
      await page.keyboard.press('Escape');
    }
    console.log('PASS layout',width,height,'video',video.width,video.height);
  }
}

async function navigation(page,width,height) {
  await page.setViewportSize({width,height});
  const menu = button(page,'Open feature menu');
  const dialog = page.getByRole('dialog');
  for (const how of ['keyboard','button','outside']) {
    await openMenu(page);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).overflow),'hidden');
    if (how==='keyboard') {
      await page.keyboard.press('Tab');
      assert(await link(dialog,'Overview').evaluate(e=>e===document.activeElement));
      await page.keyboard.press('Escape');
    } else if (how==='button') await button(page,'Close feature menu').click();
    else await page.mouse.click(width-8,Math.floor(height/2));
    await dialog.waitFor({state:'hidden'});
    assert(await menu.evaluate(e=>e===document.activeElement));
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const id of ['camera','traffic-density','pothole-density','garbage','map','events','overview','detection-settings']) {
    await openMenu(page);
    await dialog.locator('a[href="#'+id+'"]').click();
    await page.waitForURL('**/onboard/#'+id);
    await page.waitForFunction(id=>{
      const {top}=document.getElementById(id).getBoundingClientRect();
      return top>=-1 && top<innerHeight-40;
    },id);
    assert.equal(await dialog.count(),0);
  }
  const details = page.locator('#detection-settings');
  assert(await details.evaluate(e=>e.open));
  await page.reload();
  await ready(page);
  await page.waitForFunction(()=>document.querySelector('#detection-settings').open);
  assert((await details.boundingBox()).y>=-1);
  await details.locator(':scope > summary').click();
  for(const [name,heading] of [['Public bus tracker',null]]) {
    await openMenu(page);
    await link(dialog,name).click();
    if (heading) await page.getByRole('heading',{name:heading,exact:true}).waitFor();
    else {
      await page.waitForURL('**/bus/');
      await page.getByRole('heading',{name:'Public bus tracker',exact:true}).waitFor();
      await link(page,'Return home to NETRA Onboard Unit').waitFor();
      const fill=await page.locator('.bus-layout').evaluate(el=>({width:el.getBoundingClientRect().width,expected:el.parentElement.clientWidth-parseFloat(getComputedStyle(el.parentElement).paddingLeft)-parseFloat(getComputedStyle(el.parentElement).paddingRight)}));
      assert(Math.abs(fill.width-fill.expected)<2,'bus layout should fill available browser width');
    }
    await link(page,'Return home to NETRA Onboard Unit').click();
    await ready(page);
    assert.equal(new URL(page.url()).pathname,'/onboard/');
    assert.equal(await dialog.count(),0);
  }
  await link(page.locator('header'),'Command Center').click();
  await page.getByRole('heading',{name:'Command Center login',exact:true}).waitFor();
  await link(page,'Home · Onboard Unit').click();
  await ready(page);
  assert.equal(new URL(page.url()).pathname,'/onboard/');
  await page.goto(url);
  await ready(page);
  await page.getByRole('link',{name:'Command Center',exact:true}).click();
  await page.getByRole('heading',{name:'Command Center login',exact:true}).waitFor();
  assert.equal(new URL(page.url()).searchParams.get('tab'),'Command Center');
  await page.reload();
  await page.getByRole('heading',{name:'Command Center login',exact:true}).waitFor();
  await page.goBack();
  await ready(page);
  await page.goto(url);
  await ready(page);
  console.log('PASS menu, dismissal, focus, destinations, reload, Back',width);
}

async function controls(page, width) {
  await page.setViewportSize({width,height:900});
  await page.goto(url);
  await ready(page);
  await page.getByLabel('BUS ID',{exact:true}).fill('qa-01');
  assert.equal(await page.getByLabel('BUS ID',{exact:true}).inputValue(),'QA-01');
  await page.getByLabel('ROUTE',{exact:true}).fill('UI test only');
  await page.getByText('Cache and diagnostics',{exact:true}).click();
  await page.getByText(/IndexedDB events/).waitFor();
  await page.getByLabel('Merge radius (m)').fill('24');
  await page.getByLabel('Window (min)').fill('18');
  await page.locator('#detection-settings > summary').click();
  const sections = page.locator('#detection-settings details');
  assert.equal(await sections.count(),6);
  const groups = await sections.locator('summary').allTextContents();
  const classes=sections.first().locator('input[type=checkbox]');
  assert.equal(await classes.count(),94);
  await classes.first().uncheck();
  for (let i=1; i<groups.length; i++) await sections.nth(i).locator('summary').click();
  const thresholds = sections.nth(1).locator('input[type=number]');
  for(const [index,v] of ['0.65','0.35','0.6'].entries()) await thresholds.nth(index).fill(v);
  const toggle = async locator => {
    const state=await locator.isChecked();
    await locator.click();
    assert.equal(await locator.isChecked(),!state);
  };
  for (const index of [1,2,4]) {
    const checks=sections.nth(index).locator('input[type=checkbox]');
    for(let i=0; i<await checks.count();i++) await toggle(checks.nth(i));
  }
  const views=sections.nth(2).locator('select');
  for(const mode of ['raw','side','annotated']){
    await views.selectOption(mode);
    assert.equal(await page.locator('.live-stage').count(),mode==='side'?2:1);
  }
  await button(page,'Draw zone').click();
  await page.locator('.live-stage').scrollIntoViewIfNeeded();
  const rect=await page.locator('.live-stage').boundingBox();
  await page.mouse.move(rect.x+20,rect.y+20);
  await page.mouse.down();
  await page.mouse.move(rect.x+100,rect.y+100,{steps:4});
  await page.mouse.up();
  await button(page,'Remove').click();
  const colors=sections.nth(3).locator('select');
  for(const preset of ['Off','Auto','Daylight','Night','Rain or fog','Custom']) await colors.selectOption(preset);
  const sliders=page.locator('#detection-settings input[type=range]');
  assert.equal(await sliders.count(),7);
  for(let i=0;i<7;i++) await sliders.nth(i).press('ArrowRight');
  for (const [i,value] of ['640','small','20'].entries()) await sections.nth(4).locator('select').nth(i).selectOption(value);
  await sections.nth(5).locator('select').selectOption('High');
  await toggle(sections.nth(5).locator('input[type=checkbox]').first());
  await toggle(sections.nth(5).locator('input[type=checkbox]').last());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  assert.deepEqual(await page.locator('#detection-settings').evaluate(e =>
    Array.from(e.querySelectorAll('label,button,select,summary')).filter(x=>x.checkVisibility() &&
    (x.getBoundingClientRect().right>e.getBoundingClientRect().right+2 || x.getBoundingClientRect().left<e.getBoundingClientRect().left-2))
    .map(x=>x.innerText.slice(0,30))),[]);
  await page.reload();
  await ready(page);
  assert.equal(await page.getByLabel('Merge radius (m)').inputValue(),'24');
  assert.equal(await page.getByLabel('Window (min)').inputValue(),'18');
  await page.locator('#detection-settings > summary').click();
  assert.equal(await classes.first().isChecked(),false);
  assert.equal(await colors.inputValue(),'Custom');
  assert.equal(await thresholds.first().inputValue(),'0.65');
  assert.equal(await sections.nth(4).locator('select').nth(1).inputValue(),'small');
  assert.equal(await sections.nth(5).locator('select').inputValue(),'High');
  await page.locator('#detection-settings > summary').click();
  await button(page,'Enable GPS').click();
  await page.getByRole('button',{name:/Location permission denied|GPS signal unavailable|GPS timed out/}).waitFor({timeout:17000});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  await page.getByRole('button',{name:/Location permission denied|GPS signal unavailable|GPS timed out/}).click();
  await page.context().setOffline(true);
  await page.getByText('Network offline',{exact:true}).waitFor();
  await page.context().setOffline(false);
  await ready(page);
  const downloadPromise=page.waitForEvent('download');
  await button(page,'Export events CSV').click();
  const download=await downloadPromise;
  const csv=fs.readFileSync(await download.path(),'utf8');
  assert(csv.includes('"busId"') && csv.includes('"synced"'));
  console.log('PASS settings, persistence, device GPS denial, offline indicator and CSV',width);
}

async function storageAndMap(browser) {
  // A separate browser context keeps fixture records out of the operator's store.
  const page=await browser.newPage({viewport:{width:375,height:812}, permissions:['geolocation'],
    geolocation:{latitude:0,longitude:0,accuracy:10}});
  page.setDefaultTimeout(6000);
  await page.route('https://*.tile.openstreetmap.org/**',r=>r.fulfill({
    contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg"/>'
  }));
  await page.goto(new URL('/bus/',url).href);
  await page.context().setOffline(true);
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('netra-onboard',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('events',{keyPath:'id'});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result, tx=db.transaction('events','readwrite');
      tx.oncomplete=()=>{db.close();resolve()};
      tx.onerror=()=>reject(tx.error);
      for(const label of ['pothole','road crack','garbage / litter']){
        tx.objectStore('events').put({
          id:'test-only-'+label,busId:'LOCAL-TEST',routeId:'TEST',
          type:label.includes('garbage')?'Garbage':'Road defect',class:label,
          confidence:.65,severity:'Review',latitude:0,longitude:0,gpsAccuracy:10,
          timestamp:new Date().toISOString(),snapshot:null,status:'New',syncState:'offline'
        });
      }
    };
  }));
  await page.context().setOffline(false);
  await page.goto(url);
  await page.getByLabel('Status for pothole').waitFor();
  assert.equal(await page.locator('#events select[aria-label^="Status"]').count(),3);
  assert.deepEqual(await page.locator('#pothole-density strong').allTextContents(),['1','1','—']);
  await page.context().setOffline(true);
  const status=page.getByLabel('Status for garbage / litter');
  await status.selectOption('resolved');
  await page.waitForFunction(()=>document.querySelector('#events select[aria-label*="garbage"]').value==='resolved');
  await page.context().setOffline(false);
  await page.reload();
  await status.waitFor();
  assert.equal(await status.inputValue(),'resolved');
  await button(page,'Enable GPS').click();
  await page.waitForFunction(()=>{
    const markers=Array.from(document.querySelectorAll('#map .leaflet-marker-icon'));
    return markers.length===4 && markers.every(img=>img.complete && img.naturalWidth>0);
  });
  await page.locator('#map .leaflet-control-zoom-in').click();
  await page.locator('#map .leaflet-control-zoom-out').click();
  assert(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  const promise=page.waitForEvent('download');
  await button(page,'Export events CSV').click();
  const csv=fs.readFileSync(await (await promise).path(),'utf8');
  assert.equal(csv.split('\n').length,4);
  assert(csv.includes('resolved')&&csv.includes('pothole'));
  await page.close();
  console.log('PASS isolated IndexedDB offline edits, reload online, 3 events, 4 markers, zoom and CSV');
}

async function cameraChecks(){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  try {
    for(const width of [375,1440]){
      const page=await browser.newPage({viewport:{width,height:900},permissions:['camera']});
      page.setDefaultTimeout(6000);
      await page.goto(url);
      await ready(page);
      await button(page,'Camera').click();
      await page.getByText(/Camera ready/).waitFor();
      await page.waitForFunction(()=>document.querySelector('video').currentTime>.15);
      assert(await button(page,'Snapshot').isDisabled());
      await button(page,'Start local recording').click();
      await page.getByText(/Recording locally/).waitFor();
      await page.waitForFunction(()=>document.querySelector('video').currentTime>1.5);
      const finished=page.waitForEvent('download');
      await button(page,'Stop recording & download').click();
      const download=await finished;
      assert(fs.statSync(await download.path()).size>0);
      await download.delete();
      await button(page,'Fullscreen').click();
      await page.waitForFunction(()=>!!document.fullscreenElement);
      await page.evaluate(()=>document.exitFullscreen());
      const roadTrack=await page.locator('#camera video').evaluate(v=>v.srcObject?.getVideoTracks()[0]?.id);
      await page.getByLabel('Camera role',{exact:true}).selectOption('Driver');
      assert.equal(await page.locator('#camera video').evaluate(v=>v.srcObject?.getVideoTracks()[0]?.id),roadTrack,'choosing Driver must leave the road stream running');
      assert.equal(await page.locator('#driver-watch button').filter({hasText:/Snapshot|recording/i}).count(),0,'driver feed has no snapshot or recording controls');
      await button(page,'Close source').click();
      assert(await page.evaluate(()=>!document.querySelector('video').srcObject));
      await page.evaluate(()=>Object.defineProperty(navigator.mediaDevices,'getUserMedia',{
        value:()=>Promise.reject(new DOMException('Denied','NotAllowedError'))
      }));
      await button(page,'Camera').click();
      await page.getByText(/Camera access denied/).waitFor();
      assert(await button(page,'Start detection').isDisabled());
      console.log('PASS virtual camera, fullscreen, download, driver safeguards, close and denial',width);
      await page.close();
    }
  } finally { await browser.close(); }
}
async function main(){
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE});
  try {
    const page = await browser.newPage();
    const errors=[];
    page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error' && !m.text().includes('401'))errors.push(m.text())});
    await page.goto(url);
    await ready(page);
    await layout(page);
    for(const dimensions of [[375,812],[949,979],[1440,900]]) await navigation(page,...dimensions);
    for(const width of [375,949,1440]) {
      await page.evaluate(()=>localStorage.clear());
      await controls(page,width);
    }
    await storageAndMap(browser);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
  await cameraChecks();
}
main().catch(error=>{console.error(error);process.exitCode=1});
