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
async function waitFor(fn,desc,timeout=16000){const deadline=Date.now()+timeout;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,80));}throw Error('Timed out: '+desc);}
(async()=>{
 const {makeWorker,randomPassword,mailToken}=await import('./worker-harness.mjs');
 const h=makeWorker();let browser;
 try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const email='weight-reminder@example.invalid',password=randomPassword();
 assert.equal((await h.send('/auth/register',{method:'POST',body:{email,password}})).status,202);
 assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
 const login=async()=>{const r=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);return {token:r.data.token,email,userId:r.data.user.id,emailVerified:true,revision:0,expiresAt:r.data.expiresAt};};
 const sessionA=await login(),sessionB=await login(),get=async()=>(await h.send('/sync',{token:sessionA.token})).data;
 const stamp='2026-01-01T00:00:00.000Z';
 const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',loadType:'external',weightStepKg:1.25,createdAt:stamp},{id:'lat',name:'Lat pulldown',muscle:'Rygg',loadType:'external',createdAt:stamp}],
  workouts:[{id:'0',exerciseId:'bench',date:'2026-12-01',templateId:'upper',templateName:'Upper A',sets:[{weight:61.25,reps:8,rir:0,restSeconds:180}],loadType:'external'}],
  templates:[{id:'upper',name:'Upper A',exerciseIds:['bench','lat'],setCounts:{bench:2,lat:2},createdAt:stamp,updatedAt:stamp}],bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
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
     if(localStorage.getItem('reminder-sync-seed'))return;localStorage.setItem('reminder-sync-seed','1');
     localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));localStorage.setItem('gymlogg-language-v1',lang);
     if(fixture)localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   },{session,lang,fixture});
   const page=await ctx.newPage();page.setDefaultTimeout(16000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{choices.push({lang,message:d.message()});return d.accept();});
   return {page,ctx};
 };
 const {page:a,ctx:ca}=await make(sessionA,'sv',seed,'192.0.2.21');
 const nav=async(p,hash,sel)=>{await p.evaluate(hash=>location.hash=hash,hash);await p.locator(sel).waitFor();};
 const synced=async p=>await waitFor(async()=>/^(Synkad|Synced)$/.test(await p.locator('#accountSyncState').textContent()),'account sync');
 const start=async p=>{await nav(p,'#/templates','#templatesView');await p.locator('[data-start-template-id=upper]').click();await p.locator('#templateRunView').waitFor();};
 const openBench=async p=>{const dlg=p.locator('#quickLogDialog');if(!await dlg.isVisible())await p.locator('[data-template-log-id=bench]').click();await dlg.waitFor();await p.waitForFunction(()=>document.querySelector('#quickLogTitle').textContent==='Bench');return dlg;};
 const openDetail=async p=>{await nav(p,'#/exercise/bench','#exerciseView');if(await p.locator('#logToggle').getAttribute('aria-expanded')!=='true')await p.locator('#logToggle').click();await p.locator('#logIncreaseWeightNext').waitFor();};
 async function exportData(p){await nav(p,'#/account','#accountView');const dl=p.waitForEvent('download');await p.locator('#exportBtn').click();return JSON.parse(readFileSync(await(await dl).path(),'utf8'));}
 const sync=async p=>{await nav(p,'#/account','#accountView');await p.locator('#accountSyncBtn').click();await synced(p);};
 const day=async(p,n)=>p.clock.setFixedTime(new Date('2027-01-0'+n+'T12:00:00+01:00'));
 await day(a,1);await a.goto(base+'/#/account');await synced(a);await waitFor(async()=>Boolean((await get())?.data?.exercises?.length),'initial upload');
 const initial=await get();assert.equal(initial.data.workouts.length,1);assert.equal(initial.data.workouts[0].increaseWeightNext,undefined);
 const writesBefore=writes.length;
 await start(a);let dlg=await openBench(a);
 assert.equal(await dlg.locator('#quickLogIncreaseWeightNext').isChecked(),false);assert.equal(await dlg.locator('#quickLogWeightReminder').isVisible(),false);
 await dlg.locator('#quickLogIncreaseWeightNext').check();
 await a.reload();await a.locator('#templateRunView').waitFor();dlg=await openBench(a);assert.equal(await dlg.locator('#quickLogIncreaseWeightNext').isChecked(),true);
 await a.waitForTimeout(1200);assert.deepEqual(await get(),initial);assert.equal(writes.length,writesBefore);
 await dlg.locator('#quickLogSave').click();await a.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent==='Lat pulldown');
 await dlg.locator('#quickLogCancel').click();await dlg.waitFor({state:'hidden'});
 await a.waitForTimeout(1200);assert.deepEqual(await get(),initial);assert.equal(writes.length,writesBefore);
 const staged=await exportData(a);assert.deepEqual(staged.workouts,initial.data.workouts);
 assert.equal(staged.activeTemplateSession.draftWorkouts[0].increaseWeightNext,true);
 assert.ok(!JSON.stringify(staged).includes('quicklog-drafts'));
 await nav(a,'#/templates/upper/run','#templateRunView');await a.locator('#templateFinishBtn').click();await a.locator('#templatesView').waitFor();
 await waitFor(async()=> (await get()).data.workouts.some(w=>w.date==='2027-01-01'&&w.increaseWeightNext===true),'explicit final marker sync');
 let cloud=await get(),authored=cloud.data.workouts.find(w=>w.date==='2027-01-01');
 assert.deepEqual(authored.sets,[{weight:61.25,reps:8}]);assert.equal(writes.at(-1).body.dataSchemaVersion,10);
 assert.deepEqual(cloud.data.workouts.find(w=>w.id==='0'),initial.data.workouts[0]);assert.ok(!cloud.data.activeTemplateSession);
 // The other signed-in synthetic browser receives the cloud result, but
 // its next checkbox remains unchecked and weight input is not increased.
 const {page:b,ctx:cb}=await make(sessionB,'en',null,'192.0.2.22');await day(b,2);
 await b.goto(base+'/#/account');await synced(b);await openDetail(b);
 assert.equal((await b.locator('#logWeightReminder').innerText()).trim(),'You marked last workout: Increase weight');
 assert.equal(await b.locator('#logIncreaseWeightNext').isChecked(),false);assert.equal(Number(await b.locator('#setsContainer .weight').first().inputValue()),61.25);
 // An old protocol write can edit other fields but cannot erase this flag.
 const legacy=structuredClone(cloud.data);delete legacy.workouts.find(w=>w.id===authored.id).increaseWeightNext;legacy.exercises[0].name='Bench renamed by old client';
 assert.equal((await h.send('/sync',{method:'PUT',body:{data:legacy,baseRevision:cloud.revision,dataSchemaVersion:9},token:sessionA.token})).status,200);
 cloud=await get();assert.equal(cloud.data.workouts.find(w=>w.id===authored.id).increaseWeightNext,true);
 await sync(b);await openDetail(b);assert.equal((await b.locator('#logWeightReminder').innerText()).trim(),'You marked last workout: Increase weight');
 // Reproduce an older installed client's compact record missing the field,
 // then repair from the matching cloud revision without silent conflict/PUT.
 const erase=async()=>b.evaluate(async id=>{
   const name=(await indexedDB.databases()).find(x=>x.name.startsWith('gymlogg-db'))?.name;
   const db=await new Promise((ok,fail)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
   try{await new Promise((ok,fail)=>{const tx=db.transaction('workouts','readwrite'),st=tx.objectStore('workouts'),req=st.get(id);
    req.onsuccess=()=>{const value=req.result;if(value?.wn!==true){tx.abort();return;}delete value.wn;st.put(value);};
    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);tx.onabort=()=>fail(tx.error||Error('compact reminder missing'));});}finally{db.close();}
 },authored.id);
 await erase();
 const beforeHydration=await get(),priorChoices=choices.length,priorWrites=writes.length;
 // A real transaction abort during narrow hydration may not create a cloud
 // revision or upload unrelated data.
 await cb.addInitScript(id=>{
   if(!sessionStorage.getItem('abort-reminder-hydration'))return;
   const put=IDBObjectStore.prototype.put;window.ciReminderAbort=0;
   IDBObjectStore.prototype.put=function(value,...args){
    const req=put.call(this,value,...args);
    if(sessionStorage.getItem('abort-reminder-hydration')&&this.name==='workouts'&&value?.i===id&&value.wn===true){
     sessionStorage.removeItem('abort-reminder-hydration');window.ciReminderAbort++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
    }return req;
   };
 },authored.id);
 await b.evaluate(()=>sessionStorage.setItem('abort-reminder-hydration','1'));
 await b.goto(base+'/#/account');await b.reload();
 await waitFor(async()=>await b.evaluate(()=>window.ciReminderAbort===1),'injected hydration rollback');
 await waitFor(async()=>/could not be saved locally|could not save locally|could not save/i.test(await b.locator('#accountStatus').textContent()),'hydration failure feedback');
 assert.deepEqual(await get(),beforeHydration);assert.equal(writes.length,priorWrites);
 await b.locator('#accountSyncBtn').click();await synced(b);await openDetail(b);
 assert.equal((await b.locator('#logWeightReminder').innerText()).trim(),'You marked last workout: Increase weight');
 const repaired=await get();
 assert.equal(repaired.revision,beforeHydration.revision);assert.equal(writes.length,priorWrites);assert.equal(choices.length,priorChoices);
 // New log without a tick explicitly supersedes the older true marker.
 assert.equal(await b.locator('#logIncreaseWeightNext').isChecked(),false);await b.locator('#saveWorkoutBtn').click();
 await waitFor(async()=> (await get()).data.workouts.some(w=>w.date==='2027-01-02'&&w.increaseWeightNext===false),'next unmarked workout clears');
 const cleared=await get(),newest=cleared.data.workouts.find(w=>w.date==='2027-01-02');
 assert.equal(cleared.data.workouts.find(w=>w.id===authored.id).increaseWeightNext,true);assert.deepEqual(newest.sets,[{weight:61.25,reps:8}]);assert.deepEqual(cleared.data.exercises[0].weightStepKg,1.25);
 await day(a,3);await sync(a);await openDetail(a);assert.equal(await a.locator('#logWeightReminder').isVisible(),false);assert.equal(await a.locator('#logIncreaseWeightNext').isChecked(),false);
 const exported=await exportData(a);assert.equal(exported.workouts.find(w=>w.id===authored.id).increaseWeightNext,true);assert.equal(exported.workouts.find(w=>w.id===newest.id).increaseWeightNext,false);
 assert.equal(exported.workouts.find(w=>w.id==='0').increaseWeightNext,undefined);
 assert.ok(!JSON.stringify(exported).includes(sessionA.token),'session leaked to export');
 // Explicit schema-10 backup restoration is exact. After restoring to the
 // pre-clear revision, the prior true marker becomes the latest log again.
 const restored=await h.send('/sync/restore',{method:'POST',token:sessionA.token,body:{sourceRevision:beforeHydration.revision,baseRevision:cleared.revision,currentPassword:password,confirm:true,dataSchemaVersion:10}});
 assert.equal(restored.status,200);const restoredCloud=await get();assert.deepEqual(restoredCloud.data,beforeHydration.data);
 await sync(a);await openDetail(a);assert.equal((await a.locator('#logWeightReminder').innerText()).trim(),'Du markerade förra passet: Öka vikten');
 assert.equal(await a.locator('#logIncreaseWeightNext').isChecked(),false);
 assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 await ca.close();await cb.close();console.log('PASS real Worker + two browser devices: local-only reminder draft, explicit final sync, prior true and new false across devices, legacy writer/upgrade rollback and repair, export, exact encrypted backup restore');
 }finally{await browser?.close();server.close();h.close();}
})().catch(e=>{console.error(e);process.exit(1)});
