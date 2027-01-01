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
const exercises=[['a','Incline bench press (long user-defined machine setup)','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben'],['d','Cable curl','Biceps']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
exercises[0].note='Seat 4 · neutral grip';
const sets=[{weight:77.5,reps:8,rir:1,restSeconds:180},{weight:77.5,reps:7,rir:0},{weight:77.5,reps:6}];
const fixture={exercises,workouts:exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),templates:[{id:'upper',name:'Upper A – long gym workout template name',exerciseIds:exercises.map(e=>e.id),setCounts:{a:3,b:3,c:3,d:3},createdAt:stamp,updatedAt:stamp}]};

(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(localStorage.getItem('completed-seed'))return;
   localStorage.setItem('completed-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
   localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
  },{fixture,lang});
  const page=await ctx.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  const dlg=page.locator('#quickLogDialog'),rows=dlg.locator('.set-row');
  const db=()=>page.evaluate(async()=>{
    const names=await indexedDB.databases(),name=names.find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;
    if(!name)throw Error('Missing local DB');
    const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const database=await req(indexedDB.open(name));
    try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');
      const [meta,workouts,exercises]=await Promise.all([req(tx.objectStore('meta').get('activeTemplateSession')),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll())]);
      return {session:meta?.v??null,workouts,exercises};
    }finally{database.close();}
  });
  const marked=()=>rows.locator('.set-check[aria-pressed=true]').count();
  const openA=async()=>{await page.locator('[data-template-log-id=a]').click();await rows.first().waitFor();};
  const next=async()=>{await dlg.locator('#quickLogSave').click();await page.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent.includes('Lat pulldown'));await dlg.locator('#quickLogCancel').click();await dlg.waitFor({state:'hidden'});};
  const count=async n=>assert.equal(await marked(),n,tag+' count');
  await page.goto(base+'/#/templates');await page.locator('[data-start-template-id=upper]').click();await openA();
  const initial=await db();assert.equal(initial.workouts.length,4);assert.equal(initial.session.draftWorkouts.length,0);
  assert.equal(await rows.count(),3);await count(0);
  assert.match(await dlg.locator('#quickLogNotePreview').innerText(),/Seat 4/);
  assert.equal(await dlg.locator('#quickLogAdvanced').getAttribute('open'),null);
  assert.equal(await rows.first().locator('.set-rir').inputValue(),'');
  assert.match(await rows.first().locator('.set-reference').innerText(),/RIR\s1/);
  // No completed sets: a submit cannot silently stage any prefilled rows.
  await dlg.locator('#quickLogSave').click();assert.ok(await dlg.isVisible());
  assert.match(await page.locator('#toastMessage').innerText(),/Markera minst ett|Mark at least one/);
  assert.equal((await db()).session.draftWorkouts.length,0);
  // Invalid check cannot mark a set. A deliberately invalid unchecked row never blocks saving.
  await rows.first().locator('.reps').fill('0');await rows.first().locator('.set-check').click();await count(0);
  await dlg.locator('#quickLogAdvanced summary').click();
  await dlg.locator('#quickLogNote').fill('Actual workout comment');
  await dlg.locator('#quickLogExerciseNote').fill('Seat 5 · neutral grip');
  assert.match(await dlg.locator('#quickLogNotePreview').innerText(),/Seat 5/);
  await dlg.locator('#quickLogAdvanced summary').click();
  await rows.first().locator('.reps').fill('9');await rows.first().locator('.set-rir').selectOption('0');
  await rows.first().locator('.set-options-toggle').click();await rows.first().locator('.set-rest-details summary').click();await rows.first().locator('.set-rest-seconds').fill('123');
  await rows.first().locator('.set-check').click();await count(1);
  // Checking is not a history write. Invalid checked edits fail on save.
  await rows.first().locator('.weight').fill('invalid');await dlg.locator('#quickLogSave').click();assert.ok(await dlg.isVisible());assert.equal((await db()).session.draftWorkouts.length,0);
  await rows.first().locator('.weight').fill(lang==='sv'?'77,5':'77.5');await rows.nth(1).locator('.reps').fill('0');
  // Removing and undoing a completed row restores its check and values.
  await rows.first().locator('.remove-set-btn').click();await count(0);
  await page.locator('#toastActionBtn').click();await count(1);
  assert.equal(await rows.first().locator('.reps').inputValue(),'9');
  assert.equal(await rows.first().locator('.set-rest-seconds').inputValue(),'123');
  // Newly added prefilled rows are not marked.
  await dlg.locator('#quickAddSetBtn').click();assert.equal(await rows.count(),4);await count(1);
  await next();
  const staged=await db();
  assert.deepEqual(staged.workouts,initial.workouts,tag+' history unchanged until finish');
  assert.deepEqual(staged.session.draftWorkouts[0].sets,[{reps:9,weight:77.5,rir:0,restSeconds:123}]);
  assert.equal(staged.session.draftWorkouts[0].note,'Actual workout comment');
  assert.equal(staged.session.draftWorkouts[0].exerciseNote,'Seat 5 · neutral grip');
  assert.deepEqual(staged.exercises,initial.exercises);
  await page.reload();await page.locator('#templateRunView').waitFor();await openA();await count(1);
  assert.equal(await rows.count(),1);assert.equal(await rows.first().locator('.set-rir').inputValue(),'0');
  await rows.first().locator('.set-check').click();await count(0);await dlg.locator('#quickLogSave').click();
  assert.deepEqual((await db()).session.draftWorkouts,staged.session.draftWorkouts,tag+' empty save does not erase existing draft');
  await dlg.locator('#quickLogCancel').click();await page.locator('#templateCancelBtn').click();await page.locator('#templatesView').waitFor();
  const cancelled=await db();assert.equal(cancelled.session,null);assert.deepEqual(cancelled.workouts,initial.workouts);assert.deepEqual(cancelled.exercises,initial.exercises);
  // A separate actual workout: mark only row 2 then final save. Actual set order
  // is compact (no fabricated gap). The first session was cancelled.
  await page.locator('[data-start-template-id=upper]').click();await openA();await count(0);
  await rows.nth(1).locator('.reps').fill('11');await rows.nth(1).locator('.set-check').click();await next();
  const second=await db();assert.deepEqual(second.session.draftWorkouts[0].sets,[{reps:11,weight:77.5}]);
  await page.locator('#templateFinishBtn').click();await page.locator('#templatesView').waitFor();
  const saved=await db();assert.equal(saved.session,null);assert.equal(saved.workouts.length,5);
  assert.deepEqual(saved.workouts.find(w=>w.d==='2027-01-01').s,[[11,77.5]]);
  assert.deepEqual(saved.workouts.filter(w=>w.d!=='2027-01-01'),initial.workouts);
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS',tag,'checked-only save, validation, undo, durable draft, cancel, actual history');
 }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
