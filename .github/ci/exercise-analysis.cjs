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

 const stamp='2026-01-01T00:00:00.000Z';
 const exercises=[['bench','Bänkpress','external'],['bw','Chins','bodyweight'],['unknown','Legacy press','unknown'],['solo','Very long exercise name – bilateral incline machine press','external'],['unlinked','Unlinked exercise','external'],['flies','Flies machine','unknown']].map(([id,name,loadType])=>({id,name,loadType,muscle:'Bröst',createdAt:stamp}));
 const template=(id,name)=>({id,name,exerciseIds:exercises.map(e=>e.id),createdAt:stamp,updatedAt:stamp});
 const t=[template('upper','Upper A'),template('other','Upper B')];
 const set=(weight,reps,rir)=>({weight,reps,...(rir===undefined?{}:{rir})});
 const w=(id,exerciseId,date,sets,templateId='upper',loadType='external',rir)=>({id,exerciseId,date,sets,templateId,templateName:templateId==='upper'?'Upper A':'Upper B',loadType,...(rir===undefined?{}:{rir})});
 const workouts=[
 w('b0','bench','2026-10-07',[set(70,8,2),set(67.5,6),set(60,12,0)]),
 w('b1','bench','2026-11-02',[set(75,10,1),set(70,9,1),set(60,12,0)]),
 w('b2','bench','2026-12-10',[set(80,8,1),set(80,7,0)]),
 w('b3','bench','2026-12-23',[set(85,7,1),set(82.5,6,0)]),
 w('b4','bench','2026-12-27',[set(95,5,0),set(90,8,1)],'other'),
 w('b5','bench','2026-12-29',[set(15,9,1)],'upper','assisted'),
 w('b6','bench','2026-12-30',[set(85,8,1),set(85,6,0)]),
 w('bw1','bw','2026-12-23',[set(0,6,0),set(0,6,1)],'upper','bodyweight'),
 w('bw2','bw','2026-12-30',[set(5,6,0),set(0,8,2)],'upper','bodyweight'),
 w('u1','unknown','2026-12-23',[set(25,6)],'upper','unknown',1),
 w('u2','unknown','2026-12-30',[set(30,8)],'upper','unknown',0),
 w('s1','solo','2026-12-20',[set(30,8,1)],'other'),
 w('s2','solo','2026-12-30',[set(32.5,8,1)],'upper'),
 {...w('n1','unlinked','2026-12-23',[set(20,8,1)],null),templateName:'Old stray name'},w('n2','unlinked','2026-12-27',[set(90,8,1)],'upper'),{...w('n3','unlinked','2026-12-30',[set(20,9,1)],null),templateName:'Old stray name'},
 {...w('f1','flies','2026-12-29',[set(48.5,5)],null,'unknown'),templateName:undefined},w('f2','flies','2026-12-30',[set(48.5,6)],'other','unknown')];
 const data={exercises,workouts,templates:t,bodyWeights:[]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>{await page.evaluate(hash=>location.hash=hash,hash);const key=hash.split('/')[2],exercise=exercises.find(e=>e.id===key);if(hash.startsWith('#/exercise/')&&exercise)await page.waitForFunction(name=>document.getElementById('detailTitle')?.textContent.includes(name),exercise.name);};const view=async id=>page.locator(id).waitFor();
 const records=page.locator('#phaseRecords'),sets=page.locator('#setProgressComparison'),row=i=>sets.locator('[data-set-progress-index="'+i+'"]'),rec=key=>records.locator('[data-phase-record="'+key+'"]');
 const open=async loc=>{if(!await loc.evaluate(x=>x.open))await loc.locator(':scope > summary').click();};
 const close=async loc=>{if(await loc.evaluate(x=>x.open))await loc.locator(':scope > summary').click();};
 const bounds=async()=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const boxes=await page.locator('#progressSection .exercise-analysis-chevron').evaluateAll(nodes=>nodes.filter(el=>el.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height]}));assert.ok(boxes.every(([w,h])=>Math.abs(w-16)<1&&Math.abs(h-16)<1),JSON.stringify(boxes));};
 await page.goto(base+'/#/exercise/bench');await view('#exerciseView');await view('#progressContent');
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await view('#accountView');await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/exercise/bench');await view('#progressContent');}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await route('#/exercise/bench');await view('#progressContent');await close(records);await close(sets);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const geometry=await page.evaluate(()=>{
     const rect=id=>{const el=document.getElementById(id),r=el.getBoundingClientRect(),s=getComputedStyle(el);return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom,scroll:el.scrollWidth,client:el.clientWidth,minHeight:parseFloat(s.minHeight)};};
     const chartPanel=document.querySelector('#progressSection .phase-chart-panel').getBoundingClientRect();
     const history=document.querySelector('#exerciseView .dropdown-card--history').getBoundingClientRect();
     return {title:rect('detailTitle'),meta:rect('detailMeta'),back:rect('backBtn'),edit:rect('editExerciseBtn'),remove:rect('deleteExerciseBtn'),progress:rect('progressSection'),chart:rect('progressionChart'),stats:rect('phaseStats'),log:rect('logSection'),history:{x:history.x,w:history.width},panel:{x:chartPanel.x,w:chartPanel.width},filter:rect('phaseFilterOpen'),periods:[...document.querySelectorAll('#phasePeriodTabs button:not([hidden])')].map(e=>({label:e.textContent.trim(),height:e.getBoundingClientRect().height,minHeight:parseFloat(getComputedStyle(e).minHeight)})),viewBox:document.querySelector('#progressionChart svg')?.getAttribute('viewBox')};
   });
   assert.ok(geometry.title.y>=geometry.back.bottom-1,JSON.stringify(geometry));
   assert.ok(Math.abs((geometry.title.y+geometry.title.h/2)-(geometry.edit.y+geometry.edit.h/2))<2,JSON.stringify(geometry));
   assert.ok(Math.abs(geometry.edit.y-geometry.remove.y)<1&&geometry.title.right<=geometry.edit.x&&geometry.edit.right<=geometry.remove.x,JSON.stringify(geometry));
   assert.ok(geometry.meta.y>=Math.max(geometry.title.bottom,geometry.remove.bottom)-1&&Math.abs(geometry.meta.x-geometry.title.x)<2,JSON.stringify(geometry));
   assert.ok(Math.abs(geometry.title.x-geometry.progress.x)<2,JSON.stringify(geometry));
   for(const p of [geometry.panel,geometry.stats,geometry.log,geometry.history])assert.ok(Math.abs(p.x-geometry.progress.x)<2&&Math.abs(p.w-geometry.progress.w)<3,JSON.stringify(geometry));
   for(const p of [geometry.back,geometry.edit,geometry.remove,geometry.filter])assert.ok(p.minHeight>=44&&p.h>=43.99&&p.w>=43.99,JSON.stringify(geometry)); // floating-point DOM rect tolerance (e.g. 43.999996)
   assert.ok(geometry.periods.length>=5&&geometry.periods.every(p=>p.minHeight>=44&&p.height>=43.5),JSON.stringify(geometry.periods));assert.equal(geometry.viewBox,'0 0 330 160');assert.match(await page.locator('#backBtn').innerText(),/Hem|Home/);
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&lang==='sv'&&width===390)await page.locator('#exerciseView .detail-topbar').screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v143-header.png')});
   assert.ok(geometry.chart.w<geometry.panel.w-27,JSON.stringify(geometry));
   assert.ok(await page.locator('#logToggle .dropdown-toggle-hint').isHidden());assert.ok(await page.locator('#historyToggle .dropdown-toggle-hint').isHidden());
   const chevrons=await page.locator('#exerciseView .exercise-section-chevron').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height]}));assert.ok(chevrons.every(([w,h])=>Math.abs(w-18)<1&&Math.abs(h-18)<1),JSON.stringify(chevrons));
   if(width===390&&lang==='sv'){await page.locator('#logToggle').click();await view('#logContent');await page.locator('#logToggle').click();await page.locator('#logContent').waitFor({state:'hidden'});await page.locator('#historyToggle').click();await view('#historyContent');await page.locator('#historyToggle').click();await page.locator('#historyContent').waitFor({state:'hidden'});}

   const graph=await page.locator('#progressionChart').innerHTML();await open(page.locator('#phaseStats'));await view('#phaseStatsBody .phase-stat-grid');const stats=await page.locator('#phaseStatsBody').innerHTML();
   await open(records);await rec('weight').waitFor();
   assert.match(await rec('weight').innerText(),/95 kg × 5 reps/);
   assert.ok(await rec('repsAtWeight').isVisible());assert.equal(await records.locator('#phaseExtraRecords').evaluate(x=>x.open),false);
   assert.equal(await rec('e1rm').isVisible(),false);assert.equal(await rec('volume').isVisible(),false);
   assert.equal(await records.locator('.phase-rep-table').first().locator('[data-phase-record]').count(),3);
   await open(rec('weight'));await rec('weight').locator('.phase-stat-row').first().waitFor();assert.doesNotMatch(await rec('weight').innerText(),/Snitt|Avg\./);await close(rec('weight'));
   await open(records.locator('#phaseExtraRecords'));assert.ok(await rec('e1rm').isVisible());assert.ok(await rec('volume').isVisible());await close(records.locator('#phaseExtraRecords'));
   await open(records.locator('#phaseMoreRepRecords'));assert.ok(await rec('rep:12').isVisible());await close(records.locator('#phaseMoreRepRecords'));
   await bounds();if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await records.scrollIntoViewIfNeeded();await records.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v139-records.png')});}
   await open(sets);await row(1).waitFor();assert.match(await sets.locator('.set-progress-context').innerText(),/Upper A/);
   assert.match(await row(1).innerText(),/85 kg × 7/);assert.match(await row(1).innerText(),/85 kg × 8/);assert.match(await row(1).innerText(),/\+1 rep/);assert.match(await row(2).innerText(),/\+2[,.]5 kg/);assert.match(await row(2).innerText(),/RIR 0/);
   assert.doesNotMatch(await sets.innerText(),/95 kg|15 kg/);assert.equal(await sets.locator('.set-history-row').count(),0);
   await open(row(1));await row(1).locator('.set-history-row').first().waitFor();assert.equal(await row(1).locator('.set-history-row').count(),5);
   await open(row(2));await page.waitForFunction(()=>document.querySelectorAll('#setProgressContent .set-progress-item[open]').length===1);assert.equal(await row(1).locator('.set-history-row').count(),0);
   assert.equal(await row(2).locator('.set-history-row').count(),5);await close(row(2));
   await open(sets.locator('.set-older-history'));await open(row(3));await row(3).locator('.set-history-row').first().waitFor();assert.equal(await row(3).locator('.set-history-row').count(),2);await close(row(3));await close(sets.locator('.set-older-history'));
   await bounds();if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await sets.scrollIntoViewIfNeeded();await sets.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v139-sets.png')});}
   assert.equal(await page.locator('#progressionChart').innerHTML(),graph);assert.equal(await page.locator('#phaseStatsBody').innerHTML(),stats);await close(records);await close(sets);await close(page.locator('#phaseStats'));
   await route('#/exercise/bw');await view('#progressContent');await open(sets);assert.match(await row(1).locator('.set-progress-delta').innerText(),/Olika belastning|Different load/);assert.match(await row(2).locator('.set-progress-delta').innerText(),/\+2 reps/);assert.equal(await row(2).locator('.set-progress-delta.positive').count(),0);await open(records);await rec('weight').waitFor();assert.equal(await rec('e1rm').count(),0);assert.equal(await rec('volume').count(),0);await bounds();
   await route('#/exercise/unknown');await view('#progressContent');await open(sets);assert.match(await row(1).locator('.set-progress-delta').innerText(),/\+5\s*kg\s*\/\s*\+2\s*reps/);assert.match(await sets.innerText(),/Pass-RIR|Workout RIR/);assert.match(await sets.locator('.set-raw-comparison-label').innerText(),/Loggad skillnad|Logged difference/);assert.equal(await row(1).locator('.set-progress-delta.positive,.set-progress-delta.negative').count(),0);await bounds();
   await route('#/exercise/solo');await view('#progressContent');const long=await page.evaluate(()=>{const box=id=>document.getElementById(id).getBoundingClientRect().toJSON();const title=document.getElementById('detailTitle');return {title:box('detailTitle'),edit:box('editExerciseBtn'),remove:box('deleteExerciseBtn'),meta:box('detailMeta'),scroll:title.scrollWidth,client:title.clientWidth};});assert.ok(long.title.height>44&&long.scroll<=long.client+1&&long.title.right<=long.edit.left&&Math.abs(long.title.top-long.edit.top)<2&&long.meta.top>=Math.max(long.title.bottom,long.remove.bottom)-1,JSON.stringify(long));await bounds();if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===360&&lang==='sv'){await page.locator('#exerciseView .detail-topbar').screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v143-long-title.png')});}await open(sets);assert.match(await sets.innerText(),/Inget tidigare pass|No earlier workout/);assert.equal(await row(1).locator('.set-progress-delta').innerText(),'–');assert.doesNotMatch(await sets.innerText(),/30 kg × 8/);
   await route('#/exercise/unlinked');await view('#progressContent');await open(sets);assert.match(await sets.locator('.set-progress-context').innerText(),/Alla pass|All workouts/);assert.doesNotMatch(await sets.innerText(),/Old stray name/);assert.match(await row(1).locator('.set-progress-before').innerText(),/90 kg/);assert.match(await row(1).locator('.set-progress-delta').innerText(),/−70\s*kg\s*\/\s*\+1\s*rep/);assert.equal(await row(1).locator('.set-progress-delta.positive,.set-progress-delta.negative').count(),0);
   await route('#/exercise/flies');await view('#progressContent');await open(sets);
   assert.match(await row(1).locator('.set-progress-before').innerText(),/48[,.]5 kg × 5/);
   assert.match(await row(1).locator('.set-progress-after').innerText(),/48[,.]5 kg × 6/);
   assert.match(await row(1).locator('.set-progress-delta').innerText(),/\+1 rep/);
   assert.equal(await row(1).locator('.set-progress-delta.positive,.set-progress-delta.negative').count(),0);
   assert.match(await sets.locator('.set-progress-context').innerText(),/Alla pass|All workouts/);
   assert.doesNotMatch(await sets.innerText(),/belastningstyp saknas|load type missing|unspecified load type|No earlier workout|Inget tidigare pass/i);
   assert.equal(await sets.locator('.set-comparison-explanation').count(),0);
   await open(row(1));await row(1).locator('.set-history-row').first().waitFor();assert.equal(await row(1).locator('.set-history-row').count(),2);assert.doesNotMatch(await row(1).innerText(),/Typ saknas|Type missing/);await bounds();
  }
 }
 assert.deepEqual(errors,[]);console.log('PASS actual PRs with compact rep records and all extra records, per-set raw delta/same context/RIR/lazy last five/older sets, original chart and Statistics unchanged, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
