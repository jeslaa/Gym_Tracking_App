'use strict';
// Actual app local roundtrip, optional bool semantics and full snapshot guards.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http'),{readFileSync}=require('node:fs'),{resolve,extname,sep}=require('node:path');
const root=process.env.GYMLOGG_TEST_CHECKOUT?resolve(process.env.GYMLOGG_TEST_CHECKOUT):require('./root.cjs');
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const stamp='2026-01-01T00:00:00.000Z';
const w=(id,day,intent)=>({id,exerciseId:'bench',date:day,loadType:'external',sets:[{weight:48.5,reps:6}],...(intent===undefined?{}:{increaseWeightNext:intent})});
const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',loadType:'external',createdAt:stamp}],workouts:[w('legacy','2026-12-24'),w('same','2026-12-27',true),w('duplicate-clear','2026-12-27',false),w('duplicate-omit','2026-12-27'),w('latest','2026-12-31',true)],templates:[{id:'upper',name:'Upper',exerciseIds:['bench'],createdAt:stamp,updatedAt:stamp}],activeTemplateSession:{templateId:'upper',templateName:'Upper',date:'2027-01-01',startedAt:stamp,exerciseIds:['bench'],completedExerciseIds:['bench'],draftWorkouts:[{exerciseId:'bench',sets:[{weight:48.5,reps:7}],increaseWeightNext:false}]},bodyWeights:[]};
(async()=>{let b;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const launch={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){launch.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;launch.args=['--no-sandbox','--disable-dev-shm-usage'];}
 b=await chromium.launch(launch);
 for(const fallback of [false,true]){
  const ctx=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm',acceptDownloads:true});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({seed,fallback})=>{
   if(!localStorage.getItem('intent-storage-seed')){
    localStorage.setItem('intent-storage-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(seed));
   }
   window.ciIntentAbort=0;window.ciAbortIntent=false;
   if(fallback){indexedDB.open=()=>{throw Error('CI localStorage fallback')};const set=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(window.ciAbortIntent&&key==='gymlogg-v1'&&JSON.parse(value).workouts?.some(w=>w.id==='latest'&&w.increaseWeightNext===false)){window.ciAbortIntent=false;window.ciIntentAbort++;throw new Error('CI aborted local write');}return set.call(this,key,value);};}
   else{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,...args){const result=put.call(this,value,...args);if(window.ciAbortIntent&&this.name==='workouts'&&value?.i==='latest'&&value.wn===false){window.ciAbortIntent=false;window.ciIntentAbort++;const tx=this.transaction;queueMicrotask(()=>tx.abort());}return result;};}
  },{seed,fallback});
  const dialogs=[],errors=[];
  const page=async()=>{const p=await ctx.newPage();p.setDefaultTimeout(15000);p.on('pageerror',err=>errors.push(err.message));p.on('dialog',d=>{dialogs.push(d.message());d.accept();});await p.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));await p.goto(base+'/#/account');await p.locator('#exportBtn').waitFor();return p;};
  const read=async p=>p.evaluate(async fallback=>{
   if(fallback){const d=JSON.parse(localStorage.getItem('gymlogg-v1'));return {workouts:d.workouts,exercises:d.exercises,guard:d.executionMarkerGuard,session:d.activeTemplateSession};}
   const names=await indexedDB.databases(),name=names.find(x=>x.name.startsWith('gymlogg-db'))?.name;
   const req=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});const db=await req(indexedDB.open(name));
   try{const tx=db.transaction(['exercises','workouts','meta'],'readonly'),meta=tx.objectStore('meta');const [workouts,exercises,guard,session]=await Promise.all([req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(meta.get('executionMarkerGuard')),req(meta.get('activeTemplateSession'))]);return {workouts,exercises,guard:guard?.v,session:session?.v};}finally{db.close();}
  },fallback);
  const exportData=async p=>{await p.evaluate(()=>location.hash='#/account');await p.locator('#exportBtn').waitFor();const get=p.waitForEvent('download');await p.locator('#exportBtn').click();return JSON.parse(readFileSync(await(await get).path(),'utf8'));};
  const importData=async(p,value)=>{await p.evaluate(()=>location.hash='#/account');await p.locator('#importInput').setInputFiles({name:'training.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});};
  const openEdit=async p=>{await p.evaluate(()=>location.hash='#/exercise/bench');await p.locator('#editExerciseBtn').click();await p.locator('#editExerciseBackdrop').waitFor();};
  const bool=(model,id)=>{const row=model.workouts.find(w=>(fallback?w.id:w.i)===id);assert.ok(row,id);return fallback?row.increaseWeightNext:row.wn;};
  const first=await page(),stale=await page();let saved=await read(first);
  assert.equal(saved.workouts.length,fallback?seed.workouts.length:3); // legacy fallback still holds raw source until first save
  const exported=await exportData(first);assert.equal(exported.workouts.length,3);assert.equal(exported.workouts.find(w=>w.id==='same').increaseWeightNext,false);assert.equal(exported.workouts.find(w=>w.id==='latest').increaseWeightNext,true);assert.equal(Object.hasOwn(exported.workouts.find(w=>w.id==='legacy'),'increaseWeightNext'),false);assert.equal(exported.activeTemplateSession.draftWorkouts[0].increaseWeightNext,false);
  // First explicit import normalizes localStorage source and verifies durable roundtrip.
  await importData(first,exported);await first.waitForFunction(()=>document.querySelector('#toast').textContent.includes('importerad')||document.querySelector('#toast').textContent.includes('importerades'));saved=await read(first);assert.equal(saved.workouts.length,3);assert.equal(bool(saved,'same'),false);assert.equal(bool(saved,'latest'),true);assert.equal(bool(saved,'legacy'),undefined);assert.equal(saved.session.draftWorkouts[0].increaseWeightNext,false);
  await first.reload();await first.locator('#exportBtn').waitFor();assert.deepEqual((await exportData(first)).workouts.sort((a,b)=>a.id.localeCompare(b.id)),exported.workouts.sort((a,b)=>a.id.localeCompare(b.id)));
  // Malformed explicit values are not interpreted as legacy absence or clear.
  const invalid=structuredClone(exported);invalid.workouts.find(w=>w.id==='latest').increaseWeightNext='true';const beforeInvalid=await read(first),dialogCount=dialogs.length;await importData(first,invalid);await first.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Kunde inte importera'));assert.equal(dialogs.length,dialogCount);assert.deepEqual(await read(first),beforeInvalid);
  // An actual transaction failure rolls back both durable data and the memory model.
  const cleared=structuredClone(exported);cleared.workouts.find(w=>w.id==='latest').increaseWeightNext=false;await first.evaluate(()=>window.ciAbortIntent=true);await importData(first,cleared);await first.waitForFunction(()=>window.ciIntentAbort===1&&document.querySelector('#toast').textContent.includes('spara'));assert.deepEqual(await read(first),beforeInvalid);assert.equal((await exportData(first)).workouts.find(w=>w.id==='latest').increaseWeightNext,true);
  // Two tabs at the same revision: a successful explicit clear must bump the
  // existing metadata guard even though markers and active draft are unchanged.
  await stale.reload();await stale.locator('#exportBtn').waitFor();await importData(first,cleared);await first.waitForFunction(()=>document.querySelector('#toast').textContent.includes('importerad')||document.querySelector('#toast').textContent.includes('importerades'));const afterClear=await read(first);assert.equal(bool(afterClear,'latest'),false);assert.equal(afterClear.guard.markerRevision,beforeInvalid.guard.markerRevision+1);
  await openEdit(stale);await stale.locator('#editExerciseName').fill('Stale save');await stale.locator('#editExerciseSave').click();await stale.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Ladda om'));assert.deepEqual(await read(first),afterClear);
  // The reverse race: an unrelated newer save increments writeRevision but
  // not metadata revision, so a stale explicit flag change must be rejected.
  await stale.reload();await stale.locator('#editExerciseBtn').waitFor();await openEdit(first);await first.locator('#editExerciseName').fill('Newer unrelated edit');await first.locator('#editExerciseSave').click();await first.locator('#editExerciseBackdrop').waitFor({state:'hidden'});const newer=await read(first);assert.equal(newer.guard.markerRevision,afterClear.guard.markerRevision);assert.ok(newer.guard.writeRevision>afterClear.guard.writeRevision);
  await importData(stale,exported);await stale.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Ladda om'));assert.deepEqual(await read(first),newer);
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS',fallback?'localStorage fallback':'IndexedDB','strict bool/duplicate merge/draft/export, malformed import, rollback, stale ordinary & flag-changing saves, compatible existing marker guard');
 }
}finally{await b?.close();server.close();}})().catch(e=>{console.error(e);process.exit(1)});
