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
 const email='weight-steps@example.invalid',password=randomPassword();
 assert.equal((await h.send('/auth/register',{method:'POST',body:{email,password}})).status,202);
 assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
 const login=async()=>{const r=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);return {token:r.data.token,email,userId:r.data.user.id,emailVerified:true,revision:0,expiresAt:r.data.expiresAt};};
 const sessionA=await login(),sessionB=await login();
 const get=async()=>(await h.send('/sync',{token:sessionA.token})).data;
 const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',loadType:'external',createdAt:'2026-01-01T00:00:00.000Z'}],workouts:[{id:'w',exerciseId:'bench',date:'2026-12-01',sets:[{weight:61.25,reps:8,rir:0,restSeconds:180}],loadType:'external'}],templates:[],bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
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
     if(fixture)localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   },{session,lang,fixture});
   const page=await ctx.newPage();page.setDefaultTimeout(16000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{choices.push({lang,message:d.message()});return d.accept();});
   return {page,ctx};
 };
 const {page:a,ctx:ca}=await make(sessionA,'sv',seed,'192.0.2.21');
 const nav=async(p,hash,sel)=>{await p.evaluate(hash=>location.hash=hash,hash);await p.locator(sel).waitFor();};
 const synced=async p=>await waitFor(async()=>/^(Synkad|Synced)$/.test(await p.locator('#accountSyncState').textContent()),'account sync');
 const edit=async p=>{await nav(p,'#/exercise/bench','#exerciseView');await p.locator('#editExerciseBtn').click();await p.locator('#editExerciseWeightStep').waitFor();await p.waitForFunction(()=>document.activeElement?.id==='editExerciseHeading');};
 const value=async p=>await p.locator('#editExerciseWeightStep').inputValue();
 const save=async(p,v)=>{await p.locator('#editExerciseWeightStep').fill(v);assert.equal(await value(p),v,'the input must contain the intended user value before Save');await p.locator('#editExerciseSave').click();await p.locator('#editExerciseBackdrop').waitFor({state:'hidden'});};
 await a.goto(base+'/#/account');await synced(a);await waitFor(async()=>Boolean((await get())?.data?.exercises?.length),'initial upload');
 const initial=await get();assert.equal(initial.data.exercises[0].weightStepKg,undefined);
 await edit(a);assert.equal(await value(a),'');await save(a,'1,25');
 await waitFor(async()=> (await get()).data.exercises[0].weightStepKg===1.25,'device A writes 1.25');
 assert.equal(writes.at(-1).body.dataSchemaVersion,10);
 assert.deepEqual((await get()).data.workouts,initial.data.workouts);
 const {page:b,ctx:cb}=await make(sessionB,'en',null,'192.0.2.22');
 await b.goto(base+'/#/account');await synced(b);await edit(b);assert.equal(await value(b),'1.25');await b.locator('#editExerciseCancel').click();
 // An old protocol write cannot erase the new field; it can still edit the exercise.
 const beforeLegacy=await get();const legacy=structuredClone(beforeLegacy.data);delete legacy.exercises[0].weightStepKg;legacy.exercises[0].name='Bench renamed by old client';
 assert.equal((await h.send('/sync',{method:'PUT',body:{data:legacy,baseRevision:beforeLegacy.revision,dataSchemaVersion:7},token:sessionA.token})).status,200);
 assert.equal((await get()).data.exercises[0].weightStepKg,1.25);
 await nav(b,'#/account','#accountView');await b.locator('#accountSyncBtn').click();await synced(b);await edit(b);assert.equal(await value(b),'1.25');assert.equal(await b.locator('#editExerciseName').inputValue(),'Bench renamed by old client');await b.locator('#editExerciseCancel').click();
 assert.ok(choices.some(c=>c.lang==='en'&&/different data/.test(c.message)),'existing explicit conflict prompt not used');
 // Reproduce older installed client rewriting local compact exercise records
 // with no knowledge of the field, while its cloud revision remains current.
 const eraseOldField=async (rename=null)=>b.evaluate(async(rename)=>{
   const entries=await indexedDB.databases(),name=entries.find(x=>x.name.startsWith('gymlogg-db'))?.name;
   const db=await new Promise((ok,fail)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
   try{await new Promise((ok,fail)=>{const tx=db.transaction('exercises','readwrite'),st=tx.objectStore('exercises'),req=st.get('bench');
    req.onsuccess=()=>{const raw=req.result;if(raw.ws!==1.25){tx.abort();return;}delete raw.ws;if(rename)raw.n=rename;st.put(raw)};
    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);tx.onabort=()=>fail(tx.error||Error('compact step missing'));
   });}finally{db.close();}
 },rename);
 await eraseOldField();
 const beforeUpgrade=await get(),previousChoices=choices.length,previousWrites=writes.length;
 // Inject a real local transaction abort on the hydration write. A failed
 // local preference repair cannot cause a PUT or advance the revision.
 await cb.addInitScript(()=>{
   if(!sessionStorage.getItem('abort-weight-hydration'))return;
   const put=IDBObjectStore.prototype.put;window.ciWeightAbort=0;
   IDBObjectStore.prototype.put=function(value,...args){
     const result=put.call(this,value,...args);
     if(sessionStorage.getItem('abort-weight-hydration')&&this.name==='exercises'&&value?.i==='bench'&&value.ws===1.25){
       sessionStorage.removeItem('abort-weight-hydration');window.ciWeightAbort++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
     }return result;
   };
 });
 await b.evaluate(()=>sessionStorage.setItem('abort-weight-hydration','1'));
 await b.goto(base+'/#/account');await b.reload();
 await waitFor(async()=>await b.evaluate(()=>window.ciWeightAbort===1),'injected hydration rollback');
 await waitFor(async()=>/Weight steps could not be saved locally/.test(await b.locator('#accountStatus').textContent()),'hydration failure feedback');
 assert.deepEqual(await get(),beforeUpgrade,'failed local hydration changed cloud');
 assert.equal(writes.length,previousWrites,'failed local hydration uploaded data');
 await b.locator('#accountSyncBtn').click();await synced(b);await edit(b);
 assert.equal(await value(b),'1.25','missing old local field should hydrate from retained cloud');
 assert.equal(choices.length,previousChoices,'missing field alone triggered a conflict');
 assert.equal((await get()).revision,beforeUpgrade.revision,'pure hydration created a cloud revision');
 assert.equal(writes.length,previousWrites);
 await b.locator('#editExerciseCancel').click();
 // Old client's local unrelated change with the same known revision is
 // saved, rather than silently overwritten during metadata hydration.
 await eraseOldField('Bench edited offline before upgrade');
 await b.goto(base+'/#/account');await b.reload();await synced(b);
 await waitFor(async()=> (await get()).data.exercises[0].name==='Bench edited offline before upgrade','local edit survived hydration');
 assert.equal((await get()).data.exercises[0].weightStepKg,1.25);
 assert.equal(choices.length,previousChoices);
 await edit(b);assert.equal(await value(b),'1.25');
 // Explicit reset is not omission and follows to the other device.
 await save(b,'');await waitFor(async()=> (await get()).data.exercises[0].weightStepKg===null,'device B resets');
 assert.equal((await get()).data.exercises[0].weightStepKg,null);
 await nav(a,'#/account','#accountView');await a.locator('#accountSyncBtn').click();await synced(a);await edit(a);
 assert.equal(await value(a),'','reset received on device A');await a.locator('#editExerciseCancel').click();
 await nav(a,'#/account','#accountView');const dl=a.waitForEvent('download');await a.locator('#exportBtn').click();const exported=JSON.parse(readFileSync(await(await dl).path(),'utf8'));
 assert.equal(exported.exercises[0].weightStepKg,null);assert.deepEqual(exported.workouts,initial.data.workouts);
 assert.ok(!JSON.stringify(exported).includes(sessionA.token),'session leaked to export');
 assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 await ca.close();await cb.close();console.log('PASS actual Worker + two independent browser devices: save, cloud download, old schema write, absent-field upgrade hydration, explicit conflict, reset, export and encrypted backup');
 }finally{await browser?.close();server.close();h.close();}
})().catch(e=>{console.error(e);process.exit(1)});
