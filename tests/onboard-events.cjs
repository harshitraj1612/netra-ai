// Load the project's TypeScript modules without a separate test bundler.
const ts=require('typescript'),fs=require('node:fs'),assert=require('node:assert/strict'),test=require('node:test');
require.extensions['.ts']=(m,p)=>m._compile(ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,p);
const {Confirmations,reading,detectors}=require('../lib/detectors.ts');
const {repeated,roadEvent}=require('../lib/onboard-events.ts');
const item={label:'pothole',score:.9,displayId:'RL1',box:[0,0,.1,.2]};
const fix={latitude:0,longitude:0,accuracy:3,at:Date.now(),heading:null,speed:null};
test('three distinct observed frames, no held frames, no repeats',()=>{
 const c=new Confirmations();
 for(const [t,b,n] of [[0,item,0],[10,{...item,held:true},0],[20,item,0],[30,item,1],[40,item,0]]){
  assert.equal(c.observe([b,b],'road',t,.5,true).length,n);
 }
});
test('no writes without GPS and no stale track confirmation',()=>{
 const c=new Confirmations();
 for(let i=0;i<10;i++)assert.equal(c.observe([item],'road',i,.5,false).length,0);
 assert.equal(c.observe([item],'road',5000,.5,true).length,0);
});
test('same feature within 15 m and ten minutes, independent garbage settings',()=>{
 const e=roadEvent(item,fix,'BUS','A');
 const at=(m,t)=>({...e,lat:m/111320,time:new Date(Date.parse(e.time)+t*60000).toISOString()});
 assert(repeated(e,at(14,10),1,1));
 assert(!repeated(e,at(16,1),100,120));
 assert(!repeated(e,at(1,11),100,120));
 const garbage={...e,type:'garbage'};
 assert(repeated(garbage,{...at(20,11),type:'garbage'},30,12));
 assert(!repeated(garbage,{...at(20,11),type:'garbage'},10,12));
 for(const type of ['sos','driver'])assert(!repeated({...e,type},{...e,type},15,10));
});
test('no invented counts for disabled, unsupported or stale sources',()=>{
 const state={enabled:['car'],mainFresh:true,boxes:[]};
 assert.equal(reading(detectors[0],state).count,0);
 assert.equal(reading(detectors[0],{...state,mainFresh:false}).count,undefined);
 assert.equal(reading(detectors[0],null).state,'Off');
 for(const d of detectors.slice(5))assert.equal(reading(d,state).state,'Unavailable');
});
