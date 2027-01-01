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
 const exercises=[{id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external',createdAt:stamp},{id:'lat',name:'Lat pulldown',muscle:'Rygg',loadType:'external',createdAt:stamp},{id:'bw',name:'Pull-up',muscle:'Rygg',loadType:'bodyweight',createdAt:stamp}];
 const templates=[{id:'upper',name:'Upper A',exerciseIds:['bench','lat','bw'],createdAt:stamp},{id:'other',name:'Different template',exerciseIds:['bench'],createdAt:stamp}];
 const phases=[{id:'a',name:'Building 1',startDate:'2026-10-05',endDate:'2026-11-01',description:'First phase goal',createdAt:stamp,updatedAt:stamp},{id:'b',name:'Building 2',startDate:'2026-11-02',endDate:'2026-12-13',createdAt:stamp,updatedAt:stamp},{id:'future',name:'Future phase',startDate:'2027-02-01',endDate:'2027-03-01',createdAt:stamp,updatedAt:stamp}];
 const w=(id,day,weight,reps,rir,templateId='upper',loadType='external',note)=>({id:id+'-'+day,exerciseId:id,date:day,loadType,templateId,templateName:templateId==='upper'?'Upper A':'Different template',sets:[{weight,reps,...(rir===undefined?{}:{rir})}],primaryMuscle:id==='bench'?'Bröst':'Rygg',...(note?{note}:{})});
 const workouts=[
 w('bench','2026-10-06',72.5,8,1,'upper','external','First note'),w('bench','2026-10-10',72.5,9,1),w('bench','2026-10-20',75,8,0),w('bench','2026-10-31',77.5,8,1),
 w('bench','2026-11-03',77.5,8,1),w('bench','2026-11-15',80,8,1),w('bench','2026-12-01',80,7,0),w('bench','2026-12-12',82.5,8,1,'upper','external','Second note'),w('bench','2026-12-13',120,8,0,'other'),
 w('lat','2026-10-08',70,8,1),w('lat','2026-11-08',75,8,1),
 w('bw','2026-10-08',0,8,1,'upper','bodyweight'),w('bw','2026-10-20',0,9,1,'upper','bodyweight'),w('bw','2026-11-08',0,10,1,'upper','bodyweight'),w('bw','2026-12-10',0,12,0,'upper','bodyweight')];
 const bodyWeights=[['2026-10-05',61.1],['2026-10-30',61.6],['2026-11-02',61.65],['2026-12-12',62.1]].map(([date,weight],i)=>({id:'bw'+i,date,weight}));
 const cardioEntries=[['2026-10-06',240],['2026-11-03',450]].map(([date,durationMinutes],i)=>({id:'cardio'+i,date,activity:'treadmill_walk',durationMinutes,speedKmh:5,inclinePercent:8,createdAt:stamp,updatedAt:stamp}));
 const recovery=[{date:'2026-10-06',sleepMinutes:435,hrv:65},{date:'2026-11-03',sleepMinutes:450,hrv:68,restingHr:50}];
 const data={exercises,workouts,templates,bodyWeights,trainingPhases:phases,cardioEntries};
 await context.addInitScript(({data,recovery})=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));for(const key of ['gymlogg-garmin-history-v1','gymlogg-garmin-history-v1@guest'])localStorage.setItem(key,JSON.stringify(recovery));},{data,recovery});
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>page.evaluate(hash=>location.hash=hash,hash);
 const p=page.locator('#periodCompareContent'),field=key=>p.locator('[data-pc-field="'+key+'"]'),panel=key=>p.locator('[data-pc-panel="'+key+'"]'),summary=key=>panel(key).locator(':scope > summary');
 const ensure=async(key,open)=>{if(await panel(key).evaluate(x=>x.open)!==open)await summary(key).click();await page.waitForFunction(({key,open})=>{const el=document.querySelector('[data-pc-panel="'+key+'"]');return el?.open===open&&(open?el.querySelector('.pc-panel-body')?.childElementCount>0:el.querySelector('.pc-panel-body')?.childElementCount===0);},{key,open});};
 const bounds=async width=>{
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow');
  const controls=await p.locator('button:visible,select:visible,input:visible,summary:visible').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {w:r.width,h:r.height,x:r.x,right:r.right};}));
  assert.ok(controls.every(n=>n.w>=43.5&&n.h>=43.5&&n.x>=0&&n.right<=width+.5),JSON.stringify(controls));
  const icons=await p.locator('button svg:visible,summary svg:visible').evaluateAll(nodes=>nodes.map(svg=>{const r=svg.getBoundingClientRect(),b=svg.closest('summary,button').getBoundingClientRect();return {w:r.width,h:r.height,dy:Math.abs(r.top+r.height/2-b.top-b.height/2)};}));
  assert.ok(icons.every(e=>Math.abs(e.w-18)<1&&Math.abs(e.h-18)<1&&e.dy<2),JSON.stringify(icons));
 };
 await page.goto(base+'/#/analysis/period');await p.locator('.pc-phase-card').first().waitFor();
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await page.locator('#accountView').waitFor();await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/analysis/period');await p.waitFor();}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await ensure('periods',false);await ensure('advanced',false);await ensure('graph',false);
   const names=await p.locator('.pc-phase-card').allTextContents();assert.match(names[0],/Building 1.*28/s);assert.match(names[1],/Building 2.*42/s);
   assert.match(await p.locator('.pc-exercise-toggle').innerText(),/Bänkpress/);
   assert.match(await summary('advanced').innerText(),/Set 1.*8 reps.*Upper A/);
   const cards=p.locator('.pc-perf-card');assert.ok(await cards.first().locator('.pc-delta').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)>=24));assert.match(await cards.nth(0).innerText(),/\+5 kg[\s\S]*72[,.]5 kg × 8[\s\S]*77[,.]5 kg × 8[\s\S]*3\s*\/\s*4/);
   assert.match(await cards.nth(1).innerText(),/\+5 kg[\s\S]*77[,.]5 kg × 8[\s\S]*82[,.]5 kg × 8[\s\S]*3\s*\/\s*4/);
   assert.doesNotMatch(await cards.nth(1).innerText(),/120 kg/);assert.match(await p.locator('.pc-comparison').innerText(),/\+5 kg[\s\S]*Building 2.*Building 1/);
   assert.match(await p.locator('.pc-context').innerText(),/61[,.]65.*62[,.]1/s);assert.match(await p.locator('.pc-context').innerText(),/60 min.*75 min/s);
   assert.equal(await p.locator('.pc-chart').count(),0);assert.equal(await field('template').count(),0);await bounds(width);
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv')await p.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v148-period.png')});
   await ensure('graph',true);assert.match(await p.locator('.pc-legend').innerText(),/Building 1.*Building 2/s);assert.equal(await p.locator('.pc-chart polyline').count(),2);await bounds(width);await ensure('graph',false);
   await ensure('volume',true);assert.match(await panel('volume').innerText(),/Building 1.*Building 2/s);await ensure('volume',false);
   await ensure('cardio',true);assert.match(await panel('cardio').innerText(),/240 min|240/);assert.match(await panel('cardio').innerText(),/450/);await ensure('cardio',false);
   await ensure('recovery',true);assert.match(await panel('recovery').innerText(),/7 h 15 min/);assert.match(await panel('recovery').innerText(),/1\/28/);await ensure('recovery',false);
   await ensure('comments',true);assert.match(await panel('comments').innerText(),/Building 1[\s\S]*First note/);assert.match(await panel('comments').innerText(),/Building 2[\s\S]*Second note/);await ensure('comments',false);
   await ensure('advanced',true);await field('template').selectOption('all');await page.waitForFunction(()=>/Jämför endast samma mall|Comparing within one template/.test(document.querySelector('#periodCompareContent')?.textContent));assert.doesNotMatch(await cards.nth(1).innerText(),/120 kg/);assert.match(await cards.nth(1).innerText(),/82[,.]5 kg/);await field('template').selectOption('other');await page.waitForFunction(()=>document.querySelectorAll('.pc-perf-card')[1]?.textContent.includes('120 kg'));assert.match(await cards.nth(0).innerText(),/Inga matchande|No matching/);assert.doesNotMatch(await p.locator('.pc-comparison').innerText(),/\+\d/);await field('template').selectOption('auto');await page.waitForFunction(()=>!document.querySelectorAll('.pc-perf-card')[1]?.textContent.includes('120 kg'));await bounds(width);await ensure('advanced',false);
   await p.locator('[data-pc-action="exercise"]').click();await field('query').fill('pull-up');await p.locator('[data-pc-exercise="bw"]').click();
   assert.match(await p.locator('.pc-perf-card').nth(1).innerText(),/\+2 reps[\s\S]*10 reps[\s\S]*12 reps/);await ensure('advanced',true);assert.equal(await field('metric').inputValue(),'reps');assert.equal(await field('metric').locator('option[value=weight]').count(),0);await field('weight').selectOption('0');await ensure('advanced',false);
   await p.locator('[data-pc-action="exercise"]').click();await field('query').fill('bänk');await p.locator('[data-pc-exercise="bench"]').click();
   await ensure('periods',true);await field('bId').selectOption('future');assert.match(await p.locator('.pc-phase-card').nth(1).innerText(),/Kommande|Upcoming/);assert.match(await p.locator('.pc-perf-card').nth(1).innerText(),/Inga matchande|No matching/);await field('bId').selectOption('a');assert.ok(await p.locator('.pc-warning').isVisible());await field('bId').selectOption('b');await ensure('periods',false);
  }
 }
 await ensure('periods',true);await field('bId').selectOption('');await field('bFrom').fill('2026-12-15');assert.match(await p.innerText(),/Choose valid date ranges/);await field('bTo').fill('2026-12-31');assert.match(await p.locator('.pc-phase-card').nth(1).innerText(),/Custom period 2/);await bounds(430);
 assert.deepEqual(errors,[]);console.log('PASS period comparison: phase names/durations, exact same-template start/end, coverage, fixed weight/reps, optional chart and context, search, overlap, future/custom periods, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
