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
    const email='restore-safety@example.invalid',password=randomPassword();
    assert.equal((await h.send('/auth/register',{method:'POST',body:{email,password}})).status,202);
    assert.equal((await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}})).status,200);
    const login=await h.send('/auth/login',{method:'POST',body:{email,password}});assert.equal(login.status,200);
    const token=login.data.token,id=login.data.user.id;
    const empty={exercises:[],workouts:[],templates:[],activeTemplateSession:null,selectedExerciseId:null,bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
    const stamp='2026-01-01T00:00:00.000Z';
    const populated={...empty,exercises:[{id:'bench',name:'Bench',muscle:'Bröst',createdAt:stamp}],workouts:[{id:'w',exerciseId:'bench',date:'2026-01-02',sets:[{weight:50,reps:8}]}],templates:[{id:'upper',name:'Upper',exerciseIds:['bench'],createdAt:stamp,updatedAt:stamp}],cardioEntries:[{id:'c',date:'2026-01-02',activity:'bike',durationMinutes:20,createdAt:stamp,updatedAt:stamp}]};
    const put=(data,baseRevision)=>h.send('/sync',{method:'PUT',body:{data,baseRevision,dataSchemaVersion:7},token});
    assert.equal((await put(empty,0)).status,200);
    assert.equal((await put(populated,1)).status,200);
    const initial=await h.send('/sync',{token});assert.equal(initial.data.revision,2);
    const session={token,email,userId:id,emailVerified:true,revision:2,expiresAt:login.data.expiresAt};
    const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
    browser=await chromium.launch(options);
    context=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block',acceptDownloads:true});
    const errors=[],unexpected=[];let puts=0,restores=0,lists=0,loseResponse=true,manualChoices=0,approveCloud=false;
    await context.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin===base)return route.continue();
      if(url.origin==='https://gymlogg-sync.jesperlaaksonen.workers.dev'){
        if(req.method()==='PUT'&&url.pathname==='/sync')puts++;
        if(req.method()==='GET'&&url.pathname==='/sync/backups')lists++;
        const isRestore=req.method()==='POST'&&url.pathname==='/sync/restore';
        if(isRestore){restores++;assert.equal(JSON.parse(req.postData()).dataSchemaVersion,10,'restore must explicitly declare current metadata-aware schema');}
        const headers={...req.headers(),Origin:'https://jeslaa.github.io','CF-Connecting-IP':'192.0.2.2'};
        const pending=[];
        const result=await h.worker.fetch(new Request('https://example.invalid'+url.pathname,{method:req.method(),headers,body:req.postData()||undefined}),h.env,{waitUntil(p){pending.push(p)}});
        await Promise.all(pending);
        const responseHeaders={...Object.fromEntries(result.headers),'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'};
        // Run the real restore endpoint to completion: only the response
        // delivery fails. The D1 commit must be observable separately.
        if(isRestore&&loseResponse){loseResponse=false;assert.equal(result.status,200,'real restore did not commit');return route.fulfill({status:500,headers:responseHeaders,json:{error:'internal_error'}});}
        return route.fulfill({status:result.status,headers:responseHeaders,body:await result.text()});
      }
      unexpected.push(url.origin);return route.abort();
    });
    const page=await context.newPage();page.setDefaultTimeout(14000);page.on('pageerror',err=>errors.push(err.message));
    page.on('dialog',d=>{
      if(/current cloud training data|molnets nuvarande träningsdata/i.test(d.message())){manualChoices++;return approveCloud?d.accept():d.dismiss();}
      return d.dismiss();
    });
    await context.addInitScript(({data,session})=>{
      if(!localStorage.getItem('ci-seed')){
        localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));
      }
    },{data:initial.data.data,session});
    async function visible(selector){await page.locator(selector).waitFor();}
    async function markers(){return page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('gymlogg-backup-restore-pending-v1:')).map(k=>JSON.parse(localStorage.getItem(k))));}
    async function exported(){
      const download=page.waitForEvent('download');await page.locator('#exportBtn').click();
      return JSON.parse(readFileSync(await (await download).path(),'utf8'));
    }
    await page.goto(base+'/#/account');await visible('#accountView');await visible('#accountBackupDetails');
    await waitFor(async()=>await page.locator('#accountSyncState').textContent()==='Synkad','initial sync confirmed');
    const before=await exported();assert.equal(before.exercises.length,1);assert.equal(before.cardioEntries.length,1);
    assert.equal(lists,0,'backup list should load lazily');
    await page.locator('#accountBackupDetails summary').click();await visible('[data-backup-revision="1"]');assert.equal(lists,1);
    await page.locator('[data-backup-revision="1"]').click();await visible('#accountRestoreDialog');
    assert.equal(await page.locator('#accountRestorePassword').evaluate(e=>e===document.activeElement),false,'password input auto-focused');
    await page.locator('#accountRestoreCancel').click();await page.locator('#accountRestoreDialog').waitFor({state:'hidden'});assert.equal(restores,0);
    await page.locator('[data-backup-revision="1"]').click();await visible('#accountRestoreDialog');
    await page.locator('#accountRestorePassword').fill(password);await page.locator('#accountRestoreUnderstand').check();
    const beforePuts=puts;
    await page.locator('#accountRestoreConfirm').click();
    await page.locator('#accountRestoreDialog').waitFor({state:'hidden'});
    await waitFor(async()=>{const m=await markers();return m.length===1&&m[0].working===false;},'uncertain committed restore marker');
    const marker=await markers();assert.ok(!JSON.stringify(marker).includes(password));assert.ok(!JSON.stringify(marker).includes(token));
    const committed=await h.send('/sync',{token});assert.equal(committed.data.revision,3);assert.equal(committed.data.data.exercises.length,0);assert.equal(committed.data.data.cardioEntries.length,0);
    assert.equal(restores,1);assert.equal(puts,beforePuts);assert.deepEqual(await exported(),before,'ambiguous restore replaced local data');
    await page.reload();await visible('#accountView');
    await waitFor(async()=>/pausad/i.test(await page.locator('#accountStatus').textContent()),'sync paused after reload');
    await page.waitForTimeout(1800);
    assert.equal(restores,1,'restore was replayed');assert.equal(puts,beforePuts,'automatic sync overwrote committed restore after reload');assert.equal((await markers()).length,1);assert.deepEqual(await exported(),before,'pending marker did not protect local data');
    assert.deepEqual((await h.send('/sync',{token})).data,committed.data,'startup changed cloud');
    await page.locator('#accountSyncBtn').click();await waitFor(()=>manualChoices===1,'explicit cloud decision');
    await waitFor(async()=>!(await page.locator('#accountSyncBtn').isDisabled()),'manual sync cancellation');
    assert.equal((await markers()).length,1);assert.equal(puts,beforePuts);assert.equal(restores,1);assert.deepEqual(await exported(),before);
    approveCloud=true;await page.locator('#accountSyncBtn').click();await waitFor(async()=>(await markers()).length===0,'explicit cloud download clears marker');
    const resolved=await exported();assert.equal(resolved.exercises.length,0);assert.equal(resolved.workouts.length,0);assert.equal(resolved.cardioEntries.length,0);assert.equal(puts,beforePuts);assert.equal(restores,1);
    assert.deepEqual((await h.send('/sync',{token})).data,committed.data,'manual recovery unexpectedly wrote cloud');
    await page.reload();await visible('#accountView');assert.deepEqual(await exported(),resolved,'explicitly resolved restore did not survive reload');
    assert.deepEqual(errors,[],'browser JavaScript errors');assert.deepEqual(unexpected,[],'unexpected external browser requests');
    console.log('PASS actual Worker backup restore committed + response lost: persistent pending marker, no repeated restore or automatic PUT on reload, manual cancel keeps both, explicit cloud download persists and clears marker');
  }finally{if(context)await context.close();if(browser)await browser.close();server.close();h.close();}
})().catch(err=>{console.error(err.stack);server.close();process.exitCode=1;});
