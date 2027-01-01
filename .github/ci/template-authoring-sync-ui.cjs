'use strict';
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const assert=require('node:assert/strict');
const root=require('./root.cjs');
const server=createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
 if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
 try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}
});
async function waitFor(fn,desc,timeout=16000){
 const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,80));}throw new Error('Timed out: '+desc);
}
(async()=>{
 const {makeWorker,randomPassword,mailToken}=await import('./worker-harness.mjs');
 const h=makeWorker();let browser;
 try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const email='template-copies@example.invalid',password=randomPassword();
 assert.equal((await h.send('/auth/register',{method:'POST',body:{email,password}})).status,202);
 assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
 const login=async()=>{const r=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);return {token:r.data.token,email,userId:r.data.user.id,emailVerified:true,revision:0,expiresAt:r.data.expiresAt};};
 const sessionA=await login(),sessionB=await login();
 const get=async()=>(await h.send('/sync',{token:sessionA.token})).data;
 const stamp='2026-01-01T00:00:00.000Z';
 const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',muscleRegion:'Övre bröst',loadType:'external',secondaryMuscles:['Triceps'],weightStepKg:1.25,note:'Seat 4 · neutral grip',favorite:true,createdAt:stamp},{id:'lat',name:'Lat pulldown',muscle:'Rygg',loadType:'external',createdAt:stamp}],workouts:[{id:'w',exerciseId:'bench',date:'2026-12-01',templateId:'upper',templateName:'Upper A',sets:[{weight:61.25,reps:8,rir:0,restSeconds:180}],loadType:'external'}],templates:[{id:'upper',name:'Upper A',exerciseIds:['bench','lat'],setCounts:{bench:3,lat:2},createdAt:stamp,updatedAt:stamp}],bodyWeights:[],trainingPhases:[],cardioEntries:[{id:'c',date:'2026-12-01',activity:'bike',durationMinutes:20,planId:'p',templateId:'upper',templateName:'Upper A',createdAt:stamp,updatedAt:stamp}],cardioPlans:[{id:'p',activity:'bike',durationMinutes:20,weekdays:[],templateIds:['upper'],templateDays:[{templateId:'upper',weekdays:[0]}],createdAt:stamp,updatedAt:stamp}]};
 const opt={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){opt.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;opt.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(opt);
 const errors=[],writes=[],unexpected=[],choices=[];
 const make=async(session,lang,fixture,ip)=>{
   const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:true});
   await ctx.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());if(url.origin===base)return route.continue();
     if(url.origin==='https://gymlogg-sync.jesperlaaksonen.workers.dev'){
       const body=req.postData()||undefined;
       if(req.method()==='PUT'&&url.pathname==='/sync')writes.push({lang,body:JSON.parse(body)});
       const headers={...req.headers(),Origin:'https://jeslaa.github.io','CF-Connecting-IP':ip};
       const pending=[];const result=await h.worker.fetch(new Request('https://example.invalid'+url.pathname,{method:req.method(),headers,body}),h.env,{waitUntil(p){pending.push(p)}});
       await Promise.all(pending);return route.fulfill({status:result.status,headers:{...Object.fromEntries(result.headers),'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'},body:await result.text()});
     }
     unexpected.push(url.origin);return route.abort();
   });
   await ctx.addInitScript(({session,lang,fixture})=>{
     if(localStorage.getItem('weight-sync-seed'))return;localStorage.setItem('weight-sync-seed','1');
     localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));localStorage.setItem('gymlogg-language-v1',lang);
     if(fixture){localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));localStorage.setItem('gymlogg-days-upper',JSON.stringify([0,5]));}
   },{session,lang,fixture});
   const page=await ctx.newPage();page.setDefaultTimeout(16000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{choices.push({lang,message:d.message()});return d.accept();});
   return {page,ctx};
 };

 const {page:a,ctx:ca}=await make(sessionA,'sv',seed,'192.0.2.21');
 const nav=async(p,hash,sel)=>{await p.evaluate(hash=>location.hash=hash,hash);await p.locator(sel).waitFor();};
 const synced=async p=>await waitFor(async()=>/^(Synkad|Synced)$/.test(await p.locator('#accountSyncState').textContent()),'account sync');
 const openTemplate=async(p,id='upper')=>{await nav(p,'#/templates','#templatesView');await p.locator('[data-edit-template-id="'+id+'"]').click();await p.locator('#templateEditorDialog').waitFor();await p.waitForFunction(()=>document.activeElement?.id==='templateEditorTitle');};
 const openExercise=async(p,id='bench')=>{await nav(p,'#/exercise/'+id,'#exerciseView');await p.locator('#editExerciseBtn').click();await p.locator('#editExerciseDialog').waitFor();await p.waitForFunction(()=>document.activeElement?.id==='editExerciseHeading');};
 const week=async(p,id)=>p.evaluate(id=>JSON.parse(localStorage.getItem('gymlogg-days-'+id)||'[]'),id);
 async function exportData(p){await nav(p,'#/account','#accountView');const dl=p.waitForEvent('download');await p.locator('#exportBtn').click();return JSON.parse(readFileSync(await(await dl).path(),'utf8'));}
 async function createDraft(name){
  await a.locator('#templateNewExerciseBtn').click();
  await a.locator('#templateDraftExerciseName').fill(name);
  await a.locator('#templateDraftExerciseMuscle').selectOption('Axlar');
  await a.locator('#templateDraftExerciseAdd').click();
  await a.locator('#templateSelectedList').getByText(name,{exact:false}).waitFor();
 }
 await a.goto(base+'/#/account');await synced(a);await waitFor(async()=>Boolean((await get())?.data?.exercises?.length),'initial upload');
 const initial=await get();assert.equal(initial.data.exercises.length,2);assert.equal(initial.data.templates.length,1);assert.deepEqual(await week(a,'upper'),[0,5]);
 const initialWrites=writes.length;
 // No library or cloud mutation while staging an exercise. Cancel the outer
 // template editor and make sure no orphan or unintended sync remains.
 await openTemplate(a);await createDraft('Cancelled cable raise');
 await a.waitForTimeout(1700);assert.deepEqual(await get(),initial);assert.equal(writes.length,initialWrites);
 await a.locator('#templateEditorCancel').click();await a.locator('#templateEditorBackdrop').waitFor({state:'hidden'});
 await a.reload();await a.locator('#templatesView').waitFor();await openTemplate(a);
 assert.equal(await a.locator('#templateExercisePicker').getByText('Cancelled cable raise',{exact:true}).count(),0);
 await createDraft('Cable raise');
 await a.locator('#templateEditorSave').click();await a.locator('#templateEditorBackdrop').waitFor({state:'hidden'});
 await waitFor(async()=> (await get()).data.exercises.some(e=>e.name==='Cable raise'),'new exercise plus template synced');
 let cloud=await get();const cable=cloud.data.exercises.find(e=>e.name==='Cable raise');
 assert.ok(cable.id&&cable.id!=='bench'&&cable.id!=='lat');assert.equal(cable.muscle,'Axlar');
 assert.deepEqual(cloud.data.templates.find(t=>t.id==='upper').exerciseIds,['bench','lat',cable.id]);
 assert.deepEqual(cloud.data.workouts,initial.data.workouts);assert.deepEqual(cloud.data.cardioEntries,initial.data.cardioEntries);
 // Duplicate the saved template without duplicating schedules, workouts or cardio.
 await openTemplate(a);await a.locator('#templateDuplicateBtn').click();
 await a.waitForFunction(()=>document.activeElement?.id==='templateEditorTitle');
 await a.locator('#templateName').fill('Upper B copy');
 assert.equal(await a.locator('#templateName').inputValue(),'Upper B copy');
 assert.equal(await a.locator('#templateDays [aria-pressed=true]').count(),0);
 assert.deepEqual(await a.locator('#templateSelectedList [data-template-remove-id]').evaluateAll(es=>es.map(e=>e.dataset.templateRemoveId)),['bench','lat',cable.id]);
 assert.deepEqual(await a.locator('#templateSelectedList output').allTextContents(),['3','2','Auto']);
 await a.locator('#templateEditorSave').click();await a.locator('#templateEditorBackdrop').waitFor({state:'hidden'});
 await waitFor(async()=> (await get()).data.templates.some(t=>t.name==='Upper B copy'),'template copy synced');
 cloud=await get();const copied=cloud.data.templates.find(t=>t.name==='Upper B copy');assert.ok(copied.id&&copied.id!=='upper');
 assert.deepEqual(copied.exerciseIds,['bench','lat',cable.id]);assert.deepEqual(await week(a,copied.id),[]);
 assert.deepEqual(await week(a,'upper'),[0,5]);assert.deepEqual(cloud.data.cardioPlans,initial.data.cardioPlans);
 assert.deepEqual(cloud.data.workouts,initial.data.workouts);
 // Copy exercise metadata, but never alias the identity or training history.
 await openExercise(a);await a.locator('#editExerciseDuplicate').click();
 await a.waitForFunction(()=>document.activeElement?.id==='editExerciseHeading');
 await a.locator('#editExerciseName').fill('Bench variation');
 assert.equal(await a.locator('#editExerciseName').inputValue(),'Bench variation');
 assert.equal(await a.locator('#editExerciseWeightStep').inputValue(),'1,25');
 await a.locator('#editExerciseSave').click();await a.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
 await waitFor(async()=> (await get()).data.exercises.some(e=>e.name==='Bench variation'),'exercise copy synced');
 cloud=await get();const variation=cloud.data.exercises.find(e=>e.name==='Bench variation');
 assert.ok(variation.id&&variation.id!=='bench');assert.equal(variation.weightStepKg,1.25);
 assert.equal(variation.note,'Seat 4 · neutral grip');assert.equal(variation.muscleRegion,'Övre bröst');
 assert.deepEqual(variation.secondaryMuscles,['Triceps']);assert.equal(variation.loadType,'external');
 assert.equal(variation.favorite,false);assert.equal(cloud.data.workouts.some(w=>w.exerciseId===variation.id),false);
 assert.deepEqual(cloud.data.exercises.find(e=>e.id==='bench'),initial.data.exercises.find(e=>e.id==='bench'));
 assert.deepEqual(cloud.data.workouts,initial.data.workouts);
 assert.ok(cloud.data.templates.every(t=>!t.exerciseIds.includes(variation.id)));
 // Second device downloads the new exercise and template. Existing set
 // targets and weekdays intentionally remain device-local in v155/v156.
 const {page:b,ctx:cb}=await make(sessionB,'en',null,'192.0.2.22');
 await b.goto(base+'/#/account');await synced(b);
 await openTemplate(b,copied.id);
 assert.equal(await b.locator('#templateName').inputValue(),'Upper B copy');
 assert.deepEqual(await b.locator('#templateSelectedList [data-template-remove-id]').evaluateAll(es=>es.map(e=>e.dataset.templateRemoveId)),['bench','lat',cable.id]);
 await b.locator('#templateEditorCancel').click();await openExercise(b,variation.id);
 assert.equal(await b.locator('#editExerciseWeightStep').inputValue(),'1.25');
 await b.locator('#editExerciseCancel').click();
 const ex=await exportData(b);assert.ok(ex.templates.some(t=>t.id===copied.id));assert.equal(ex.exercises.find(e=>e.id===variation.id).note,'Seat 4 · neutral grip');
 assert.deepEqual(ex.workouts,initial.data.workouts);assert.deepEqual(ex.cardioPlans,initial.data.cardioPlans);
 assert.ok(!JSON.stringify(ex).includes(sessionB.token),'session leaked to export');
 assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 await ca.close();await cb.close();console.log('PASS real Worker + two browser devices: staged/cancelled exercise, atomic template save, independent template copy, exercise copy settings/no history, no copied days/cardio, download and encrypted backup');
 }finally{await browser?.close();server.close();h.close();}
})().catch(e=>{console.error(e);process.exit(1)});
