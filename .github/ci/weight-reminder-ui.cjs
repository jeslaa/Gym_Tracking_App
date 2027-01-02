'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const root=require('./root.cjs');
const server=createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
 if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
 try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}
});
async function waitFor(fn,desc,timeout=12000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,60));}throw Error('Timed out: '+desc);}
const stamp='2026-01-01T00:00:00.000Z';
const exercises=[['a','Long incline bench press setup','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
const row=(weight,reps)=>({weight,reps});
const workout=(id,exerciseId,date,sets,flag,templateId='upper')=>({id,exerciseId,date,sets,loadType:'external',...(templateId?{templateId,templateName:templateId}:{}),...(flag===undefined?{}:{increaseWeightNext:flag})});
const fixture={exercises,workouts:[
 workout('old-a','a','2026-12-20',[row(45,8)],true),
 workout('latest-a','a','2026-12-28',[row(48.5,8),row(48.5,7)],undefined),
 workout('latest-b','b','2026-12-29',[row(42.5,7),row(42.5,6)],true,'lower'),
 workout('latest-c','c','2026-12-28',[row(80,8),row(80,7)],false)
],templates:[{id:'upper',name:'Upper A',exerciseIds:['a','b','c'],setCounts:{a:2,b:2,c:2},createdAt:stamp,updatedAt:stamp},{id:'lower',name:'Upper B',exerciseIds:['b'],setCounts:{b:2},createdAt:stamp,updatedAt:stamp}]};
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;if(process.env.GYMLOGG_REMINDER_TEST_ONLY&&process.env.GYMLOGG_REMINDER_TEST_ONLY!==tag)continue;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm',acceptDownloads:true});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(!localStorage.getItem('reminder-seed')){
    localStorage.setItem('reminder-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
    localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   }
   window.ciAbortMain=false;window.ciAbortCount=0;const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
    const req=put.call(this,value,...args);
    if(window.ciAbortMain&&this.name==='meta'&&value?.k==='selected'){
     window.ciAbortMain=false;window.ciAbortCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
    }return req;
   };
  },{fixture,lang});
  const page=await ctx.newPage(),errors=[];page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  const l=s=>page.locator(s),click=async s=>l(s).click(),quick=l('#quickLogDialog'),rows=quick.locator('.set-row');
  const flag=l('#quickLogIncreaseWeightNext'),reminder=l('#quickLogWeightReminder');
  const message=lang==='sv'?'Du markerade förra passet: Öka vikten':'You marked last workout: Increase weight';
  const date=async day=>page.clock.setFixedTime(new Date('2027-01-0'+day+'T12:00:00+01:00'));
  const route=async(h,selector)=>{await page.evaluate(h=>location.hash=h,h);await l(selector).waitFor();};
  const db=()=>page.evaluate(async()=>{
    const name=(await indexedDB.databases()).find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;
    if(!name)throw Error('Missing local DB');
    const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const database=await req(indexedDB.open(name));
    try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');
      const [meta,workouts,exercises,templates]=await Promise.all([req(tx.objectStore('meta').get('activeTemplateSession')),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(tx.objectStore('meta').get('templates'))]);
      return {session:meta?.v??null,workouts,exercises,templates};
    }finally{database.close();}
  });
  const raw=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('gymlogg-quicklog-drafts-v1')||'null'));
  const assertStable=async(expected)=>{const actual=await db();assert.deepEqual(actual.workouts,expected.workouts,tag+' history unchanged');assert.deepEqual(actual.exercises,expected.exercises,tag+' exercise data unchanged');assert.deepEqual(actual.templates,expected.templates,tag+' templates unchanged');};
  const start=async()=>{await route('#/templates','#templatesView');await click('[data-start-template-id=upper]');await l('#templateRunView').waitFor();};
  const close=async()=>{if(await quick.isVisible()){await page.keyboard.press('Escape');await quick.waitFor({state:'hidden'});}};
  const open=async id=>{if(!await quick.isVisible())await click('[data-template-log-id='+id+']');await rows.first().waitFor();assert.equal(await l('#quickLogTitle').textContent(),exercises.find(e=>e.id===id).name);await flag.waitFor();};
  const stage=async id=>{await click('#quickLogSave');if(id)await page.waitForFunction(name=>document.querySelector('#quickLogTitle')?.textContent===name,exercises.find(e=>e.id===id).name);else await quick.waitFor({state:'hidden'});};
  const finish=async()=>{await click('#templateFinishBtn');await l('#templatesView').waitFor();};
  const reloadOpen=async id=>{await page.reload();await l('#templateRunView').waitFor();await open(id);};
  const inspect=async(state,checked=false,prefill=null)=>{
   assert.equal(await flag.isChecked(),checked,tag+' flag');
   if(state){await reminder.waitFor();assert.equal((await reminder.innerText()).trim(),message,tag+' reminder text');}else assert.equal(await reminder.isVisible(),false,tag+' no stale reminder');
   if(prefill!==null)assert.equal(Number((await rows.first().locator('.weight').inputValue()).replace(',','.')),prefill,tag+' no automatic weight change');
   assert.equal(await quick.locator('.set-check,#quickLogSetCount').count(),0,tag+' no old set checks');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#quickLogDialog').scrollWidth<=document.querySelector('#quickLogDialog').clientWidth+1),tag+' overflow');
   assert.ok(await flag.evaluate(e=>document.querySelector('#quickLogSets').compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING),tag+' checkbox below sets');
  };
  const remove=async id=>{await click('#templateAddSwapExerciseBtn');await click('[data-template-session-mode=remove]');await l('#templateSessionRemoveTarget').selectOption(id);await click('#templateSessionSave');await l('#templateSessionExerciseDialog').waitFor({state:'hidden'});await l('[data-template-log-id='+id+']').waitFor({state:'detached'});};
  // An older true flag cannot override the latest prior record lacking it.
  await date(1);await page.goto(base+'/#/templates');await start();await open('a');
  const initial=await db();assert.equal(initial.workouts.length,4);assert.equal(initial.workouts.find(w=>w.i==='old-a').wn,true);assert.equal(initial.workouts.find(w=>w.i==='latest-a').wn,undefined);
  await inspect(false,false,48.5);assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)),tag+' no keyboard on open');
  // Changing only the new checkbox is a local raw draft, not a save. It
  // survives reload and does not start, reset, or otherwise control the clock.
  assert.equal(await l('#quickLogClockToggle').getAttribute('aria-pressed'),'false');await flag.check();
  assert.equal(await l('#quickLogClockToggle').getAttribute('aria-pressed'),'false');
  assert.equal((await raw()).drafts.find(x=>x.exerciseId==='a').form.increaseWeightNext,true);
  await assertStable(initial);await reloadOpen('a');await inspect(false,true,48.5);
  await stage('b');assert.equal((await db()).session.draftWorkouts.find(x=>x.exerciseId==='a').increaseWeightNext,true);
  // A prior actual flag from another template is still useful as a reminder;
  // it is not copied into the next new checkbox or a higher weight.
  await inspect(true,false,42.5);
  await close();await click('#templateCancelBtn');await l('#templatesView').waitFor();assert.equal((await db()).session,null);await assertStable(initial);
  // Reopen after cancelling: the discarded marker cannot affect new logging.
  await start();await open('a');await inspect(false,false,48.5);await flag.check();
  if(width===390){
   await rows.first().locator('.reps').fill('0');await click('#quickLogSave');assert.ok(await quick.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);assert.equal(await flag.isChecked(),true);
   await rows.first().locator('.reps').fill('8');await page.evaluate(()=>window.ciAbortMain=true);await click('#quickLogSave');
   await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#quickLogSave').disabled);assert.ok(await quick.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);await assertStable(initial);
   await reloadOpen('a');await inspect(false,true,48.5);
  }
  await stage('b');await inspect(true,false,42.5);await flag.check();await stage('c');
  assert.equal((await db()).session.draftWorkouts.find(x=>x.exerciseId==='b').increaseWeightNext,true);
  await inspect(false);await flag.check();await close();
  assert.equal((await raw()).drafts.find(x=>x.exerciseId==='c').form.increaseWeightNext,true);
  // Both staged and raw removals affect this workout only. An earlier
  // committed marker on B survives; C's unsaved flag cannot be published.
  await remove('c');await remove('b');await assertStable(initial);
  assert.deepEqual((await db()).session.draftWorkouts.map(x=>x.exerciseId),['a']);
  await page.reload();await l('#templateRunView').waitFor();await open('a');await inspect(false,true,48.5);await close();
  if(width===390){
   const before=await db();await page.evaluate(()=>{window.ciAbortCount=0;window.ciAbortMain=true;});await click('#templateFinishBtn');
   await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#templateFinishBtn').disabled);assert.deepEqual(await db(),before,tag+' final failure rollback');
  }
  await finish();const finished=await db(),fresh=finished.workouts.filter(w=>w.d==='2027-01-01');
  assert.equal(finished.session,null);assert.equal(fresh.length,1);assert.equal(fresh[0].x,'a');assert.equal(fresh[0].wn,true);assert.deepEqual(fresh[0].s,[[8,48.5],[7,48.5]]);
  assert.deepEqual(finished.workouts.filter(w=>w.d!=='2027-01-01'),initial.workouts);assert.deepEqual(finished.exercises,initial.exercises);assert.deepEqual(finished.templates,initial.templates);
  // Future actual exercise: reminder appears but the new box is false.
  // Saving without ticking it records explicit false and ends the reminder.
  await date(2);await start();await open('a');await inspect(true,false,48.5);
  if(width===390){const toggle=l('#quickLogClockToggle');await toggle.click();assert.equal(await toggle.getAttribute('aria-pressed'),'true');await toggle.click();assert.equal(await toggle.getAttribute('aria-pressed'),'false');}
  await stage('b');await inspect(true,false,42.5);await close();await finish();
  const day2=(await db()).workouts.find(w=>w.x==='a'&&w.d==='2027-01-02');assert.equal(day2.wn,false);assert.deepEqual(day2.s,[[8,48.5],[7,48.5]]);
  // The actual exercise detail's logging form has the same behavior.
  await date(3);await route('#/exercise/a','#exerciseView');if(await l('#logToggle').getAttribute('aria-expanded')!=='true')await click('#logToggle');
  await l('#logIncreaseWeightNext').waitFor();assert.equal(await l('#logIncreaseWeightNext').isChecked(),false);assert.equal(await l('#logWeightReminder').isVisible(),false);
  assert.equal(Number((await l('#setsContainer .weight').first().inputValue()).replace(',','.')),48.5);
  await l('#logIncreaseWeightNext').check();await click('#saveWorkoutBtn');
  await waitFor(async()=> (await db()).workouts.some(w=>w.x==='a'&&w.d==='2027-01-03'),'detail save');
  let direct=(await db()).workouts.find(w=>w.x==='a'&&w.d==='2027-01-03');assert.equal(direct.wn,true);assert.deepEqual(direct.s,[[8,48.5],[7,48.5]]);
  // Longer history/date correction and JSON export/import case only once per
  // language to keep the suite bounded while testing all eight widths above.
  if(width===390){
   await date(4);await page.reload();await l('#exerciseView').waitFor();if(await l('#logToggle').getAttribute('aria-expanded')!=='true')await click('#logToggle');
   assert.equal((await l('#logWeightReminder').innerText()).trim(),message);assert.equal(await l('#logIncreaseWeightNext').isChecked(),false);
   await l('#workoutDate').fill('2027-01-03');assert.equal(await l('#logIncreaseWeightNext').isChecked(),true,tag+' same-date editing own true flag');
   await l('#workoutDate').fill('2026-12-28');assert.equal(await l('#logIncreaseWeightNext').isChecked(),false,tag+' legacy date checkbox false');
   // Editing history is not another training attempt. Preserve the own flag,
   // and do not display the last-workout banner inside the history editor.
   if(await l('#historyToggle').getAttribute('aria-expanded')!=='true')await click('#historyToggle');
   const edit=l('[data-edit-workout-id="'+direct.i+'"]');const entry=edit.locator('xpath=ancestor::details').first();if(!await entry.evaluate(e=>e.open))await entry.locator('summary').click();
   await edit.click();await l('#editWorkoutDialog').waitFor();assert.equal(await l('#editWorkoutIncreaseWeightNext').isChecked(),true);
   assert.equal(await l('#editWorkoutDialog #logWeightReminder,#editWorkoutDialog #quickLogWeightReminder').count(),0);
   await l('#editWorkoutIncreaseWeightNext').uncheck();await click('#editWorkoutSave');await l('#editWorkoutDialog').waitFor({state:'hidden'});
   assert.equal((await db()).workouts.find(w=>w.i===direct.i).wn,false);
   await route('#/account','#accountView');const dl=page.waitForEvent('download');await click('#exportBtn');const exported=JSON.parse(readFileSync(await(await dl).path(),'utf8'));
   assert.equal(exported.workouts.find(w=>w.id===fresh[0].i).increaseWeightNext,true);
   assert.equal(exported.workouts.find(w=>w.id===direct.i).increaseWeightNext,false);
   assert.equal(exported.workouts.find(w=>w.id==='latest-a').increaseWeightNext,undefined);
   // Exact export/import must preserve true, false and absent metadata.
   const beforeImport=await db(),updated=structuredClone(exported);
   updated.workouts.find(w=>w.id===fresh[0].i).increaseWeightNext=false;
   updated.workouts.find(w=>w.id===direct.i).increaseWeightNext=true;
   const importFile=async data=>l('#importInput').setInputFiles({name:'training.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
   await importFile(updated);
   await waitFor(async()=>{const d=await db();return d.workouts.find(w=>w.i===fresh[0].i).wn===false&&d.workouts.find(w=>w.i===direct.i).wn===true;},'authored reminder import');
   await importFile(exported);
   await waitFor(async()=>{const d=await db();return d.workouts.find(w=>w.i===fresh[0].i).wn===true&&d.workouts.find(w=>w.i===direct.i).wn===false;},'original reminder import');
   await page.reload();await l('#accountView').waitFor();assert.deepEqual((await db()).workouts,beforeImport.workouts);
  }
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS',tag,'weight reminder user intent only, latest prior scope, draft/cancel/removal/final, clear without marking, actual detail logging and layout');
 }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
