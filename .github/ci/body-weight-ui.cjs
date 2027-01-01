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

 const E=require(resolve(root,'body-weight-engine.js')),today=E.day('2026-12-31');
 const weights=Array.from({length:62},(_,i)=>({id:'w'+i,date:E.key(today-70+i),weight:60+Math.round(i/7)/10})).filter(x=>x.date<'2026-12-17');
 const latest=[['2026-12-17',60],['2026-12-18',60.5],['2026-12-19',60.5],['2026-12-24',61],['2026-12-25',61.5],['2026-12-30',62],['2026-12-31',62.5]].map(([date,weight],i)=>({id:'latest'+i,date,weight}));weights.push(...latest,{id:'old',date:'2022-01-03',weight:59});
 const data={exercises:[],workouts:[],templates:[],bodyWeights:weights,trainingPhases:[{id:'building',name:'Building phase',startDate:'2026-12-01',description:'Performance',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'}]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2026-12-31T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());page.setDefaultTimeout(12000);
 const route=async hash=>{await page.evaluate(hash=>location.hash=hash,hash);};const view=async sel=>page.locator(sel).waitFor();
 const $=id=>page.locator('#'+id),history=$('bodyWeightHistory'),dialog=$('bodyWeightDialog');
 const bounds=async()=>{assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));const boxes=await page.locator('#bodyWeightView svg:not(.weight-trend-svg)').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(el=>{const r=el.getBoundingClientRect();return [r.width,r.height,el.parentElement.id,getComputedStyle(el).transform,getComputedStyle(el).width,getComputedStyle(el).height]}));assert.ok(boxes.every(([w,h])=>Math.abs(w-18)<1&&Math.abs(h-18)<1),JSON.stringify(boxes));};
 await page.goto(base+'/#/');await view('#homeBodyWeight .home-weight-card');assert.match(await $('homeTrainingPhase').innerText(),/Building phase/);assert.equal(await page.evaluate(()=>document.querySelector('#homeTrainingPhase').nextElementSibling.id),'homeBodyWeight');assert.match(await $('homeBodyWeight').innerText(),/62,5 kg/);assert.match(await $('homeBodyWeight').innerText(),/62,00 kg/);
 await page.locator('#homeBodyWeight a').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));const homeScroll=await page.evaluate(()=>scrollY);if(process.env.GYMLOGG_SCREENSHOT_DIR)await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v141-home-weight.png')});await page.locator('#homeBodyWeight a').click();await view('#bodyWeightHeading');await view('.weight-trend-svg');assert.equal(await page.locator('#navOverview').getAttribute('aria-current'),'page');assert.match(await $('bodyWeightBackBtn').innerText(),/Hem/);assert.equal(await page.locator('[data-weight-range="week"]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('#bodyWeightChart .weight-log-point').count(),3);
 await $('bodyWeightBackBtn').click();await view('#homeBodyWeight .home-weight-card');assert.equal(await page.evaluate(()=>location.hash),'#/');await page.waitForFunction(y=>Math.abs(scrollY-y)<5,homeScroll);
 await route('#/garmin/vikt');await view('.weight-trend-svg');assert.equal(await page.locator('#navGarmin').getAttribute('aria-current'),'page');assert.equal(await $('bodyWeightBackBtn').innerText(),'Garmin');
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await view('#accountView');await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/garmin/vikt');await view('.weight-trend-svg');}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await page.locator('[data-weight-range="3"]').click();await bounds();const activeColors=await page.locator('[data-weight-range]').evaluateAll(nodes=>nodes.map(el=>[el.getAttribute('aria-pressed'),getComputedStyle(el).color]));assert.deepEqual(activeColors.map(([flag,color])=>[flag,color]),[['false','rgb(163, 169, 155)'],['false','rgb(163, 169, 155)'],['true','rgb(183, 239, 69)'],['false','rgb(163, 169, 155)'],['false','rgb(163, 169, 155)']]);
   assert.match(await $('bodyWeightLatest').innerText(),/62[,.]5 kg/);
   assert.match(await $('bodyWeightAverage').innerText(),/62[,.]00 kg/);
   assert.match(await $('bodyWeightChange').innerText(),/\+1[,.]33 kg/);
   assert.match(await $('bodyWeightAverageDetail').innerText(),/3\/7/);
   assert.match(await $('bodyWeightChangeDetail').innerText(),/3\/7.*3\/7/);
   const colors=await page.locator('#bodyWeightChart .weight-actual-line,#bodyWeightChart .weight-average-line').evaluateAll(els=>els.map(x=>getComputedStyle(x).stroke));assert.deepEqual(colors,['rgb(144, 164, 191)']);assert.equal(await page.locator('#bodyWeightChart .weight-average-line').count(),0);assert.doesNotMatch(await $('bodyWeightLegend').innerText(),/7-dagarssnitt|7-day average/);
   assert.match(await $('bodyWeightPointLabel').innerText(),/62[,.]5 kg/);await $('bodyWeightPointPrev').click();assert.match(await $('bodyWeightPointLabel').innerText(),/62 kg/);await $('bodyWeightPointNext').click();
   await page.locator('[data-weight-range="1"]').click();assert.equal(await page.locator('[data-weight-range="1"]').getAttribute('aria-pressed'),'true');assert.match(await $('bodyWeightPeriodSummary').innerText(),/62[,.]5/);
   await page.locator('[data-weight-range="0"]').click();assert.ok(await page.locator('#bodyWeightChart .weight-log-point').count()<=120);assert.ok((await page.locator('#bodyWeightChart text').allTextContents()).some(t=>t.includes('22')));await bounds();
   await $('bodyWeightInfoBtn').click();assert.ok(await $('bodyWeightMethod').isVisible());await $('bodyWeightInfoBtn').click();assert.equal(await $('bodyWeightMethod').isVisible(),false);await $('bodyWeightLogBtn').click();await view('#bodyWeightDialog');assert.equal(await page.evaluate(()=>document.activeElement.id),'bodyWeightDialogClose');await bounds();await $('bodyWeightDialogClose').click();await dialog.waitFor({state:'hidden'});
   if(await $('bodyWeightHistoryToggle').getAttribute('aria-expanded')==='false')await $('bodyWeightHistoryToggle').click();
   assert.equal(await history.locator('li').count(),15);assert.equal(await $('bodyWeightHistoryPrevBtn').isDisabled(),true);
   const header=await $('bodyWeightHistoryToggle').evaluate(el=>({bg:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderTopWidth}));assert.deepEqual(header,{bg:'rgba(0, 0, 0, 0)',border:'0px'});
   const alignment=await history.locator('li').evaluateAll(nodes=>nodes.map(el=>{const [date,weight,button]=[...el.children].map(c=>c.getBoundingClientRect());return {date:date.left,weight:weight.right,button:button.left,height:button.height,aligned:date.right<=weight.left+1&&weight.right<=button.left+1&&Math.abs(weight.top+weight.height/2-(button.top+button.height/2))<2};}));
   assert.ok(alignment.every(p=>p.aligned&&p.height>=44&&Math.abs(p.button-alignment[0].button)<1&&Math.abs(p.weight-alignment[0].weight)<1),JSON.stringify(alignment));
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await $('bodyWeightHistoryToggle').evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));await page.waitForTimeout(100);await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v141-weight-history.png')});}

   await $('bodyWeightHistoryMoreBtn').click();assert.equal(await history.locator('li').count(),15);assert.match(await $('bodyWeightHistoryStatus').innerText(),/16–30/);await $('bodyWeightHistoryPrevBtn').click();await $('bodyWeightHistoryToggle').click();assert.equal(await history.locator('li').count(),0);
   if(process.env.GYMLOGG_SCREENSHOT_DIR&&width===390&&lang==='sv'){await page.evaluate(()=>scrollTo(0,0));await page.locator('[data-weight-range="3"]').click();await page.screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v140-weight.png')});}
  }
 }
 // Test real save/edit/conflict/delete/undo transitions on isolated guest data.
 const count=weights.length;
 await $('bodyWeightLogBtn').click();await $('bodyWeightDate').fill('2026-12-28');await $('bodyWeightInput').fill('61.8');
 await page.evaluate(()=>{window.weightAbortOnce=true;const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,...args){const result=original.call(this,value,...args);if(window.weightAbortOnce&&this.name==='meta'&&value?.k==='bodyWeights'){window.weightAbortOnce=false;const tx=this.transaction;queueMicrotask(()=>tx.abort());}return result;};});
 await $('bodyWeightSave').click();await page.waitForFunction(()=>document.getElementById('bodyWeightError').textContent.includes('previous measurements remain'));assert.ok(await dialog.isVisible());assert.match(await $('bodyWeightHistoryCount').innerText(),new RegExp(String(count)));
 await $('bodyWeightSave').click();await dialog.waitFor({state:'hidden'});
 if(await $('bodyWeightHistoryToggle').getAttribute('aria-expanded')==='false')await $('bodyWeightHistoryToggle').click();
 assert.match(await $('bodyWeightHistoryCount').innerText(),new RegExp(String(count+1)));
 const edited=()=>history.locator('li').filter({hasText:'61.8 kg'}).first();
 await edited().locator('button').click();assert.equal(await $('bodyWeightDate').inputValue(),'2026-12-28');assert.equal(await $('bodyWeightDeleteBtn').isVisible(),true);await $('bodyWeightDate').fill('2026-12-30');await $('bodyWeightSave').click();assert.match(await $('bodyWeightError').innerText(),/Another weight exists/);assert.ok(await dialog.isVisible());
 await $('bodyWeightDate').fill('2026-12-29');await $('bodyWeightInput').fill('61.951');await $('bodyWeightSave').click();assert.match(await $('bodyWeightError').innerText(),/no more than two decimal places/);assert.ok(await dialog.isVisible());await $('bodyWeightInput').fill('61.95');await $('bodyWeightSave').click();await dialog.waitFor({state:'hidden'});assert.match(await $('bodyWeightHistoryCount').innerText(),new RegExp(String(count+1)));
 const newRow=()=>history.locator('li').filter({hasText:'61.95 kg'}).first();
 await newRow().locator('button').click();assert.equal(await $('bodyWeightInput').inputValue(),'61.95');await $('bodyWeightDeleteBtn').click();await dialog.waitFor({state:'hidden'});assert.equal(await newRow().count(),0);await $('toastActionBtn').click();await newRow().waitFor();assert.match(await $('bodyWeightHistoryCount').innerText(),new RegExp(String(count+1)));
 await page.reload();await view('.weight-trend-svg');await $('bodyWeightHistoryToggle').click();await newRow().waitFor();assert.match(await $('bodyWeightHistoryCount').innerText(),new RegExp(String(count+1)));
 await newRow().locator('button').click();assert.equal(await $('bodyWeightInput').inputValue(),'61.95');await $('bodyWeightDialogClose').click();
 // New sparse history: Sunday and Thursday with one real previous-week weight.
 const sparse=await browser.newContext({viewport:{width:360,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'Europe/Stockholm'});
 await sparse.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 await sparse.addInitScript(()=>{if(localStorage.getItem('seed'))return;localStorage.setItem('seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify({exercises:[],workouts:[],templates:[],bodyWeights:[{id:'prev',date:'2026-12-22',weight:61.5},{id:'sun',date:'2026-12-27',weight:61.75}]}));});
 const sp=await sparse.newPage();await sp.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
 const sx=id=>sp.locator('#'+id);await sp.goto(base+'/#/hem/vikt');await sx('bodyWeightChart').locator('svg').waitFor();
 assert.match(await sx('bodyWeightAverage').innerText(),/61,75 kg/);assert.match(await sx('bodyWeightChange').innerText(),/\+0,25 kg/);
 await sx('bodyWeightLogBtn').click();await sx('bodyWeightDate').fill('2026-12-31');await sx('bodyWeightInput').fill('61,951');await sx('bodyWeightSave').click();assert.match(await sx('bodyWeightError').innerText(),/högst två decimaler/);
 await sx('bodyWeightInput').fill('61,95');await sx('bodyWeightSave').click();await sx('bodyWeightDialog').waitFor({state:'hidden'});
 for(const width of [360,390,430]){
  await sp.setViewportSize({width,height:844});
  assert.match(await sx('bodyWeightLatest').innerText(),/61,95 kg/);assert.match(await sx('bodyWeightAverage').innerText(),/61,85 kg/);assert.match(await sx('bodyWeightChange').innerText(),/\+0,35 kg/);
  assert.match(await sx('bodyWeightChangeDetail').innerText(),/2\/7.*1\/7/);
  const d=await sp.locator('.weight-actual-line').getAttribute('d');assert.equal((d.match(/M/g)||[]).length,1);assert.equal((d.match(/L/g)||[]).length,1);assert.equal(await sp.locator('.weight-log-point').count(),2);
  assert.match(await sx('bodyWeightPointLabel').innerText(),/61,95 kg/);assert.match(await sx('bodyWeightPeriodSummary').innerText(),/61,75[\s\S]*61,95/);
  assert.ok(await sp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 }
 await sp.reload();await sx('bodyWeightChart').locator('svg').waitFor();assert.match(await sx('bodyWeightLatest').innerText(),/61,95 kg/);
 await sx('bodyWeightHistoryToggle').click();await sp.locator('#bodyWeightHistory li').first().locator('button').click();assert.equal(await sx('bodyWeightInput').inputValue(),'61,95');await sx('bodyWeightDialogClose').click();
 await sx('bodyWeightBackBtn').click();await sp.locator('#homeBodyWeight .home-weight-card').waitFor();assert.match(await sx('homeBodyWeight').innerText(),/61,95 kg/);
 await sparse.close();
 assert.deepEqual(errors,[]);console.log('PASS bodyweight real app: current/previous week, chart colors and controls, all periods, no autofocus, 15-row pagination, precision, input validation, sparse actual average, connected plot, create/edit/date collision/confirmed delete/targeted undo/reload, SV/EN at 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
