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
 const stamp='2025-01-01T00:00:00.000Z';
 const exercises=[['ch','Bröst','Övre bröst'],['lat','Rygg','Lats'],['row','Rygg','Övre rygg'],['leg','Ben','Framsida lår'],['delts','Axlar','Sida axel'],['bi','Biceps','Biceps'],['tri','Triceps','Långa huvudet']].map(([id,muscle,muscleRegion])=>({id,name:'Exercise '+id,muscle,muscleRegion,loadType:'external',createdAt:stamp}));
 const byId=Object.fromEntries(exercises.map(x=>[x.id,x]));
 const w=(id,day,n,rirCount=n)=>({id:id+'-'+day,exerciseId:id,date:day,loadType:'external',primaryMuscle:byId[id].muscle,primaryMuscleRegion:byId[id].muscleRegion,secondaryMuscles:id==='bi'?['Rygg']:[],sets:Array.from({length:n},(_,i)=>({weight:50,reps:8,...(i<rirCount?{rir:1}:{})}))});
 const workouts=[
 w('lat','2025-04-07',4),w('lat','2026-11-30',6),w('lat','2026-12-07',8),w('lat','2026-12-14',7),w('lat','2026-12-21',8),
 w('ch','2026-12-28',4),w('lat','2026-12-28',4,3),w('row','2026-12-30',2),w('leg','2026-12-30',5),w('delts','2026-12-30',3),w('bi','2026-12-30',2),w('tri','2026-12-30',2,0)];
 const ids=exercises.map(e=>e.id);
 const templates=[{id:'a',name:'A',exerciseIds:ids,setCounts:{ch:3,lat:3,row:1,leg:4,delts:2,bi:2,tri:2},createdAt:stamp},{id:'b',name:'B',exerciseIds:ids,setCounts:{ch:3,lat:2,row:2,leg:4,delts:2,bi:2,tri:2},createdAt:stamp}];
 const data={exercises,workouts,templates,bodyWeights:[]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));localStorage.setItem('gymlogg-days-a','[0]');localStorage.setItem('gymlogg-days-b','[2]');},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>page.evaluate(hash=>location.hash=hash,hash);
 const p=page.locator('[data-analysis-detail="volume"]'),act=(key,v)=>p.locator('[data-p2v-action="'+key+'"]'+(v===undefined?'':'[data-value="'+v+'"]')),control=key=>p.locator('[data-p2v-control="'+key+'"]'),ensure=async(key,open)=>{if((await act(key).getAttribute('aria-expanded'))!==String(open))await act(key).click();};
 const count=async()=>p.locator('.p2v-main-number').innerText();
 const geometry=async()=>{
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
  const nodes=await p.locator('button:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {w:r.width,h:r.height,x:r.x,right:r.right};}));
  assert.ok(nodes.every(n=>n.w>=43.5&&n.h>=43.5&&n.x>=0&&n.right<=430.5),JSON.stringify(nodes.filter(n=>n.w<43.5||n.h<43.5||n.x<0||n.right>430.5)));
  const icons=await p.locator('.p2v-arrow:visible').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect(),b=e.closest('button').getBoundingClientRect();return {w:r.width,h:r.height,dy:Math.abs(r.top+r.height/2-b.top-b.height/2)};}));
  assert.ok(icons.every(e=>Math.abs(e.w-18)<1&&Math.abs(e.h-18)<1&&e.dy<2),JSON.stringify(icons));
 };
 await page.goto(base+'/#/analysis/volume');await p.waitFor();await p.locator('.p2v-current-panel').waitFor();
 assert.equal(await p.locator('.p2v-history-body').count(),0);
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await page.locator('#accountView').waitFor();await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/analysis/volume');await p.waitFor();}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await ensure('history',false);
   assert.match(await count(),/22[\s\S]*34/);
   assert.equal(await page.locator('#analysisDetailRange').isVisible(),false);
   assert.match(await act('focus','Rygg').innerText(),/6\s*\/\s*8/);
   if(await act('focus','Rygg').getAttribute('aria-expanded')==='false')await act('focus','Rygg').click();
   const expanded=p.locator('.p2v-focus');
   assert.equal(await expanded.count(),1);assert.match(await expanded.innerText(),/4\s*\/\s*5/);assert.match(await expanded.innerText(),/2\s*\/\s*3/);assert.match(await expanded.innerText(),/5\/6/);
   await geometry();await act('focus','Bröst').click();assert.equal(await expanded.count(),1);assert.equal(await act('focus','Rygg').getAttribute('aria-expanded'),'false');await act('focus','Bröst').click();assert.equal(await expanded.count(),0);
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v144-volume-week.png')});}
   await ensure('history',true);await control('group').selectOption('Rygg');await act('period','4w').click();assert.equal(await p.locator('.p2v-week-point').count(),5);
   assert.match(await p.locator('.p2v-history-summary').innerText(),/7[,.]3/);
   const current=act('week','2026-12-28').first();assert.match(await current.getAttribute('class'),/is-partial/);
   await act('week','2026-12-14').first().click();assert.match(await p.locator('.p2v-selected-week').innerText(),/7/);
   await current.click();assert.match(await p.locator('.p2v-selected-week').innerText(),/Pågående vecka|Current week/);
   await geometry();
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv')await p.locator('.p2v-history-panel').screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v144-volume-history.png')});
   await act('period','week').click();assert.equal(await p.locator('.p2v-week-point').count(),1);assert.match(await p.locator('.p2v-history-summary').innerText(),/–/);assert.match(await count(),/22[\s\S]*34/);
   await act('period','all').click();await ensure('table',true);assert.equal(await p.locator('.p2v-table-row').count(),15);await act('page','1').click();assert.equal(await p.locator('.p2v-table-row').count(),15);await act('chartPage','1').click();assert.equal(await p.locator('.p2v-week-point').count(),5);
   await ensure('advanced',true);await control('weight').selectOption('50');await control('rolling').selectOption('3');await control('period').selectOption('analysis');assert.match(await p.locator('.p2v-advanced').innerText(),/Viktade setekvivalenter|Weighted set equivalents/);assert.match(await count(),/22[\s\S]*34/);await geometry();
   await ensure('advanced',false);await ensure('table',false);await ensure('history',false);
  }
 }
 await route('#/analysis');await page.locator('#analysisContent').waitFor();await page.locator('[data-phase2-period="week"]').click();await page.locator('a[data-phase2-key="volume"]').click();await p.waitFor();await ensure('history',true);await ensure('advanced',true);await control('period').selectOption('analysis');assert.equal(await p.locator('.p2v-week-point').count(),1);await page.locator('#analysisDetailView .analysis-detail-back').click();await page.locator('#analysisContent').waitFor();assert.equal(await page.locator('[data-phase2-period="week"]').getAttribute('aria-pressed'),'true');
 // Guest with no scheduled templates, no history: don't invent a plan or show a false average.
 const empty=await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await empty.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 await empty.addInitScript(()=>{localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-v1',JSON.stringify({exercises:[],workouts:[],templates:[],bodyWeights:[]}));});
 const ep=await empty.newPage();await ep.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));await ep.goto(base+'/#/analysis/volume');await ep.locator('.p2v-current-panel').waitFor();assert.match(await ep.locator('.p2v-current-panel').innerText(),/Ingen schemalagd plan|No scheduled plan/);assert.doesNotMatch(await ep.locator('.p2v-main-number').innerText(),/av|of/);await ep.locator('[data-p2v-action="history"]').click();assert.match(await ep.locator('.p2v-history-summary').innerText(),/–/);assert.ok(await ep.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await empty.close();
 assert.deepEqual(errors,[]);console.log('PASS volume weekly actual/plan/regions, RIR coverage, no fake plan/average, chart and 15-week history pagination, independent period, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
