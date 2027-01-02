const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { resolve, extname, sep } = require('node:path');
const root = process.env.GYMLOGG_TEST_CHECKOUT ? resolve(process.env.GYMLOGG_TEST_CHECKOUT) : require('./root.cjs');
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://localhost').pathname;
  const f = resolve(root,'.'+(path==='/'?'/index.html':path));
  if(!f.startsWith(root+sep)){res.writeHead(403);return res.end();}
  try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(f)]||'text/plain'});res.end(readFileSync(f));}
  catch{res.writeHead(404);res.end();}
});
const stamp='2026-01-01T00:00:00.000Z';
const exercises=[['a','Incline bench press (long user-defined machine setup)','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
exercises[0].note='Seat 4 · neutral grip';
const sets=[{weight:77.5,reps:8,rir:1,restSeconds:180},{weight:77.5,reps:7,rir:0},{weight:77.5,reps:6}];
const fixture={exercises,workouts:exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),templates:[{id:'upper',name:'Upper A – long gym workout template name',exerciseIds:exercises.map(e=>e.id),setCounts:{a:3,b:3,c:3},createdAt:stamp,updatedAt:stamp}]};

(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  if (process.env.GYMLOGG_DRAFT_TEST_ONLY && process.env.GYMLOGG_DRAFT_TEST_ONLY!==tag) continue;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(!localStorage.getItem('draft-recovery-seed')){
    localStorage.setItem('draft-recovery-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
    localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   }
   window.ciAbortMain=false;window.ciAbortCount=0;window.ciFailRaw=false;window.ciRawFailureCount=0;window.ciFailCleanupFor='';window.ciCleanupFailureCount=0;
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
    const req=put.call(this,value,...args);
    if(window.ciAbortMain&&this.name==='meta'&&value?.k==='selected'){
     window.ciAbortMain=false;window.ciAbortCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
    }return req;
   };
   const setItem=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){
    if(String(key).includes('gymlogg-quicklog-drafts-v1')){
      if(window.ciFailRaw){window.ciRawFailureCount++;throw new DOMException('Injected storage failure','QuotaExceededError');}
      const id=window.ciFailCleanupFor;
      if(id&&JSON.parse(this.getItem(key)||'null')?.drafts?.some(d=>d.exerciseId===id)&&!JSON.parse(value)?.drafts?.some(d=>d.exerciseId===id)){
        window.ciCleanupFailureCount++;window.ciFailCleanupFor='';throw new DOMException('Injected draft cleanup failure','QuotaExceededError');
      }
    }
    return setItem.call(this,key,value);
   };
  },{fixture,lang});
  let accept=true;const errors=[],dialogs=[];
  const prep=async()=>{
    const page=await ctx.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
    page.on('dialog',d=>{dialogs.push(d.message());return accept?d.accept():d.dismiss();});
    await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
    return page;
  };
  const page=await prep(),dlg=page.locator('#quickLogDialog'),rows=dlg.locator('.set-row');
  const db=(p=page)=>p.evaluate(async()=>{
    const names=await indexedDB.databases(),name=names.find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;
    if(!name)throw Error('Missing local DB');
    const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const database=await req(indexedDB.open(name));
    try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');
      const [meta,workouts,exercises,templates]=await Promise.all([req(tx.objectStore('meta').get('activeTemplateSession')),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(tx.objectStore('meta').get('templates'))]);
      return {session:meta?.v??null,workouts,exercises,templates};
    }finally{database.close();}
  });
  const open=async(id,p=page)=>{
    const dialog=p.locator('#quickLogDialog'),title=p.locator('#quickLogTitle');
    if(!await dialog.isVisible())await p.locator('[data-template-log-id='+id+']').click();
    await dialog.locator('.set-row').first().waitFor();
    assert.equal(await dialog.locator('.set-check,#quickLogSetCount').count(),0,tag+' no set checklist');
    assert.equal(await title.textContent(),exercises.find(e=>e.id===id).name,tag);
  };
  const start=async()=>{await page.locator('[data-start-template-id=upper]').click();await page.locator('#templateRunView').waitFor();await open('a');};
  const reload=async(id)=>{await page.reload();await page.locator('#templateRunView').waitFor();await open(id);};
  const click=async selector=>page.locator(selector).click();
  const escape=async()=>{await page.keyboard.press('Escape');await dlg.waitFor({state:'hidden'});};
  const advance=async(id)=>{await click('#quickLogSave');await page.waitForFunction(name=>document.querySelector('#quickLogTitle')?.textContent===name,exercises.find(e=>e.id===id).name);};
  const assertHistory=async(baseState)=>{const actual=await db();assert.deepEqual(actual.workouts,baseState.workouts,tag+' history unchanged');assert.deepEqual(actual.exercises,baseState.exercises,tag+' exercise notes unchanged');assert.deepEqual(actual.templates,baseState.templates,tag+' templates unchanged');};
  const revealAdvanced=async()=>{
    if(await dlg.locator('#quickLogAdvanced').getAttribute('open')===null)await dlg.locator('#quickLogAdvanced summary').click();
  };
  const revealRest=async(row)=>{
    if(await row.locator('.set-options-toggle').getAttribute('aria-expanded')!=='true')await row.locator('.set-options-toggle').click();
    if(await row.locator('.set-rest-details').getAttribute('open')===null)await row.locator('.set-rest-details summary').click();
  };
  await page.goto(base+'/#/templates');await start();
  const initial=await db();assert.equal(initial.workouts.length,3);assert.equal(initial.session.draftWorkouts.length,0);
  assert.equal(await rows.count(),3);
  assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)),tag+' unexpected keyboard focus');
  const first=rows.first(),second=rows.nth(1);
  // Raw recovery keeps a partially typed input exactly as entered, and
  // the populated set's explicit RIR 0, actual rest, and both note types.
  await first.locator('.weight').fill(lang==='sv'?'77,55':'77.55');await first.locator('.reps').fill('11');
  await first.locator('.set-rir').selectOption('0');await revealRest(first);await first.locator('.set-rest-seconds').fill('137');
  await second.locator('.weight').fill('8,');await second.locator('.reps').fill('');
  await revealAdvanced();await dlg.locator('#quickLogNote').fill('raw note, not saved yet');await dlg.locator('#quickLogExerciseNote').fill('Seat 5 · no permanent change yet');
  await assertHistory(initial);assert.equal((await db()).session.draftWorkouts.length,0);
  // Undo must persist restored row order and values, not just its visible state.
  await revealRest(first);await first.locator('.remove-set-btn').click();assert.equal(await rows.count(),2);
  await page.locator('#toastActionBtn').click();assert.equal(await rows.count(),3);
  // A v163 raw editor snapshot may still contain obsolete checked flags.
  // Restoring it after upgrade must keep actual inputs, not the checklist.
  await page.evaluate(()=>{
    const key='gymlogg-quicklog-drafts-v1',value=JSON.parse(localStorage.getItem(key));
    const a=value.drafts.find(entry=>entry.exerciseId==='a');
    a.form.rows.forEach((row,index)=>row.checked=index===0);localStorage.setItem(key,JSON.stringify(value));
  });
  await reload('a');
  assert.equal(await rows.count(),3);
  assert.equal(await first.locator('.weight').inputValue(),lang==='sv'?'77,55':'77.55');assert.equal(await first.locator('.reps').inputValue(),'11');
  assert.equal(await first.locator('.set-rir').inputValue(),'0');assert.equal(await first.locator('.set-rest-seconds').inputValue(),'137');
  assert.equal(await second.locator('.weight').inputValue(),'8,');assert.equal(await second.locator('.reps').inputValue(),'');
  assert.equal(await dlg.locator('#quickLogNote').inputValue(),'raw note, not saved yet');assert.equal(await dlg.locator('#quickLogExerciseNote').inputValue(),'Seat 5 · no permanent change yet');
  assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)),tag+' restored edit keyboard focus');
  await dlg.locator('#quickLogDraftStatus').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#quickLogDialog').scrollWidth<=document.querySelector('#quickLogDialog').clientWidth+1),tag+' horizontal overflow');
  // Browser navigation preserves the raw draft without turning it into history.
  await page.evaluate(()=>location.hash='#/categories');await page.locator('#categoriesView').waitFor();
  await dlg.waitFor({state:'hidden'});
  await page.evaluate(()=>location.hash='#/templates/upper/run');await page.locator('#templateRunView').waitFor();
  await open('a');assert.equal(await second.locator('.weight').inputValue(),'8,');
  // Escape preserves the raw draft; Finish is not a silent commit of it.
  await escape();await click('#templateFinishBtn');await dlg.waitFor();await open('a');
  assert.equal(await first.locator('.reps').inputValue(),'11');await assertHistory(initial);assert.equal((await db()).session.draftWorkouts.length,0);
  // Invalid fields and partially filled rows cannot be staged. Fix the invalid
  // first set, verify partial second still blocks Save, then explicitly clear it.
  await first.locator('.weight').fill('invalid');await click('#quickLogSave');
  assert.ok(await dlg.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);
  await first.locator('.weight').fill(lang==='sv'?'77,55':'77.55');
  await click('#quickLogSave');assert.ok(await dlg.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);
  await second.locator('.weight').fill('');
  // Local transaction failure remains recoverable and retry is idempotent.
  await page.evaluate(()=>window.ciAbortMain=true);await click('#quickLogSave');
  await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#quickLogSave').disabled);
  assert.ok(await dlg.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);await assertHistory(initial);
  await reload('a');assert.equal(await first.locator('.reps').inputValue(),'11');
  await advance('b');const staged=await db();await assertHistory(initial);
  assert.equal(staged.session.draftWorkouts.length,1);const draft=staged.session.draftWorkouts[0];
  assert.deepEqual(draft.sets,[{reps:11,weight:77.55,rir:0,restSeconds:137},{reps:6,weight:77.5}]);assert.equal(draft.note,'raw note, not saved yet');assert.equal(draft.exerciseNote,'Seat 5 · no permanent change yet');
  // An identical effective-set save is still a new generation. Losing
  // post-commit cache cleanup must not resurrect an omitted empty row.
  await click('#quickLogCancel');await dlg.waitFor({state:'hidden'});await open('a');
  assert.equal(await rows.count(),2);
  await click('#quickAddSetBtn');assert.equal(await rows.count(),3);
  await rows.nth(2).locator('.reps').fill('');await rows.nth(2).locator('.weight').fill('');
  await page.evaluate(()=>window.ciFailCleanupFor='a');await advance('b');
  assert.equal(await page.evaluate(()=>window.ciCleanupFailureCount),1,tag+' cleanup failure exercised');
  await escape();await reload('a');assert.equal(await rows.count(),2,tag+' obsolete empty raw row revived');
  assert.deepEqual((await db()).session.draftWorkouts,staged.session.draftWorkouts,tag+' identical stage changed contents');
  await click('#quickLogCancel');await dlg.waitFor({state:'hidden'});await open('b');
  // A raw storage failure must never masquerade as durable. Later successful edits recover.
  await page.evaluate(()=>window.ciFailRaw=true);await first.locator('.reps').fill('16');await page.waitForFunction(()=>window.ciRawFailureCount>0);
  assert.match(await dlg.locator('#quickLogDraftStatus').innerText(),/inte|kunde|failed|not|could|error/i,tag+' raw-write failure feedback');
  await page.keyboard.press('Escape');assert.ok(await dlg.isVisible(),tag+' failed draft write silently closed editor');
  assert.equal(await first.locator('.reps').inputValue(),'16');
  await page.evaluate(()=>window.ciFailRaw=false);await first.locator('.reps').fill('17');
  await reload('b');assert.equal(await first.locator('.reps').inputValue(),'17');
  // Explicit discard protects by confirmation; declining keeps the editor, accepting removes only B.
  const dialogCount=dialogs.length;accept=false;await click('#quickLogCancel');accept=true;
  assert.ok(dialogs.length>dialogCount,tag+' discard confirmation');assert.ok(await dlg.isVisible());assert.equal(await first.locator('.reps').inputValue(),'17');
  await click('#quickLogCancel');await dlg.waitFor({state:'hidden'});await open('b');assert.notEqual(await first.locator('.reps').inputValue(),'17');
  await click('#quickLogCancel');await dlg.waitFor({state:'hidden'});
  assert.deepEqual((await db()).session.draftWorkouts,staged.session.draftWorkouts,tag+' only current discarded');
  // Stage B, then inject failure during final commit: no history or permanent note writes, and retry once.
  await open('b');await first.locator('.reps').fill('13');await advance('c');
  await click('#quickLogCancel');await dlg.waitFor({state:'hidden'});const prefinish=await db();
  assert.equal(prefinish.session.draftWorkouts.length,2);
  await page.evaluate(()=>{window.ciAbortCount=0;window.ciAbortMain=true;});await click('#templateFinishBtn');
  await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#templateFinishBtn').disabled);
  assert.deepEqual(await db(),prefinish,tag+' failed final rolled back');
  await page.locator('#templateFinishBtn').evaluate(btn=>{btn.click();btn.click();});
  await page.locator('#templatesView').waitFor();const finished=await db();assert.equal(finished.session,null);
  assert.equal(finished.workouts.length,5);const fresh=finished.workouts.filter(w=>w.d==='2027-01-01');
  assert.equal(fresh.length,2);assert.deepEqual(fresh.find(w=>w.x==='a').s,[[11,77.55,0,137],[6,77.5]]);
  assert.deepEqual(fresh.find(w=>w.x==='b').s,[[13,77.5],[7,77.5],[6,77.5]]);
  assert.equal(finished.exercises.find(e=>e.i==='a').p,'Seat 5 · no permanent change yet');
  assert.deepEqual(finished.workouts.filter(w=>w.d!=='2027-01-01'),initial.workouts);
  // Another pass is cancelled, including raw data; neither previous history nor notes change.
  await start();await first.locator('.reps').fill('29');await escape();
  const beforeCancel=await db();
  await page.evaluate(()=>{window.ciAbortCount=0;window.ciAbortMain=true;});await click('#templateCancelBtn');
  await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#templateCancelBtn').disabled);
  assert.deepEqual(await db(),beforeCancel,tag+' failed cancel rolled back');
  await reload('a');assert.equal(await first.locator('.reps').inputValue(),'29');await escape();
  await click('#templateCancelBtn');await page.locator('#templatesView').waitFor();let cancelled=await db();
  assert.equal(cancelled.session,null);assert.deepEqual(cancelled.workouts,finished.workouts);assert.deepEqual(cancelled.exercises,finished.exercises);
  await start();assert.notEqual(await first.locator('.reps').inputValue(),'29');
  // Cross-tab: a second editor commits a newer raw draft; the stale editor
  // cannot overwrite or stage it, and cancellation cannot resurrect the session.
  await first.locator('.reps').fill('31');
  const other=await prep(),otherDlg=other.locator('#quickLogDialog'),otherFirst=otherDlg.locator('.set-row').first();
  await other.goto(base+'/#/templates/upper/run');await other.locator('#templateRunView').waitFor();await open('a',other);
  assert.equal(await otherFirst.locator('.reps').inputValue(),'31');
  await otherFirst.locator('.reps').fill('37');
  // Confirm the newer editor actually reports a durable write before asking
  // the stale editor to contend. A rejected B write must not be a false pass.
  await otherDlg.locator('#quickLogDraftStatus[data-state=saved]').waitFor();
  assert.ok(await other.evaluate(()=>JSON.parse(localStorage.getItem('gymlogg-quicklog-drafts-v1')).drafts.some(entry=>entry.exerciseId==='a'&&entry.form.rows[0].reps==='37')));
  if(await dlg.isVisible()){
    if(await first.locator('.reps').isEnabled())await first.locator('.reps').fill('35');
    if(await dlg.locator('#quickLogSave').isEnabled())await dlg.locator('#quickLogSave').click();
  }
  await page.waitForTimeout(100);
  assert.equal((await db(other)).session.draftWorkouts.length,0,tag+' stale tab staged a workout');
  await other.reload();await other.locator('#templateRunView').waitFor();await open('a',other);
  assert.equal(await otherFirst.locator('.reps').inputValue(),'37',tag+' newer raw value overwritten');
  // Each other populated prefill must survive too, not only the edited row.
  const expectedSets=await otherDlg.locator('.set-row').evaluateAll(rows=>rows.map(row=>({reps:row.querySelector('.reps').value,weight:row.querySelector('.weight').value})).filter(row=>row.reps||row.weight).map(row=>({reps:Number(row.reps),weight:Number(row.weight.replace(',','.'))})));
  assert.equal(expectedSets[0].reps,37);assert.ok(expectedSets.length>1);
  await otherDlg.locator('#quickLogSave').click();
  await other.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent==='Lat pulldown');
  assert.deepEqual((await db(other)).session.draftWorkouts[0].sets,expectedSets,tag+' latest raw draft and all populated prefills staged');
  await other.keyboard.press('Escape');await otherDlg.waitFor({state:'hidden'});
  await other.locator('#templateCancelBtn').click();await other.locator('#templatesView').waitFor();
  assert.equal((await db(other)).session,null);
  if(await dlg.isVisible())await dlg.locator('#quickLogSave').click();else if(await page.locator('#templateFinishBtn').isVisible())await click('#templateFinishBtn');
  // Let any queued IDB operations complete before checking shared state.
  await page.waitForTimeout(200);assert.equal((await db(other)).session,null,tag+' stale tab resurrected cancelled session');
  assert.deepEqual((await db(other)).workouts,finished.workouts,tag+' stale tab wrote history');
  await other.close();
  // Same origin, another local profile: create an identical synthetic active session
  // with the same IDs to catch caches that are keyed by session only, not profile.
  if(lang==='sv'&&width===390){
    await page.reload();await page.goto(base+'/#/templates');await page.locator('#templatesView').waitFor();
    await start();await first.locator('.reps').fill('42');
    const active=(await db()).session;
    const profileSeed={...fixture,activeTemplateSession:active};
    await page.evaluate(seed=>{
      localStorage.setItem('gymlogg-data-owner-v1',JSON.stringify({id:'owner-fixture',email:'owner@example.invalid'}));
      localStorage.setItem('gymlogg-v1@guest',JSON.stringify(seed));
    },profileSeed);
    await page.reload();await page.locator('#templateRunView').waitFor();await open('a');
    assert.notEqual(await first.locator('.reps').inputValue(),'42','raw draft leaked to isolated guest profile');
    await first.locator('.reps').fill('43');
    await page.evaluate(()=>localStorage.removeItem('gymlogg-data-owner-v1'));
    await page.reload();await page.locator('#templateRunView').waitFor();await open('a');
    assert.equal(await first.locator('.reps').inputValue(),'42','isolated guest draft overwrote primary draft');
  }
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS',tag,'raw draft restoration, validation, discard, storage rollback/retry, final idempotence, stale tab');
 }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
