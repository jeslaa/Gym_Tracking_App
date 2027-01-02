const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const root=require('./root.cjs');
const server=createServer((req,res)=>{const path=new URL(req.url,'http://localhost').pathname;const f=resolve(root,'.'+(path==='/'?'/index.html':path));if(!f.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(f)]||'text/plain'});res.end(readFileSync(f));}catch{res.writeHead(404);res.end();}});
const stamp='2026-01-01T00:00:00.000Z';
const exercises=[['a','Long user-defined incline press setup','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben'],['d','Rear delt fly','Axlar']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
const ids=exercises.map(e=>e.id);
const fixture={exercises,workouts:exercises.map(e=>({id:'older-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets:[{weight:48.5,reps:8},{weight:48.5,reps:7}]})),templates:[{id:'upper',name:'Upper A',exerciseIds:ids,setCounts:{a:2,b:2,c:2,d:2},createdAt:stamp,updatedAt:stamp}]};
(async()=>{let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;if(process.env.GYMLOGG_SESSION_REMOVE_TEST_ONLY&&process.env.GYMLOGG_SESSION_REMOVE_TEST_ONLY!==tag)continue;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(!localStorage.getItem('session-remove-seed')){localStorage.setItem('session-remove-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));}
   window.ciAbortMain=false;window.ciAbortCount=0;const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){const req=put.call(this,value,...args);if(window.ciAbortMain&&this.name==='meta'&&value?.k==='selected'){window.ciAbortMain=false;window.ciAbortCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());}return req;};
   window.ciFailCleanupFor='';window.ciCleanupFailureCount=0;const setItem=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){const id=window.ciFailCleanupFor;if(id&&String(key).includes('gymlogg-quicklog-drafts-v1')&&JSON.parse(this.getItem(key)||'null')?.drafts?.some(d=>d.exerciseId===id)&&!JSON.parse(value)?.drafts?.some(d=>d.exerciseId===id)){window.ciFailCleanupFor='';window.ciCleanupFailureCount++;throw new DOMException('Injected cleanup failure','QuotaExceededError');}return setItem.call(this,key,value);};
  },{fixture,lang});
  let accept=true;const errors=[],dialogs=[];
  const prep=async()=>{const p=await ctx.newPage();p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{dialogs.push(d.message());return accept?d.accept():d.dismiss();});await p.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));return p;};
  const page=await prep(),quick=page.locator('#quickLogDialog'),change=page.locator('#templateSessionExerciseDialog');
  const l=(selector,p=page)=>p.locator(selector),click=async(selector,p=page)=>l(selector,p).click();
  const db=(p=page)=>p.evaluate(async()=>{const name=(await indexedDB.databases()).find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;if(!name)throw Error('Missing local DB');const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const database=await req(indexedDB.open(name));try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');const [meta,workouts,exercises,templates]=await Promise.all([req(tx.objectStore('meta').get('activeTemplateSession')),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(tx.objectStore('meta').get('templates'))]);return{session:meta?.v??null,workouts,exercises,templates:templates?.v};}finally{database.close();}});
  const raw=(p=page)=>p.evaluate(()=>localStorage.getItem('gymlogg-quicklog-drafts-v1'));
  const displayed=(p=page)=>p.locator('[data-template-log-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.templateLogId));
  const showSession=()=>l('#templateRunView').waitFor();
  const assertStable=async(expected)=>{const d=await db();assert.deepEqual(d.workouts,expected.workouts,tag+' history');assert.deepEqual(d.exercises,expected.exercises,tag+' library');assert.deepEqual(d.templates,expected.templates,tag+' template');};
  const row=(i,p=page)=>l('#quickLogDialog .set-row',p).nth(i);
  const open=async(id,p=page)=>{const q=l('#quickLogDialog',p);if(!await q.isVisible())await click('[data-template-log-id="'+id+'"]',p);await q.waitFor();if(ids.includes(id))assert.equal(await l('#quickLogTitle',p).textContent(),exercises.find(e=>e.id===id).name,tag);await q.locator('.set-row').first().waitFor();};
  const closeQuick=async(p=page)=>{if(await l('#quickLogDialog',p).isVisible()){await p.keyboard.press('Escape');await l('#quickLogDialog',p).waitFor({state:'hidden'});}};
  const start=async()=>{await click('[data-start-template-id=upper]');await showSession();};
  const stage=async(next=null,p=page)=>{await click('#quickLogSave',p);if(next)await p.waitForFunction(name=>document.querySelector('#quickLogDialog')&&!document.querySelector('#quickLogDialog').hidden&&document.querySelector('#quickLogTitle')?.textContent===name,exercises.find(e=>e.id===next).name);else await l('#quickLogDialog',p).waitFor({state:'hidden'});};
  const openRemove=async(id,p=page)=>{const dlg=l('#templateSessionExerciseDialog',p);if(!await dlg.isVisible())await click('#templateAddSwapExerciseBtn',p);await dlg.waitFor();await click('[data-template-session-mode=remove]',p);await l('#templateSessionRemoveTarget',p).selectOption(id);};
  const remove=async(id,p=page)=>{await openRemove(id,p);await click('#templateSessionSave',p);await l('#templateSessionExerciseDialog',p).waitFor({state:'hidden'});await l('[data-template-log-id="'+id+'"]',p).waitFor({state:'detached'});};
  const add=async(id)=>{await click('#templateAddSwapExerciseBtn');await change.waitFor();await click('[data-template-session-mode=add]');await click('[data-template-session-source=existing]');await l('#templateSessionExisting').selectOption(id);await click('#templateSessionSave');await change.waitFor({state:'hidden'});await l('[data-template-log-id="'+id+'"]').waitFor();};
  await page.goto(base+'/#/templates');await start();await open('a');const initial=await db();assert.equal(initial.workouts.length,4);assert.deepEqual(initial.session.exerciseIds,ids);
  assert.equal(await quick.locator('.set-check').count(),0,tag+' no checkboxes');
  await row(1).locator('.reps').fill('9');await stage('b');let d=await db();assert.deepEqual(d.session.draftWorkouts.find(x=>x.exerciseId==='a').sets,[{reps:8,weight:48.5},{reps:9,weight:48.5}],tag+' all valid displayed sets');
  await row(0).locator('.reps').fill('13');await stage('c');d=await db();assert.deepEqual(d.session.draftWorkouts.find(x=>x.exerciseId==='b').sets,[{reps:13,weight:48.5},{reps:7,weight:48.5}]);
  await row(0).locator('.reps').fill('32');await row(1).locator('.weight').fill('8,');await row(1).locator('.reps').fill('');await closeQuick();const cRaw=await raw();assert.ok(JSON.parse(cRaw).drafts.some(x=>x.exerciseId==='c'&&x.form.rows[0].reps==='32'));await assertStable(initial);
  // Untouched removal, target-scoped Undo, other raw and staged records unchanged.
  const confirmations=dialogs.length;await openRemove('d');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.querySelector('#templateSessionExerciseDialog').scrollWidth<=document.querySelector('#templateSessionExerciseDialog').clientWidth+1),tag+' skip modal overflow');
  await click('#templateSessionSave');await change.waitFor({state:'hidden'});assert.equal(dialogs.length,confirmations,tag+' untouched does not require confirmation');assert.deepEqual(await displayed(),['a','b','c']);d=await db();assert.deepEqual(d.session.exerciseIds,['a','b','c']);assert.equal(d.session.setCounts.d,undefined);assert.deepEqual(d.session.completedExerciseIds,['a','b']);assert.equal(await raw(),cRaw);await assertStable(initial);
  await click('#toastActionBtn');await l('[data-template-log-id=d]').waitFor();assert.deepEqual((await db()).session.exerciseIds,ids);assert.equal((await db()).session.setCounts.d,2);assert.equal(await raw(),cRaw);
  await remove('d');
  // Decline a staged removal leaves every value and list unchanged.
  await openRemove('b');const beforeB=await db(),beforeRaw=await raw(),beforeDialogs=dialogs.length;accept=false;await click('#templateSessionSave');accept=true;assert.ok(dialogs.length>beforeDialogs,tag+' staged confirm');assert.ok(await change.isVisible());assert.deepEqual(await db(),beforeB);assert.equal(await raw(),beforeRaw);
  await click('#templateSessionSave');await change.waitFor({state:'hidden'});assert.deepEqual(await displayed(),['a','c']);d=await db();assert.deepEqual(d.session.completedExerciseIds,['a']);assert.deepEqual(d.session.draftWorkouts.map(x=>x.exerciseId),['a']);assert.equal(d.session.setCounts.b,undefined);assert.equal(await raw(),cRaw);
  // Pending raw removal decline and real IndexedDB abort leave data intact; retry succeeds.
  await openRemove('c');const beforeC=await db(),beforeCRaw=await raw(),nc=dialogs.length;accept=false;await click('#templateSessionSave');accept=true;assert.ok(dialogs.length>nc,tag+' raw confirm');assert.ok(await change.isVisible());assert.deepEqual(await db(),beforeC);assert.equal(await raw(),beforeCRaw);
  await page.evaluate(()=>{window.ciAbortCount=0;window.ciAbortMain=true;});await click('#templateSessionSave');await page.waitForFunction(()=>window.ciAbortCount===1&&!document.querySelector('#templateSessionSave').disabled);assert.ok(await change.isVisible(),tag+' failed remove remains retryable');assert.deepEqual(await db(),beforeC);assert.equal(await raw(),beforeCRaw);
  if(tag==='sv 390')await page.evaluate(()=>{window.ciFailCleanupFor='c';});
  await click('#templateSessionSave');await change.waitFor({state:'hidden'});assert.deepEqual(await displayed(),['a']);await assertStable(initial);
  if(tag==='sv 390'){assert.equal(await page.evaluate(()=>window.ciCleanupFailureCount),1);assert.equal(await raw(),beforeCRaw,tag+' failed cleanup left stale raw physically present');}
  // Reload and re-add never revive discarded raw, staged A remains exact.
  await page.reload();await showSession();assert.deepEqual(await displayed(),['a']);await add('c');await open('c');assert.notEqual(await row(0).locator('.reps').inputValue(),'32');assert.notEqual(await row(1).locator('.weight').inputValue(),'8,');await closeQuick();await remove('c');
  // Create inside this session, stage it, remove it; no hidden library entry or history.
  await click('#templateAddSwapExerciseBtn');await click('[data-template-session-mode=add]');await click('[data-template-session-source=new]');await l('#templateSessionNewName').fill('Temporary machine setup');await l('#templateSessionNewMuscle').selectOption('Bröst');await click('#templateSessionSave');await change.waitFor({state:'hidden'});d=await db();const temporary=d.session.draftExercises.find(e=>e.name==='Temporary machine setup');assert.ok(temporary,tag+' draft exercise exists');await open(temporary.id);await row(0).locator('.weight').fill('15');await row(0).locator('.reps').fill('6');await stage();assert.ok((await db()).session.draftWorkouts.some(x=>x.exerciseId===temporary.id));await remove(temporary.id);d=await db();assert.ok(!d.session.draftExercises.some(e=>e.id===temporary.id));assert.deepEqual(d.session.draftWorkouts.map(x=>x.exerciseId),['a']);await assertStable(initial);
  await click('#templateFinishBtn');await l('#templatesView').waitFor();const finished=await db();assert.equal(finished.session,null);assert.deepEqual(finished.workouts.filter(w=>w.d!=='2027-01-01'),initial.workouts);const fresh=finished.workouts.filter(w=>w.d==='2027-01-01');assert.equal(fresh.length,1);assert.equal(fresh[0].x,'a');assert.deepEqual(fresh[0].s,[[8,48.5],[9,48.5]]);assert.deepEqual(finished.templates,initial.templates);assert.deepEqual(finished.exercises,initial.exercises);
  // Cross-tab durable mutation: stale tab cannot remove an exercise or undo newer staged work.
  await start();await closeQuick();
  if(tag==='sv 390'){
   const other=await prep();await other.goto(base+'/#/templates/upper/run');await l('#templateRunView',other).waitFor();await closeQuick(other);await openRemove('d',other);
   await open('a');await row(0).locator('.reps').fill('15');await stage('b');await closeQuick();const newer=await db();await click('#templateSessionSave',other);await l('#templateSessionSave',other).waitFor({state:'visible'});await other.waitForFunction(()=>!document.querySelector('#templateSessionSave').disabled);await other.waitForTimeout(100);assert.deepEqual(await db(other),newer,tag+' stale remove did not overwrite');await other.close();
  }
  // An explicit empty list must survive reload and not fall back to template.
  for(const id of ids)await remove(id);d=await db();assert.deepEqual(d.session.exerciseIds,[]);assert.deepEqual(d.session.completedExerciseIds,[]);assert.deepEqual(d.session.draftWorkouts,[]);await page.reload();await showSession();assert.deepEqual(await displayed(),[]);assert.deepEqual((await db()).session.exerciseIds,[]);
  await click('#templateAddSwapExerciseBtn');await change.waitFor();assert.equal(await l('[data-template-session-mode=remove]').isEnabled(),false);assert.equal(await l('[data-template-session-mode=swap]').isEnabled(),false);await click('#templateSessionCancel');await add('b');await open('b');await row(0).locator('.reps').fill('28');await closeQuick();await click('#templateCancelBtn');await l('#templatesView').waitFor();const cancelled=await db();assert.equal(cancelled.session,null);assert.deepEqual(cancelled.workouts,finished.workouts);assert.deepEqual(cancelled.exercises,finished.exercises);assert.deepEqual(cancelled.templates,finished.templates);assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS',tag,'session-only removal, undo, staged/raw confirmation, transactional recovery, no resurrection, all sets, empty/add/cancel, history unchanged');
 }
 console.log('PASS active workout removal and draft isolation');
 }finally{if(browser)await browser.close();server.close();}})().catch(e=>{console.error(e);process.exit(1);});
