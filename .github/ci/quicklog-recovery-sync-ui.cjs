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
 const email='session-recovery@example.invalid',password=randomPassword();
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
 const start=async p=>{await nav(p,'#/templates','#templatesView');await p.locator('[data-start-template-id=upper]').click();await p.locator('#templateRunView').waitFor();};
 const openBench=async p=>{
   const dlg=p.locator('#quickLogDialog');
   if(!await dlg.isVisible())await p.locator('[data-template-log-id=bench]').click();
   await dlg.waitFor();await p.waitForFunction(()=>document.querySelector('#quickLogTitle').textContent==='Bench');
   return dlg;
 };
 async function edit(p, reps, comment){
   const dlg=await openBench(p),row=dlg.locator('.set-row').first();
   await row.locator('.weight').fill('62,50');await row.locator('.reps').fill(reps);
   await row.locator('.set-rir').selectOption('0');
   await row.locator('.set-options-toggle').click();
   await row.locator('.set-rest-details summary').click();await row.locator('.set-rest-seconds').fill('125');
   if(!await dlg.locator('#quickLogAdvanced').evaluate(el=>el.open))await dlg.locator('#quickLogAdvanced summary').click();
   await dlg.locator('#quickLogNote').fill(comment);
   await dlg.locator('#quickLogExerciseNote').fill('Seat 7 · session-only');
   assert.equal(await dlg.locator('.set-check,#quickLogSetCount').count(),0);
   return dlg;
 }
 async function exportData(p){await nav(p,'#/account','#accountView');const dl=p.waitForEvent('download');await p.locator('#exportBtn').click();return JSON.parse(readFileSync(await(await dl).path(),'utf8'));}
 await a.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));await a.goto(base+'/#/account');await synced(a);await waitFor(async()=>Boolean((await get())?.data?.exercises?.length),'initial upload');
 const initial=await get();assert.equal(initial.data.workouts.length,1);
 
 const {page:b,ctx:cb}=await make(sessionB,'en',null,'192.0.2.22');
 await b.goto(base+'/#/account');await synced(b);
 assert.deepEqual((await exportData(b)).workouts,initial.data.workouts);
 const initialExport=await exportData(a);const pendingWrites=writes.length;
 await start(a);await edit(a,'11','Abandoned session');
 await a.reload();await a.locator('#templateRunView').waitFor();
 let dlg=await openBench(a);
 assert.equal(await dlg.locator('.set-row').first().locator('.reps').inputValue(),'11');
 assert.equal(await dlg.locator('.set-check,#quickLogSetCount').count(),0);
 assert.equal(await dlg.locator('#quickLogNote').inputValue(),'Abandoned session');
 await a.waitForTimeout(1700);assert.deepEqual(await get(),initial);assert.equal(writes.length,pendingWrites);
 await dlg.locator('#quickLogCancel').click();await dlg.waitFor({state:'hidden'});
 await a.locator('#templateCancelBtn').click();await a.locator('#templatesView').waitFor();
 await a.waitForTimeout(1200);assert.deepEqual(await get(),initial);
 const afterCancel=await exportData(a);assert.deepEqual(afterCancel.workouts,initialExport.workouts);assert.deepEqual(afterCancel.exercises,initialExport.exercises);
 assert.ok(!JSON.stringify(afterCancel).includes('Abandoned session'));
 await start(a);dlg=await edit(a,'12','Completed real session');
 await dlg.locator('.set-row').nth(1).locator('.reps').fill('15');
 await dlg.locator('.set-row').nth(1).locator('.weight').fill('60,25');
 await a.reload();await a.locator('#templateRunView').waitFor();
 dlg=await openBench(a);
 assert.equal(await dlg.locator('.set-row').first().locator('.reps').inputValue(),'12');
 assert.equal(await dlg.locator('.set-row').nth(1).locator('.reps').inputValue(),'15');
 assert.equal(Number((await dlg.locator('.set-row').nth(1).locator('.weight').inputValue()).replace(',','.')),60.25);
 assert.equal(await dlg.locator('.set-row').nth(2).locator('.reps').inputValue(),'');
 assert.equal(await dlg.locator('.set-row').nth(2).locator('.weight').inputValue(),'');
 assert.equal(await dlg.locator('.set-check,#quickLogSetCount').count(),0);
 assert.equal(await dlg.locator('.set-row').first().locator('.set-rir').inputValue(),'0');
 assert.equal(await dlg.locator('.set-row').first().locator('.set-rest-seconds').inputValue(),'125');
 await dlg.locator('#quickLogSave').click();
 await a.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent==='Lat pulldown');
 await dlg.locator('#quickLogCancel').click();await dlg.waitFor({state:'hidden'});
 await a.waitForTimeout(1500);assert.deepEqual(await get(),initial);assert.equal(writes.length,pendingWrites);
 // Existing JSON export includes the staged active session as a draft, not
 // committed history. The new raw editor must not leak into exported fields.
 const stagedExport=await exportData(a);
 assert.deepEqual(stagedExport.workouts,initialExport.workouts);assert.deepEqual(stagedExport.exercises,initialExport.exercises);
 assert.equal(stagedExport.activeTemplateSession.draftWorkouts[0].note,'Completed real session');
 assert.deepEqual(stagedExport.activeTemplateSession.draftWorkouts[0].sets,[{reps:12,weight:62.5,rir:0,restSeconds:125},{reps:15,weight:60.25}]);
 assert.ok(!JSON.stringify(stagedExport).includes('quicklog-drafts'));
 await nav(a,'#/templates/upper/run','#templateRunView');
 await a.locator('#templateFinishBtn').click();await a.locator('#templatesView').waitFor();
 await waitFor(async()=> (await get()).data.workouts.length===2,'final explicit workout synced');
 const cloud=await get();
 const saved=cloud.data.workouts.find(w=>w.id!=='w');assert.ok(saved);assert.equal(saved.exerciseId,'bench');
 assert.deepEqual(saved.sets,[{reps:12,weight:62.5,rir:0,restSeconds:125},{reps:15,weight:60.25}]);
 assert.equal(saved.note,'Completed real session');assert.equal(saved.templateId,'upper');
 assert.equal(cloud.data.exercises.find(e=>e.id==='bench').note,'Seat 7 · session-only');
 assert.deepEqual(cloud.data.workouts.find(w=>w.id==='w'),initial.data.workouts[0]);
 assert.ok(!cloud.data.activeTemplateSession);
 assert.ok(!JSON.stringify(cloud.data).includes('Abandoned session'));
 await b.reload();await synced(b);
 const ex=await exportData(b);assert.deepEqual(ex.workouts,cloud.data.workouts);
 assert.ok(!JSON.stringify(ex).includes(sessionB.token),'session leaked to export');
 assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 await ca.close();await cb.close();console.log('PASS real Worker + two browser devices: local autosave survives reload, cancellation and staging never sync or enter exported history, all explicitly saved populated sets sync and restores from encrypted cloud without draft leakage');
 }finally{await browser?.close();server.close();h.close();}
})().catch(e=>{console.error(e);process.exit(1)});
