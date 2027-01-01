const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { resolve, extname, sep } = require('node:path');
const root = require('./root.cjs');
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://localhost').pathname;
  const f = resolve(root,'.'+(path==='/'?'/index.html':path));
  if(!f.startsWith(root+sep)){res.writeHead(403);return res.end();}
  try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(f)]||'text/plain'});res.end(readFileSync(f));}
  catch{res.writeHead(404);res.end();}
});
const stamp='2026-01-01T00:00:00.000Z';
const name='Incline bench press (machine seat 4) '+ 'A'.repeat(160);
const fixture={exercises:[
 {id:'a',name,muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',secondaryMuscles:['Axlar','Triceps'],weightStepKg:1.25,note:'Seat 4, handle 2',favorite:true,order:1,createdAt:stamp},
 {id:'b',name:'Cable row',muscle:'Rygg',muscleRegion:'Lats',loadType:'external',secondaryMuscles:['Biceps'],weightStepKg:null,note:'Seat 8',order:2,createdAt:stamp},
 {id:'c',name:'Cable row (kopia)',muscle:'Rygg',createdAt:stamp},
 {id:'d',name:'Cable row (copy)',muscle:'Rygg',createdAt:stamp}
],workouts:[{id:'old-a',exerciseId:'a',templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets:[{weight:77.55,reps:8,rir:1,restSeconds:180}]}],
templates:[{id:'upper',name:'Upper A',exerciseIds:['a','b'],setCounts:{a:3,b:3},createdAt:stamp,updatedAt:stamp}]};

(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(!localStorage.getItem('exercise-copy-seed')){
    localStorage.setItem('exercise-copy-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
    localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   }
   window.ciAbortMain=false; window.ciAbortCount=0;
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
    const req=put.call(this,value,...args);
    if(window.ciAbortMain&&this.name==='meta'&&value?.k==='selected'){
     window.ciAbortMain=false;window.ciAbortCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
    }
    return req;
   };
  },{fixture,lang});
  const page=await ctx.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const click=async selector=>page.locator(selector).click();
  const route=async(h)=>{await page.evaluate(h=>location.hash=h,h);await page.locator('#exerciseView').waitFor();await page.waitForFunction(h=>location.hash===h,h);};
  const db=()=>page.evaluate(async()=>{
    const names=await indexedDB.databases(),name=names.find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;
    if(!name)throw Error('Missing local DB');
    const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const database=await req(indexedDB.open(name));
    try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');
      const [workouts,exercises,templates,selected]=await Promise.all([req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(tx.objectStore('meta').get('templates')),req(tx.objectStore('meta').get('selected'))]);
      return {workouts,exercises,templates,selected};
    }finally{database.close();}
  });
  const locale=n=>lang==='sv'?String(n).replace('.',','):String(n);
  const suffix=lang==='sv'?'kopia':'copy';
  const edit=async()=>{await click('#editExerciseBtn');await page.locator('#editExerciseDuplicate').waitFor();await page.waitForFunction(()=>document.activeElement?.id==='editExerciseHeading');};
  const duplicate=async()=>{await click('#editExerciseDuplicate');await page.locator('#editExerciseCopyHint').waitFor();assert.equal(await page.locator('#editExerciseDuplicate').isVisible(),false);assert.equal(await page.evaluate(()=>document.activeElement.id),'editExerciseHeading');};
  const field=page.locator('#editExerciseName');
  const sameOriginal=async(original)=>assert.deepEqual((await db()).exercises.find(e=>e.i==='a'),original,tag);
  await page.goto(base+'/#/exercise/a');await page.locator('#exerciseView').waitFor();
  const initial=await db(),original=initial.exercises.find(e=>e.i==='a');
  await edit();
  const bounds=await page.locator('#editExerciseDuplicate').boundingBox();
  assert.ok(bounds.width>=44&&bounds.height>=44,tag+' target '+JSON.stringify(bounds));
  assert.equal(await page.locator('#editExerciseDuplicate').innerText(),lang==='sv'?'Duplicera':'Duplicate');
  await duplicate();
  assert.ok((await field.inputValue()).endsWith(' ('+suffix+')'));
  assert.ok((await field.inputValue()).length<=200);
  assert.equal(await page.locator('#editExerciseWeightStep').inputValue(),locale(1.25));
  assert.equal(await page.locator('#editExerciseMuscleRegion').inputValue(),'Övre bröst');
  assert.equal(await page.locator('#editExerciseLoadType').inputValue(),'external');
  assert.equal(await page.locator('#editExerciseSecondaryMuscles input:checked').count(),2);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#editExerciseDialog').scrollWidth<=document.querySelector('#editExerciseDialog').clientWidth+1),tag+' horizontal overflow');
  await field.fill(name);await click('#editExerciseSave');assert.equal(await field.getAttribute('aria-invalid'),'true');
  await click('#editExerciseCancel');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
  assert.deepEqual(await db(),initial,tag+' cancel');
  await edit();await field.fill('Draft bench');await duplicate();assert.equal(await field.inputValue(),'Draft bench ('+suffix+')');
  await page.reload();await page.locator('#exerciseView').waitFor();assert.deepEqual(await db(),initial,tag+' reload before save');
  await edit();await duplicate();await field.fill('Independent copy');await page.evaluate(()=>window.ciAbortMain=true);await click('#editExerciseSave');
  await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#editExerciseSave').disabled);
  assert.ok(await page.locator('#editExerciseDialog').isVisible());assert.deepEqual(await db(),initial,tag+' failed save');
  await click('#editExerciseSave');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});await page.waitForFunction(()=>location.hash!=='#/exercise/a');
  let after=await db();const copied=after.exercises.find(e=>e.n==='Independent copy');assert.ok(copied);assert.notEqual(copied.i,'a');
  assert.deepEqual([copied.m,copied.g,copied.l,copied.h,copied.ws,copied.p],[original.m,original.g,original.l,original.h,original.ws,original.p]);assert.ok(!copied.f);
  await sameOriginal(original);assert.deepEqual(after.workouts,initial.workouts);assert.deepEqual(after.templates,initial.templates);assert.equal(after.selected.v,copied.i);
  await page.reload();await page.locator('#exerciseView').waitFor();await edit();assert.equal(await field.inputValue(),'Independent copy');await field.fill('Independent changed');await page.locator('#editExerciseWeightStep').fill(locale(0.5));await click('#editExerciseSave');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
  await sameOriginal(original);after=await db();assert.equal(after.exercises.find(e=>e.i===copied.i).ws,0.5);
  await route('#/exercise/b');await page.waitForFunction(()=>document.querySelector('#detailTitle')?.textContent.includes('Cable row'));await edit();await duplicate();assert.equal(await field.inputValue(),'Cable row ('+suffix+' 2)');
  assert.equal(await page.locator('#editExerciseWeightStep').inputValue(),'');await click('#editExerciseSave');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});await page.waitForFunction(()=>location.hash!=='#/exercise/b');
  after=await db();const second=after.exercises.find(e=>e.n==='Cable row ('+suffix+' 2)');assert.equal(second.ws,null);assert.equal(second.p,'Seat 8');
  assert.deepEqual(after.workouts,initial.workouts);assert.deepEqual(after.templates,initial.templates);
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('Exercise duplicate:',tag,'OK');
 }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
