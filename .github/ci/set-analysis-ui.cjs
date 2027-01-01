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
 const exercises=[{id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external',createdAt:stamp},{id:'empty',name:'Empty exercise',muscle:'Rygg',loadType:'external',createdAt:stamp}];
 const templates=[{id:'a',name:'Upper A',exerciseIds:['bench'],createdAt:stamp}];
 const w=(day,reps1,reps2,weight2=90,extra={})=>({id:'b-'+day,exerciseId:'bench',date:day,loadType:'external',templateId:'a',templateName:'Upper A',sets:[{weight:90,reps:reps1,rir:1},{weight:weight2,reps:reps2},...extra.third?[extra.third]:[]],...extra});
 const workouts=[
 w('2026-12-03',8,7),w('2026-12-10',9,7),w('2026-12-14',8,7,85),
 w('2026-12-20',8,6),w('2026-12-30',8,6,90,{sets:[{weight:90,reps:8,rir:1},{weight:90,reps:6,rir:0,restSeconds:150},{weight:87.5,reps:8}]}),
 w('2026-11-01',8,6,90,{templateId:null,templateName:'Stray old name',loadType:'assisted'}),
 ...Array.from({length:80},(_,i)=>w(new Date(Date.UTC(2025,0,i+1)).toISOString().slice(0,10),8,7))];
 const data={exercises,workouts,templates,bodyWeights:[]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>page.evaluate(hash=>location.hash=hash,hash);
 const p=page.locator('[data-analysis-detail="sets"]'),field=key=>p.locator('[data-p2-field="'+key+'"]'),nav=d=>p.locator('[data-p2-set-nav="'+d+'"]'),filters=p.locator('[data-p2-set-filters]'),info=p.locator('[data-p2-set-info]');
 await page.goto(base+'/#/analysis/sets');await p.locator('.p2d-set-panel').first().waitFor();
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await page.locator('#accountView').waitFor();await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/analysis/sets');await p.waitFor();}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await field('exerciseId').selectOption('bench');await field('setIndex').selectOption('2');
   if(await filters.getAttribute('aria-expanded')==='true')await filters.click();
   assert.equal(await field('template').isVisible(),false);
   assert.match(await p.locator('.p2d-set-table').innerText(),/90 kg.*×.*6/);
   assert.match(await p.locator('.p2d-set-table').innerText(),/RIR 0.*2:30/);
   assert.match(await p.locator('.p2d-set-table').innerText(),/Annan vikt|Different weight/);
   assert.match(await p.locator('.p2d-set-summary').innerText(),/−1[,.]8 reps/);
   assert.match(await p.locator('.p2d-set-summary').innerText(),/4\s*\/\s*5/);
   assert.equal(await p.locator('.p2d-set-zero').count(),1);
   assert.match(await p.locator('.p2d-set-point').innerText(),/8 → 6 reps/);
   assert.match(await p.locator('.p2d-set-point').innerText(),/RIR 0.*2:30/);
   assert.equal(await nav('next').isDisabled(),true);
   await nav('prev').click();await nav('prev').click();assert.match(await p.locator('.p2d-set-point').innerText(),/9 → 7 reps/);
   await p.locator('[data-p2-set-point="0"]').click();assert.match(await p.locator('.p2d-set-point').innerText(),/8 → 7 reps/);
   assert.equal(await nav('prev').isDisabled(),true);
   await field('setIndex').selectOption('3');assert.match(await p.locator('.p2d-set-summary').innerText(),/0\s*\/\s*5/);assert.equal(await p.locator('.p2d-set-chart').count(),0);
   await filters.click();assert.equal(await field('template').isVisible(),true);await field('template').selectOption('none');await field('setIndex').selectOption('2');
   assert.match(await p.locator('.p2d-set-meta').first().innerText(),/Utan mall|No template/);assert.doesNotMatch(await p.locator('.p2d-set-meta').first().innerText(),/Stray old name/);
   await field('template').selectOption('a');await field('weight').selectOption('90');await filters.click();
   if(await info.getAttribute('aria-expanded')==='false')await info.click();
   assert.equal(await p.locator('.p2d-set-method').isVisible(),true);await info.click();
   const geometry=await p.locator('button:visible,select:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {w:r.width,h:r.height,x:r.x,right:r.right};}));
   assert.ok(geometry.every(n=>n.w>=43.5&&n.h>=43.5&&n.x>=0&&n.right<=width+.5),JSON.stringify(geometry));
   const icons=await p.locator('button svg:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect(),b=el.closest('button').getBoundingClientRect();return {w:r.width,h:r.height,dy:Math.abs(r.top+r.height/2-b.top-b.height/2),dx:el.closest('[data-p2-set-nav]')?Math.abs(r.left+r.width/2-b.left-b.width/2):0};}));
   assert.ok(icons.every(e=>Math.abs(e.w-18)<1&&Math.abs(e.h-18)<1&&e.dy<2&&e.dx<2),JSON.stringify(icons));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.ok(await p.locator('.p2d-set-chart').evaluate(el=>el.getBoundingClientRect().height<=150.5));
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await page.evaluate(()=>scrollTo(0,0));await p.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v145-set-analysis.png')});}
   await field('exerciseId').selectOption('empty');assert.equal(await p.locator('.p2d-set-chart').count(),0);
   await field('exerciseId').selectOption('bench');
   if(await filters.getAttribute('aria-expanded')==='false')await filters.click();await field('template').selectOption('all');await filters.click();
  }
 }
 await route('#/analysis');await page.locator('#analysisContent').waitFor();await page.locator('[data-phase2-period="all"]').click();await page.locator('a[data-phase2-key="sets"]').click();await p.waitFor();
 assert.equal(await p.locator('[data-p2-set-point]').count()<=49,true);assert.match(await p.locator('.p2d-set-point').innerText(),/84\s*\/\s*84/);
 for(let i=0;i<4;i++)await nav('prev').click();assert.match(await p.locator('.p2d-set-point').innerText(),/80\s*\/\s*84/);
 assert.deepEqual(errors,[]);console.log('PASS set analysis actual rep changes, exact weight coverage, RIR and rest, filter interactions, point navigation, empty and large histories, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
