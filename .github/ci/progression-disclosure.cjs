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
(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'Europe/Stockholm'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 const date='2026-01-01T00:00:00.000Z',exercises=Array.from({length:42},(_,i)=>({id:'ex'+i,name:i===0?'Bänkpress':i===1?'Lutande hantelpress':'Very long exercise name number '+i,muscle:i<20?'Bröst':i<40?'Rygg':'Ben',loadType:'external',createdAt:date}));
 const make=(i,d,w,reps,templateId='upper',rir=1)=>({id:i+'-'+d+'-'+templateId,exerciseId:'ex'+i,date:d,sets:[{weight:w,reps,rir},{weight:w,reps:reps-1,rir:0}],templateId,templateName:templateId==='upper'?'Upper A':'Upper B',loadType:'external',primaryMuscle:exercises[i].muscle});
 const workouts=[];
 for(let i=0;i<40;i++){workouts.push(make(i,'2026-10-07',80,8),make(i,'2026-12-23',85,7),make(i,'2026-12-27',95,9,'other'),make(i,'2026-12-30',85,8,'upper',i===1?0:1));}
 const data={exercises,workouts,templates:[{id:'upper',name:'Upper A',exerciseIds:exercises.map(e=>e.id),createdAt:date},{id:'other',name:'Upper B',exerciseIds:['ex0'],createdAt:date}],bodyWeights:[]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>{await page.evaluate(hash=>location.hash=hash,hash);};const view=async id=>page.locator(id).waitFor();
 const p=page.locator('[data-analysis-detail="progress"]'),row=id=>p.locator('[data-p2-progress-row="'+id+'"]'),group=k=>p.locator('[data-p2-group="'+k+'"]');
 const within=async()=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const boxes=await p.locator('.p2d-progress-chevron svg').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height]}));assert.ok(boxes.every(([w,h])=>Math.abs(w-18)<1&&Math.abs(h-18)<1),JSON.stringify(boxes));};
 await page.goto(base+'/#/analysis/progress');await view('#analysisDetailView');
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await view('#accountView');await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/analysis/progress');await p.waitFor();}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await p.locator('[data-p2-field="progressPeriod"]').selectOption('3');
   await p.locator('[data-p2-field="progressSet"]').selectOption('best');await p.locator('[data-p2-field="template"]').selectOption('all');
   if(await group('Bröst').getAttribute('aria-expanded')==='false')await group('Bröst').click();
   assert.equal(await p.locator('[data-p2-progress-row]').count(),15);
   // No eager detail cards and no overgrown icons even at smallest width.
   assert.equal(await p.locator('.p2d-progress-detail:not([hidden])').count(),0);
   await row('ex0').click().catch(async()=>{await p.locator('[data-p2-field="query"]').fill('Bänkpress');await row('ex0').click();});
   assert.equal(await p.locator('.p2d-progress-detail:not([hidden])').count(),1);
   const detail=p.locator('.p2d-progress-detail:not([hidden])');let content=await detail.innerText();
   assert.match(content,/85 kg × 8/);assert.match(content,/85 kg × 7/);assert.doesNotMatch(content,/95 kg/);assert.match(content,/RIR 1/);assert.match(content,/\+1 rep/);assert.match(content,/80 kg × 8/);
   await within();
   if(width===390&&lang==='sv'){
     if(process.env.GYMLOGG_SCREENSHOT_DIR)await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v138-progress-expanded.png')});
     await detail.locator('[data-p2-ex="ex0"]').click();await view('#exerciseView');await view('#progressContent');assert.match(await page.locator('#phaseLatest').innerText(),/85|95/);
     assert.equal(await page.locator('#backBtn').innerText(),'Analys');await page.locator('#backBtn').click();await p.waitFor();assert.equal(await detail.count(),1);
   }
   await row('ex0').click();assert.equal(await detail.count(),0);
   await p.locator('[data-p2-field="query"]').fill('Lutande hantelpress');await row('ex1').waitFor();
   await row('ex1').click();content=await detail.innerText();assert.match(content,/RIR 0/);assert.match(content,/Olika RIR|Different RIR/);
   await p.locator('[data-p2-field="query"]').fill('Bänkpress');await row('ex0').waitFor();
   await p.locator('[data-p2-field="progressPeriod"]').selectOption('week');
   await row('ex0').click();content=await detail.innerText();assert.match(content,/utanför vald period|outside the selected period/);assert.match(content,/85 kg × 7/);assert.match(content,/Ingen periodtrend|No period trend/);
   await p.locator('[data-p2-field="progressSet"]').selectOption('2');await row('ex0').click();content=await detail.innerText();assert.match(content,/85 kg × 7/);assert.match(content,/85 kg × 6/);assert.match(content,/Set 2 · RIR 0/);await within();
   await p.locator('[data-p2-field="template"]').selectOption('other');await row('ex0').waitFor(); // no current-week data: only in no-data group
   await p.locator('[data-p2-field="progressPeriod"]').selectOption('3');await row('ex0').waitFor();
   if(await row('ex0').getAttribute('aria-expanded')==='false')await row('ex0').click();
   assert.match(await detail.innerText(),/95 kg × 9|95 kg × 8/);
   await p.locator('[data-p2-field="query"]').fill('');await page.waitForTimeout(220);
   await p.locator('[data-p2-field="template"]').selectOption('all');await p.locator('[data-p2-field="progressSet"]').selectOption('best');
   if(await group('Bröst').getAttribute('aria-expanded')==='false')await group('Bröst').click();
   assert.equal(await p.locator('[data-p2-progress-row]').count(),15);
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv')await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v138-progress-compact.png')});
   await p.locator('[data-p2-group-page="Bröst"][data-p2-direction="next"]').click();assert.equal(await p.locator('[data-p2-progress-row]').count(),5);
   await p.locator('[data-p2-group-page="Bröst"][data-p2-direction="prev"]').click();
   await group('Bröst').click();assert.equal(await p.locator('[data-p2-progress-row]').count(),0);
   await group('__no_matching_logs__').click();assert.equal(await p.locator('[data-p2-progress-row]').count(),2);await group('__no_matching_logs__').click();await within();
  }
 }
 assert.deepEqual(errors,[]);console.log('PASS progression disclosure, same template and exact selected set, RIR, trend, outside-range prior, no-data group, 15-row paging, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
