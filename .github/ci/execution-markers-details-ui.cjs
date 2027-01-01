'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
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
 const stamp='2025-01-01T00:00:00.000Z';
 const exercises=[{id:'leg',name:'Leg press',muscle:'Ben',loadType:'external',createdAt:stamp,executionMarkers:[{id:'marker',date:'2026-12-19',type:'technique',note:'Djupare ROM'}]}];
 const templates=[{id:'lower',name:'Lower A',exerciseIds:['leg'],createdAt:stamp}];
 const w=(day,weight,reps2)=>({id:'leg-'+day,exerciseId:'leg',date:day,loadType:'external',templateId:'lower',templateName:'Lower A',sets:[{weight,reps:8,rir:1},{weight,reps:reps2,rir:0,restSeconds:180}]});
 const workouts=[w('2026-12-01',255,6),w('2026-12-08',257.5,6),w('2026-12-12',265,6),w('2026-12-16',210,4),w('2026-12-19',210,6),w('2026-12-22',215,6),w('2026-12-30',210,7)];
 const trainingPhases=[{id:'a',name:'Phase 1',startDate:'2026-12-01',endDate:'2026-12-10',createdAt:stamp,updatedAt:stamp},{id:'b',name:'Phase 2',startDate:'2026-12-11',endDate:'2026-12-31',createdAt:stamp,updatedAt:stamp}];
 const data={exercises,workouts,templates,bodyWeights:[],trainingPhases};
 for(const lang of ['sv','en']){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'Europe/Stockholm'});
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await context.addInitScript(({data,lang})=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));},{data,lang});
  const page=await context.newPage();await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);
  const route=async hash=>page.evaluate(hash=>location.hash=hash,hash),bounds=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const panel=page.locator('#periodCompareContent'),cards=panel.locator('.pc-perf-card');
  await page.goto(base+'/#/analysis/period');await cards.first().waitFor();
  const graph=panel.locator('[data-pc-panel="graph"]');
  for(const width of [320,360,390,430]){
   await page.setViewportSize({width,height:844});
   assert.match(await cards.nth(1).innerText(),/Olika utföranden|Different execution/);
   assert.equal((await cards.nth(1).locator('.pc-delta').innerText()).trim(),'–');
   assert.match(await cards.nth(1).innerText(),/265 kg × 8[\s\S]*210 kg × 8/);
   assert.match(await panel.locator('.pc-comparison').innerText(),/–/);
   assert.match(await panel.innerText(),/Utförandet har ändrats|Execution changed/);
   if(!await graph.evaluate(el=>el.open))await graph.locator(':scope > summary').click();
   await graph.locator('.pc-chart').waitFor();
   assert.equal(await graph.locator('.pc-chart polyline').count(),3); // A old, B old, B new
   assert.equal(await graph.locator('.pc-chart circle').count(),7);
   await bounds();
  }
  await route('#/analysis/sets');const sets=page.locator('[data-analysis-detail="sets"]');await sets.locator('.p2d-set-summary').waitFor();
  for(const width of [320,360,390,430]){
   await page.setViewportSize({width,height:844});
   assert.match(await sets.locator('.p2d-set-summary').innerText(),/2\s*\/\s*2/);
   assert.match(await sets.locator('.p2d-set-meta').last().innerText(),/Samma utförande sedan|Same execution since/);
   assert.match(await sets.locator('.p2d-set-summary').innerText(),/−1[,.]5 reps/);
   assert.equal(await sets.locator('[data-p2-set-point]').count(),2);
   await bounds();
  }
  assert.deepEqual(errors,[]);
  await context.close();
 }
 console.log('PASS execution markers detail UI: period chart separate lines, suppressed invalid deltas, exact raw points, set analysis filtered by execution, no horizontal overflow in SV/EN widths 320/360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
