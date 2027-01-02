'use strict';
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const assert=require('node:assert/strict');
const root=require('./root.cjs');
const server=createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}
  try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}
  catch{res.writeHead(404);res.end();}
});
async function waitFor(fn,desc,timeout=14000){
 const deadline=Date.now()+timeout;
 while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,80));}
 throw new Error('Timed out: '+desc);
}
(async()=>{
  const {makeWorker,randomPassword,mailToken}=await import('./worker-harness.mjs');
  const h=makeWorker();let browser,context;
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port;
    const email='rollback@example.invalid',password=randomPassword();
    await h.send('/auth/register',{method:'POST',body:{email,password}});
    assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
    const login=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(login.status,200);
    const session={token:login.data.token,email,userId:login.data.user.id,emailVerified:true,revision:0,expiresAt:login.data.expiresAt};
    // CI uses Playwright's pinned Chromium. Optional explicit executable path
    // permits local test runners with an already installed Chromium binary.
    const options={headless:true};
    if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
    browser=await chromium.launch(options);
    context=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:true});
    const errors=[],unexpected=[];let puts=0;
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin===base)return route.continue();
      // Serve exactly the Worker under test without external HTTP.
      if(url.origin==='https://gymlogg-sync.jesperlaaksonen.workers.dev'){
        if(req.method()==='PUT'&&url.pathname==='/sync')puts++;
        const headers={...req.headers(),Origin:'https://jeslaa.github.io','CF-Connecting-IP':'192.0.2.2'};
        const pending=[];
        const result=await h.worker.fetch(new Request('https://example.invalid'+url.pathname,{method:req.method(),headers,body:req.postData()||undefined}),h.env,{waitUntil(p){pending.push(p)}});
        await Promise.all(pending);
        const responseHeaders={...Object.fromEntries(result.headers),'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'};
        return route.fulfill({status:result.status,headers:responseHeaders,body:await result.text()});
      }
      unexpected.push(url.origin);return route.abort();
    });
    const page=await context.newPage();page.setDefaultTimeout(14000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('dialog',d=>d.accept());
    const stamp='2026-01-01T00:00:00.000Z';
    const seed={exercises:[{id:'bench',name:'Bench',muscle:'Bröst',createdAt:stamp}],workouts:[{id:'w',exerciseId:'bench',date:'2026-01-02',sets:[{weight:50,reps:8}],increaseWeightNext:true}],templates:[{id:'upper',name:'Upper',exerciseIds:['bench'],setCounts:{bench:2},createdAt:stamp,updatedAt:stamp}],bodyWeights:[{id:'bw',date:'2026-01-02',weight:60}],trainingPhases:[{id:'bulk',name:'Bulk',startDate:'2026-01-01',createdAt:stamp,updatedAt:stamp}],cardioEntries:[{id:'c',date:'2026-01-02',activity:'bike',durationMinutes:20,createdAt:stamp,updatedAt:stamp}],cardioPlans:[{id:'p',activity:'bike',durationMinutes:25,weekdays:[1],templateIds:[],createdAt:stamp,updatedAt:stamp}]};
    await context.addInitScript(({seed,session})=>{
      if(!localStorage.getItem('ci-seed')){
        localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(seed));localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));
      }
      // Abort the real sidecar IndexedDB transaction only AFTER the main DB
      // transaction has committed and all metadata writes were enqueued.
      // No app internals are stubbed; the failure is a real IDB abort.
      window.ciAbortMetadata=false;window.ciAbortCount=0;
      const original=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(value,...args){
        const result=original.call(this,value,...args);
        if(window.ciAbortMetadata&&this.transaction.db.name.startsWith('gymlogg-metadata-db')&&value?.k==='planning-days-v7'){
          window.ciAbortMetadata=false;window.ciAbortCount++;
          const tx=this.transaction;queueMicrotask(()=>tx.abort());
        }
        return result;
      };
    },{seed,session});
    async function visible(selector){await page.locator(selector).waitFor();}
    async function snapshot(){
      return page.evaluate(async()=>{
        const all={};
        for(const entry of await indexedDB.databases()){
          if(!entry.name?.startsWith('gymlogg-'))continue;
          const db=await new Promise((ok,fail)=>{const req=indexedDB.open(entry.name);req.onsuccess=()=>ok(req.result);req.onerror=()=>fail(req.error);});
          const names=[...db.objectStoreNames], tx=db.transaction(names,'readonly');all[entry.name]={};
          await Promise.all(names.map(name=>new Promise((ok,fail)=>{const req=tx.objectStore(name).getAll();req.onsuccess=()=>{all[entry.name][name]=req.result;ok()};req.onerror=()=>fail(req.error);})));
          db.close();
        }
        return all;
      });
    }
    async function openEditor(){
      await page.locator('[data-edit-template-id="upper"]').click();await visible('#templateEditorDialog');await page.locator('#templateCardio > summary').click();
    }
    await page.goto(base+'/#/templates');await visible('#templatesView');
    await waitFor(()=>h.sqlite.prepare('SELECT revision FROM sync_data WHERE user_id=?').get(session.userId)?.revision>=1,'initial mocked cloud sync');
    // Wait for any scheduled sync retry to finish before measuring requests.
    await page.waitForTimeout(1700);
    const old=await snapshot(), baselinePuts=puts;
    assert.ok(old['gymlogg-db']?.meta,'main DB missing');assert.ok(old['gymlogg-metadata-db']?.records?.length>=3,'sidecar records missing');
    const cloudBefore=await h.send('/sync',{token:session.token});
    assert.equal(cloudBefore.data.data.templates[0].name,'Upper');
    assert.equal(cloudBefore.data.data.workouts[0].increaseWeightNext,true);
    await openEditor();
    assert.equal(await page.locator('[data-template-cardio-link=p]').isChecked(),false);
    await page.locator('#templateName').fill('Should not save');
    await page.locator('[data-template-cardio-link=p]').check();
    await page.evaluate(()=>window.ciAbortMetadata=true);
    await page.locator('#templateEditorSave').click();
    await waitFor(async()=>await page.evaluate(()=>window.ciAbortCount)===1,'injected sidecar abort');
    await waitFor(async()=>/Kunde inte spara lokalt/.test(await page.locator('#toastMessage').textContent()),'failed save feedback');
    assert.equal(await page.locator('#templateEditorBackdrop').isVisible(),true,'editor unexpectedly closed');
    assert.deepEqual(await snapshot(),old,'failed metadata write did not roll back main and sidecar stores');
    await page.waitForTimeout(1800);
    assert.equal(puts,baselinePuts,'failed local transaction scheduled cloud upload');
    assert.deepEqual((await h.send('/sync',{token:session.token})).data,cloudBefore.data,'cloud mutated on failed local save');
    await page.reload();await visible('#templatesView');
    await openEditor();
    assert.equal(await page.locator('#templateName').inputValue(),'Upper');
    assert.equal(await page.locator('[data-template-cardio-link=p]').isChecked(),false);
    await page.locator('#templateName').fill('Saved after retry');
    await page.locator('[data-template-cardio-link=p]').check();
    await page.locator('#templateEditorSave').click();
    await page.locator('#templateEditorBackdrop').waitFor({state:'hidden'});
    await waitFor(()=>h.sqlite.prepare('SELECT revision FROM sync_data WHERE user_id=?').get(session.userId)?.revision>cloudBefore.data.revision,'retry synced');
    const retry=await h.send('/sync',{token:session.token});
    assert.equal(retry.data.data.templates[0].name,'Saved after retry');
    assert.deepEqual(retry.data.data.cardioPlans[0].templateIds,['upper']);
    await page.reload();await visible('#templatesView');await openEditor();
    assert.equal(await page.locator('#templateName').inputValue(),'Saved after retry');
    assert.equal(await page.locator('[data-template-cardio-link=p]').isChecked(),true);
    await page.locator('#templateEditorCancel').click();
    console.log('PASS real app IDB metadata transaction abort: main and sidecar unchanged, no sync, reload old state, successful retry persists and syncs');
    // Import replaces the complete in-memory model before saving. A failed
    // transaction must restore that model too, not just the physical stores.
    await page.goto(base+'/#/account');await visible('#accountView');
    await page.waitForTimeout(1700);
    async function exportData(){
      const download=page.waitForEvent('download');
      await page.locator('#exportBtn').click();
      return JSON.parse(readFileSync(await (await download).path(),'utf8'));
    }
    const beforeImport=await exportData(),persistedBeforeImport=await snapshot(),putsBeforeImport=puts;
    const cloudBeforeImport=await h.send('/sync',{token:session.token});
    const imported=structuredClone(beforeImport);
    imported.templates[0].name='Imported successfully';
    imported.workouts[0].increaseWeightNext=false;
    imported.cardioPlans[0].templateIds=[];
    imported.cardioEntries[0].durationMinutes=39;
    const importData=()=>page.locator('#importInput').setInputFiles({name:'synthetic.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
    await page.evaluate(()=>window.ciAbortMetadata=true);
    await importData();
    await waitFor(async()=>await page.evaluate(()=>window.ciAbortCount)===1,'injected sidecar abort on import');
    await waitFor(async()=>/Kunde inte spara lokalt/.test(await page.locator('#toastMessage').textContent()),'failed import save feedback');
    assert.deepEqual(await snapshot(),persistedBeforeImport,'failed import did not roll back persistent stores');
    // Export without a reload: this reads the actual in-memory data model.
    assert.deepEqual(await exportData(),beforeImport,'failed import replaced in-memory model');
    await page.waitForTimeout(1800);
    assert.equal(puts,putsBeforeImport,'failed import scheduled cloud upload');
    assert.deepEqual((await h.send('/sync',{token:session.token})).data,cloudBeforeImport.data,'failed import changed cloud');
    await page.reload();await visible('#accountView');
    assert.deepEqual(await exportData(),beforeImport,'old data did not survive reload after rejected import');
    // Retry the same import without a fault and prove local/cloud/memory
    // now agree, the dirty flag was not lost and the revision advanced.
    const retryBaseline=(await h.send('/sync',{token:session.token})).data.revision;
    await importData();
    await waitFor(async()=>/Data importerades/.test(await page.locator('#toastMessage').textContent()),'successful import feedback');
    const afterImport=await exportData();
    assert.equal(afterImport.templates[0].name,'Imported successfully');
    assert.deepEqual(afterImport.cardioPlans[0].templateIds,[]);
    assert.equal(afterImport.cardioEntries[0].durationMinutes,39);
    assert.equal(afterImport.workouts[0].increaseWeightNext,false);
    await waitFor(()=>h.sqlite.prepare('SELECT revision FROM sync_data WHERE user_id=?').get(session.userId)?.revision>retryBaseline,'successful import synced');
    const cloudAfterImport=(await h.send('/sync',{token:session.token})).data.data;
    assert.equal(cloudAfterImport.templates[0].name,'Imported successfully');
    assert.deepEqual(cloudAfterImport.cardioPlans[0].templateIds,[]);
    assert.equal(cloudAfterImport.cardioEntries[0].durationMinutes,39);
    assert.equal(cloudAfterImport.workouts[0].increaseWeightNext,false);
    await page.reload();await visible('#accountView');assert.deepEqual(await exportData(),afterImport);
    assert.deepEqual(errors,[],'browser JavaScript errors');
    assert.deepEqual(unexpected,[],'unexpected external browser requests');
    console.log('PASS import transaction abort: actual in-memory export unchanged before reload, IDB and cloud unchanged, retry persists and syncs');
  }finally{if(context)await context.close();if(browser)await browser.close();server.close();h.close();}
})().catch(err=>{console.error(err.message);server.close();process.exitCode=1;});
