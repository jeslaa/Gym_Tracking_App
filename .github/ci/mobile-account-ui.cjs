'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const root=require('./root.cjs'),stamp='2026-01-01T00:00:00.000Z';
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function audit(page,sel,tag){
 const result=await page.evaluate(sel=>{
   const e=document.querySelector(sel),r=e.getBoundingClientRect();
   const visible=n=>{const b=n.getBoundingClientRect(),s=getComputedStyle(n),d=n.closest('details:not([open])');return b.width>0&&b.height>0&&s.visibility==='visible'&&!n.closest('[hidden],.visually-hidden')&&(!d||n===d||d.querySelector(':scope > summary')?.contains(n));};
   const small=[...e.querySelectorAll('button,a[href],summary,input:not([type=hidden]),textarea,select')].filter(n=>visible(n)&&!n.disabled).map(n=>{const t=['checkbox','radio'].includes(n.type)?(n.closest('label')||n.labels?.[0]||n):n,b=t.getBoundingClientRect();return {id:n.id||n.textContent.trim().slice(0,40),w:b.width,h:b.height};}).filter(n=>n.w<43.5||n.h<43.5);
   return {doc:document.documentElement.scrollWidth,w:innerWidth,scroll:e.scrollWidth,client:e.clientWidth,left:r.left,right:r.right,focus:document.activeElement?.tagName,small};
 },sel);
 assert.ok(result.doc<=result.w+1&&result.scroll<=result.client+1&&result.left>=-1&&result.right<=result.w+1,JSON.stringify({tag,result}));
 assert.ok(!['INPUT','TEXTAREA'].includes(result.focus),JSON.stringify({tag,result}));
 assert.deepEqual(result.small,[],JSON.stringify({tag,result}));
 return tag;
}
(async()=>{
 let b,h;const results=[],errors=[];try{
 const {makeWorker,randomPassword,mailToken}=await import(resolve(root,'.github/ci/worker-harness.mjs'));
 h=makeWorker();const email='mobile-audit@example.invalid',password=randomPassword();
 await h.send('/auth/register',{method:'POST',body:{email,password}});
 await h.send('/auth/verify/confirm',{method:'POST',body:{token:mailToken(h.messages[0])}});
 const login=await h.send('/auth/login',{method:'POST',body:{email,password}});
 const token=login.data.token,userId=login.data.user.id;
 const empty={exercises:[],workouts:[],templates:[],activeTemplateSession:null,selectedExerciseId:null,bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
 await h.send('/sync',{method:'PUT',body:{data:empty,baseRevision:0,dataSchemaVersion:7},token});
 await h.send('/sync',{method:'PUT',body:{data:{...empty,exercises:[{id:'bench',name:'Bench',muscle:'Bröst',createdAt:stamp}],workouts:[{id:'w',exerciseId:'bench',date:'2026-01-02',sets:[{weight:50,reps:8}]}],templates:[{id:'upper',name:'Upper',exerciseIds:['bench'],createdAt:stamp,updatedAt:stamp}],cardioEntries:[{id:'c',date:'2026-01-02',activity:'bike',durationMinutes:20,createdAt:stamp,updatedAt:stamp}]},baseRevision:1,dataSchemaVersion:7},token});
 const initial=await h.send('/sync',{token});const session={token,email,userId,emailVerified:true,revision:2,expiresAt:login.data.expiresAt};
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}b=await chromium.launch(options);
 for(const lang of ['sv','en']){
  const ctx=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',async r=>{const req=r.request(),url=new URL(req.url());if(url.origin===base)return r.continue();if(url.origin==='https://gymlogg-sync.jesperlaaksonen.workers.dev'){
   const headers={...req.headers(),Origin:'https://jeslaa.github.io','CF-Connecting-IP':'192.0.2.2'},pending=[];
   const result=await h.worker.fetch(new Request('https://example.invalid'+url.pathname,{method:req.method(),headers,body:req.postData()||undefined}),h.env,{waitUntil(p){pending.push(p)}});
   await Promise.all(pending);return r.fulfill({status:result.status,headers:{...Object.fromEntries(result.headers),'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PUT,OPTIONS'},body:await result.text()});
  }return r.abort();});
  const p=await ctx.newPage();p.setDefaultTimeout(7500);p.on('pageerror',e=>errors.push(e.message));
  await ctx.addInitScript(({data,session,lang})=>{if(localStorage.getItem('mobile-account-audit'))return;localStorage.setItem('mobile-account-audit','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));localStorage.setItem('gymlogg-account-v1',JSON.stringify(session));},{data:initial.data.data,session,lang});
  await p.goto(base+'/#/account');await p.locator('#accountBackupDetails').waitFor();
  await p.waitForFunction(()=>['Synkad','Synced'].includes(document.querySelector('#accountSyncState')?.textContent?.trim()));
  for(const w of [320,360,390,430]){
   await p.setViewportSize({width:w,height:844});const cap=async(name,sel)=>{await settle(p);results.push(await audit(p,sel,{lang,w,name}));};
   await cap('verified-account','#accountView');
   await p.locator('#accountPasswordDetails summary').click();await cap('password-change','#accountPasswordDetails');await p.locator('#accountPasswordDetails summary').click();
   await p.locator('#accountDeleteBtn').click();await cap('delete-account','#accountDeleteDialog');await p.locator('#accountDeleteCancel').click();
   const backups=p.locator('#accountBackupDetails');if(!await backups.evaluate(e=>e.open))await backups.locator('summary').click();await p.locator('[data-backup-revision="1"]').waitFor();await cap('backup-list','#accountBackupDetails');
   await p.locator('[data-backup-revision="1"]').click();await cap('restore-backup','#accountRestoreDialog');await p.locator('#accountRestoreCancel').click();await backups.locator('summary').click();
  }
  await ctx.close();
  const guest=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  await guest.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await guest.addInitScript(lang=>localStorage.setItem('gymlogg-language-v1',lang),lang);
  const a=await guest.newPage();a.on('pageerror',e=>errors.push(e.message));await a.goto(base+'/#/');await a.locator('#landingIntro').waitFor();
  for(const w of [320,360,390,430]){
   await a.setViewportSize({width:w,height:844});const cap=async(name,sel)=>{await settle(a);results.push(await audit(a,sel,{lang,w,name}));};
   await cap('landing','#accountLanding');await a.locator('#landingLogin').click();await cap('login','#landingAuth');await a.locator('#landingChange').click();await cap('register','#landingAuth');await a.locator('#landingBack').click();
  }
  for(const [hash,sel,name] of [['#/reset','#landingReset','reset'],['#/verify','#landingVerify','verify']]){
    await a.evaluate(hash=>location.hash=hash,hash);await a.locator(sel).waitFor();
    for(const w of [320,360,390,430]){await a.setViewportSize({width:w,height:844});await settle(a);results.push(await audit(a,sel,{lang,w,name}));}
  }
  await guest.close();
 }assert.deepEqual(errors,[]);assert.equal(results.length,80);console.log('PASS '+results.length+' verified account / auth layout combinations, 44px targets, no autofocus or overflow');
 }finally{await b?.close();h?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
