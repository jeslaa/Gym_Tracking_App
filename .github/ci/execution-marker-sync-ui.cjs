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
 const email='execution-markers@example.invalid',password=randomPassword();
 assert.equal((await h.send('/auth/register',{method:'POST',body:{email,password}})).status,202);
 assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
 const login=async()=>{const r=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);return {token:r.data.token,email,userId:r.data.user.id,emailVerified:true,revision:0,expiresAt:r.data.expiresAt};};
 const sessionA=await login(),sessionB=await login();
 const get=async()=>(await h.send('/sync',{token:sessionA.token})).data;
 const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',loadType:'external',weightStepKg:1.25,createdAt:'2026-01-01T00:00:00.000Z'}],workouts:[{id:'w',exerciseId:'bench',date:'2026-12-01',sets:[{weight:61.25,reps:8,rir:0,restSeconds:180}],loadType:'external'}],templates:[],bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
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
     if(localStorage.getItem('marker-sync-seed'))return;localStorage.setItem('marker-sync-seed','1');
     localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));localStorage.setItem('gymlogg-language-v1',lang);
     if(fixture)localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   },{session,lang,fixture});
   const page=await ctx.newPage();page.setDefaultTimeout(16000);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>{choices.push({lang,message:d.message()});return d.accept();});
   return {page,ctx};
 };

 const {page:a,ctx:ca}=await make(sessionA,'sv',seed,'192.0.2.21');
 const nav=async(p,hash,sel)=>{await p.evaluate(hash=>location.hash=hash,hash);await p.locator(sel).waitFor();};
 const synced=async p=>await waitFor(async()=>/^(Synkad|Synced)$/.test(await p.locator('#accountSyncState').textContent()),'account sync');
 const disclose=async p=>{
   await nav(p,'#/exercise/bench','#exerciseView');
   if(!await p.locator('#exerciseMarkersDisclosure').evaluate(node=>node.open))await p.locator('#exerciseMarkersDisclosure > summary').click();
   await p.locator('#exerciseMarkerAdd').waitFor();
 };
 const open=async(p,id=null)=>{
   await disclose(p);await p.locator(id?'[data-edit-execution-marker="'+id+'"]':'#exerciseMarkerAdd').click();
   await p.locator('#exerciseMarkerDialog').waitFor();
   assert.equal(await p.evaluate(()=>document.activeElement?.id),'exerciseMarkerClose');
 };
 const fill=async(p,date,type,note)=>{
   await p.locator('#exerciseMarkerDate').fill(date);
   await p.locator('#exerciseMarkerType').selectOption(type);
   await p.locator('#exerciseMarkerNote').fill(note);
 };
 const submit=async p=>{await p.locator('#exerciseMarkerSave').click();await p.locator('#exerciseMarkerDialog').waitFor({state:'hidden'});};
 const readLocal=async p=>p.evaluate(async()=>{
   const entries=await indexedDB.databases(),name=entries.find(x=>x.name.startsWith('gymlogg-db'))?.name;
   const db=await new Promise((ok,fail)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
   const req=r=>new Promise((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error);});
   try{
     const tx=db.transaction(['exercises','workouts','meta'],'readonly');
     const [exercises,workouts,guard]=await Promise.all([req(tx.objectStore('exercises').getAll()),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('meta').get('executionMarkerGuard'))]);
     return {exercises,workouts,guard};
   }finally{db.close();}
 });
 await a.goto(base+'/#/account');await synced(a);await waitFor(async()=>Boolean((await get())?.data?.exercises?.length),'initial upload');
 const initial=await get();assert.equal(initial.data.exercises[0].executionMarkers,undefined);
 await open(a);await fill(a,'2026-12-19','technique','  Händerna på säkerhetsbyglarna  ');await submit(a);
 await waitFor(async()=> (await get()).data.exercises[0].executionMarkers?.length===1,'device A writes first marker');
 assert.equal(writes.at(-1).body.dataSchemaVersion,10);
 let cloud=await get(),first=cloud.data.exercises[0].executionMarkers[0];
 assert.deepEqual(first,{id:first.id,date:'2026-12-19',type:'technique',note:'Händerna på säkerhetsbyglarna'});
 assert.equal(cloud.data.exercises[0].weightStepKg,1.25);
 assert.deepEqual(cloud.data.workouts,initial.data.workouts);
 assert.deepEqual((await readLocal(a)).exercises[0].em,[first]);
 // Create older date second; normalized storage order cannot depend on locale.
 await synced(a);await open(a);await fill(a,'2026-12-15','machine','  ');await submit(a);
 await waitFor(async()=> (await get()).data.exercises[0].executionMarkers?.length===2,'second marker uploaded');
 cloud=await get();const both=cloud.data.exercises[0].executionMarkers,second=both[0];
 assert.deepEqual(second,{id:second.id,date:'2026-12-15',type:'machine'});
 assert.deepEqual(both[1],first);assert.deepEqual((await readLocal(a)).exercises[0].em,both);
 const {page:b,ctx:cb}=await make(sessionB,'en',null,'192.0.2.22');
 await b.goto(base+'/#/account');await synced(b);await disclose(b);
 assert.equal(await b.locator('[data-edit-execution-marker]').count(),2);
 assert.deepEqual((await readLocal(b)).exercises[0].em,both);
 await open(b,first.id);assert.equal(await b.locator('#exerciseMarkerNote').inputValue(),first.note);
 await b.locator('#exerciseMarkerCancel').click();
 // An old protocol write cannot erase the new field; v8 continues editing weight steps.
 const beforeLegacy=await get();const legacy=structuredClone(beforeLegacy.data);delete legacy.exercises[0].executionMarkers;
 legacy.exercises[0].name='Bench renamed by old client';legacy.exercises[0].weightStepKg=0.25;
 assert.equal((await h.send('/sync',{method:'PUT',body:{data:legacy,baseRevision:beforeLegacy.revision,dataSchemaVersion:8},token:sessionA.token})).status,200);
 assert.deepEqual((await get()).data.exercises[0].executionMarkers,both);
 assert.equal((await get()).data.exercises[0].weightStepKg,0.25);
 await nav(b,'#/account','#accountView');await b.locator('#accountSyncBtn').click();await synced(b);
 assert.deepEqual((await readLocal(b)).exercises[0].em,both);assert.equal((await readLocal(b)).exercises[0].ws,0.25);
 assert.ok(choices.some(c=>c.lang==='en'&&/different data/.test(c.message)),'existing explicit conflict prompt not used');
 // An old local client rewrites a compact record without the new array.
 const eraseOldField=async (rename=null)=>b.evaluate(async(rename)=>{
   const entries=await indexedDB.databases(),name=entries.find(x=>x.name.startsWith('gymlogg-db'))?.name;
   const db=await new Promise((ok,fail)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)});
   try{await new Promise((ok,fail)=>{const tx=db.transaction('exercises','readwrite'),st=tx.objectStore('exercises'),req=st.get('bench');
    req.onsuccess=()=>{const raw=req.result;if(raw.em?.length!==2){tx.abort();return;}delete raw.em;if(rename)raw.n=rename;st.put(raw)};
    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);tx.onabort=()=>fail(tx.error||Error('compact markers missing'));
   });}finally{db.close();}
 },rename);
 await eraseOldField();
 const beforeUpgrade=await get(),previousChoices=choices.length,previousWrites=writes.length;
 // A real transaction abort on hydration must not upload or advance revision.
 await cb.addInitScript(()=>{
   if(!sessionStorage.getItem('abort-marker-hydration'))return;
   const put=IDBObjectStore.prototype.put;window.ciMarkerAbort=0;
   IDBObjectStore.prototype.put=function(value,...args){
     const result=put.call(this,value,...args);
     if(sessionStorage.getItem('abort-marker-hydration')&&this.name==='exercises'&&value?.i==='bench'&&value.em?.length===2){
       sessionStorage.removeItem('abort-marker-hydration');window.ciMarkerAbort++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
     }return result;
   };
 });
 await b.evaluate(()=>sessionStorage.setItem('abort-marker-hydration','1'));
 await b.goto(base+'/#/account');await b.reload();
 await waitFor(async()=>await b.evaluate(()=>window.ciMarkerAbort===1),'injected hydration rollback');
 await waitFor(async()=>/Execution changes could not be saved locally/.test(await b.locator('#accountStatus').textContent()),'hydration failure feedback');
 assert.deepEqual(await get(),beforeUpgrade,'failed local hydration changed cloud');
 assert.equal(writes.length,previousWrites,'failed local hydration uploaded data');
 assert.equal((await readLocal(b)).exercises[0].em,undefined);
 await b.locator('#accountSyncBtn').click();await synced(b);await disclose(b);
 assert.deepEqual((await readLocal(b)).exercises[0].em,both,'missing local field repaired');
 assert.equal(choices.length,previousChoices,'missing field alone triggered a conflict');
 assert.equal((await get()).revision,beforeUpgrade.revision,'pure hydration created a cloud revision');
 assert.equal(writes.length,previousWrites);
 // Missing field + an unrelated local change survive as one upload.
 await eraseOldField('Bench edited offline before upgrade');
 await b.goto(base+'/#/account');await b.reload();await synced(b);
 await waitFor(async()=> (await get()).data.exercises[0].name==='Bench edited offline before upgrade','local edit survived hydration');
 assert.deepEqual((await get()).data.exercises[0].executionMarkers,both);
 assert.equal(choices.length,previousChoices);
 // Explicit edit/delete preserved across independent devices and exported.
 await open(b,first.id);await fill(b,'2026-12-20','rom','Changed ROM');await submit(b);
 await waitFor(async()=> (await get()).data.exercises[0].executionMarkers?.[1]?.date==='2026-12-20','edited marker uploaded');
 await synced(b);await open(b,first.id);await b.locator('#exerciseMarkerDelete').click();await b.locator('#exerciseMarkerDialog').waitFor({state:'hidden'});
 await waitFor(async()=> (await get()).data.exercises[0].executionMarkers?.length===1,'first removed');
 await synced(b);await open(b,second.id);await b.locator('#exerciseMarkerDelete').click();await b.locator('#exerciseMarkerDialog').waitFor({state:'hidden'});
 await waitFor(async()=> (await get()).data.exercises[0].executionMarkers?.length===0,'explicit empty array uploaded');
 assert.deepEqual((await readLocal(b)).exercises[0].em,[]);
 await nav(a,'#/account','#accountView');await a.locator('#accountSyncBtn').click();await synced(a);await disclose(a);
 assert.equal(await a.locator('[data-edit-execution-marker]').count(),0);
 await nav(a,'#/account','#accountView');const dl=a.waitForEvent('download');await a.locator('#exportBtn').click();const exported=JSON.parse(readFileSync(await(await dl).path(),'utf8'));
 assert.deepEqual(exported.exercises[0].executionMarkers,[]);assert.deepEqual(exported.workouts,initial.data.workouts);
 assert.equal(exported.exercises[0].weightStepKg,0.25);
 assert.ok(!JSON.stringify(exported).includes(sessionA.token),'session leaked to export');
 assert.equal(h.sqlite.prepare("SELECT COUNT(*) AS n FROM sync_versions WHERE typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'").get().n,0);
 await ca.close();await cb.close();

 // Local guest: actual IndexedDB abort, same-profile stale-dialog write,
 // stale ordinary write, and duplicate exercise do not lose marker/history.
 const guest=await browser.newContext({viewport:{width:360,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:true});
 await guest.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await guest.addInitScript(seed=>{
   if(!localStorage.getItem('guest-markers-seeded')){
     localStorage.setItem('guest-markers-seeded','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
     localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(seed));
   }
   window.ciAbortMarker=false;window.ciAbortMarkerCount=0;
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
     const req=put.call(this,value,...args);
     if(window.ciAbortMarker&&this.name==='exercises'&&value?.i==='bench'&&value.em?.length){
       window.ciAbortMarker=false;window.ciAbortMarkerCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
     }return req;
   };
 },seed);
 const g=await guest.newPage(),stale=await guest.newPage();
 for(const p of [g,stale]){
   p.setDefaultTimeout(16000);p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
   await p.goto(base+'/#/exercise/bench');await disclose(p);
 }
 const originalGuest=await readLocal(g);
 await open(stale);await fill(stale,'2026-12-20','seat','stale attempt');
 await open(g);await fill(g,'2026-12-19','technique','Original change');
 await g.evaluate(()=>window.ciAbortMarker=true);await g.locator('#exerciseMarkerSave').click();
 await g.waitForFunction(()=>window.ciAbortMarkerCount===1&&!document.querySelector('#exerciseMarkerSave').disabled);
 assert.ok(await g.locator('#exerciseMarkerDialog').isVisible());assert.deepEqual(await readLocal(g),originalGuest,'aborted write changed durable data');
 await submit(g);const saved=await readLocal(g);assert.equal(saved.exercises[0].em.length,1);assert.deepEqual(saved.workouts,originalGuest.workouts);
 await stale.locator('#exerciseMarkerSave').click();
 await waitFor(async()=>Boolean(await stale.locator('#exerciseMarkerError').textContent()),'stale marker feedback');
 assert.deepEqual(await readLocal(g),saved,'stale marker overwrote newer data');
 await stale.locator('#exerciseMarkerCancel').click();
 await stale.locator('#editExerciseBtn').click();await stale.locator('#editExerciseName').fill('Stale ordinary edit');
 await stale.locator('#editExerciseSave').click();
 await stale.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Ladda om'));
 assert.deepEqual(await readLocal(g),saved,'ordinary stale save erased marker');
 await stale.locator('#editExerciseCancel').click();
 await g.locator('#editExerciseBtn').click();await g.locator('#editExerciseDuplicate').click();
 await g.locator('#editExerciseName').fill('Independent copy');await g.locator('#editExerciseSave').click();
 await g.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
 await g.waitForFunction(()=>location.hash!=='#/exercise/bench');
 const duplicated=await readLocal(g);
 assert.deepEqual(duplicated.exercises.find(exercise=>exercise.i==='bench').em,saved.exercises[0].em);
 assert.equal(duplicated.exercises.find(exercise=>exercise.n==='Independent copy').em,undefined);
 assert.deepEqual(duplicated.workouts,originalGuest.workouts);
 // Actual export/import round trip, including marker metadata on exercise IDs.
 await nav(g,'#/account','#accountView');
 const guestDl=g.waitForEvent('download');await g.locator('#exportBtn').click();
 const guestExport=JSON.parse(readFileSync(await(await guestDl).path(),'utf8'));
 assert.deepEqual(guestExport.exercises.find(exercise=>exercise.id==='bench').executionMarkers,saved.exercises[0].em);
 assert.equal(guestExport.exercises.find(exercise=>exercise.name==='Independent copy').executionMarkers,undefined);
 const imported=structuredClone(guestExport),target=imported.exercises.find(exercise=>exercise.id==='bench');
 const older={id:'import-early',date:'2026-12-01',type:'grip',note:'  Test  '};
 target.executionMarkers.push(older);
 imported.exercises.find(exercise=>exercise.name==='Independent copy').executionMarkers=[];
 await g.locator('#importInput').setInputFiles({name:'markers.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
 await waitFor(async()=> (await readLocal(g)).exercises.find(exercise=>exercise.i==='bench').em?.length===2,'marker JSON import');
 await g.reload();await disclose(g);
 const roundTrip=await readLocal(g);
 assert.deepEqual(roundTrip.exercises.find(exercise=>exercise.i==='bench').em,[{...older,note:'Test'},...saved.exercises[0].em]);
 assert.deepEqual(roundTrip.exercises.find(exercise=>exercise.n==='Independent copy').em,[]);
 assert.deepEqual(roundTrip.workouts,originalGuest.workouts);
 // Malformed known marker fields must not quietly turn valid history into omission.
 const invalid=structuredClone(imported);
 invalid.exercises.find(exercise=>exercise.id==='bench').executionMarkers.push({...older});
 await nav(g,'#/account','#accountView');
 await g.locator('#importInput').setInputFiles({name:'invalid-markers.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(invalid))});
 await g.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Kunde inte importera'));
 assert.deepEqual(await readLocal(g),roundTrip,'invalid marker import changed local storage');
 await guest.close();
 assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 console.log('PASS execution markers: actual Worker schema9 two devices, old schema8 weight-step compatibility, local hydrate rollback / unrelated edits, explicit empty deletion/export, encrypted revisions, IDB abort, stale tabs, independent duplicate');
 }finally{await browser?.close();server.close();h.close();}
})().catch(e=>{console.error(e);process.exit(1)});
