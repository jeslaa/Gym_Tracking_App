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
 const exercises=[
 ['lat','Lat pulldown','external',true],['wide','Wide grip row with a particularly long user-defined exercise name','external',false],['close','Close grip row','external',false],['empty','Back extension','external',false],['bw','Pull-up','bodyweight',false],['assist','Assisted pull-up','assisted',false]
 ].map(([id,name,loadType,favorite],order)=>({id,name,loadType,favorite,muscle:'Rygg',order,createdAt:stamp}));
 const w=(id,day,sets,loadType='external')=>({id:id+'-'+day,exerciseId:id,date:day,loadType,sets:sets.map(([weight,reps])=>({weight,reps}))});
 const workouts=[
 w('lat','2026-12-01',[[80,7]]),w('lat','2026-12-30',[[85,7],[80,8]]),
 w('wide','2026-12-30',[[80,6],[75,8],[70,9]]),w('close','2026-12-30',[[70,6]]),
 w('bw','2026-12-30',[[0,8],[5,6]],'bodyweight'),w('assist','2026-12-30',[[20,7]],'assisted')];
 const data={exercises,workouts,templates:[],bodyWeights:[]};
 await context.addInitScript(data=>{if(localStorage.getItem('ci-seed'))return;localStorage.setItem('ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');localStorage.setItem('gymlogg-v1',JSON.stringify(data));},data);
 const page=await context.newPage();await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
 const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const route=async hash=>page.evaluate(hash=>location.hash=hash,hash);
 const group=page.locator('[data-category-toggle="Rygg"]'),list=page.locator('.exercise-compact-list'),row=id=>list.locator('[data-exercise-card-id="'+id+'"]'),star=id=>row(id).locator('[data-favorite-id]'),select=id=>row(id).locator('[data-select-id]');
 const open=async()=>{if(await group.getAttribute('aria-expanded')!=='true')await group.click();await list.waitFor();};
 await page.goto(base+'/#/categories');await group.waitFor();await open();
 for(const lang of ['sv','en']){
  if(lang==='en'){await route('#/account');await page.locator('#accountView').waitFor();await page.locator('#accountView [data-language=en]').click();await page.waitForFunction(()=>document.documentElement.lang==='en');await route('#/categories');await group.waitFor();await open();}
  for(const width of [360,390,430]){
   await page.setViewportSize({width,height:844});await open();
   assert.equal(await list.locator('.exercise-compact-row').count(),6);
   assert.equal(await list.locator('.pr-badge,.pr-pill,.exercise-icon-box').count(),0);
   assert.match(await row('lat').locator('.exercise-last').innerText(),/85 kg × 7 · 80 kg × 8/);
   assert.match(await row('wide').innerText(),/80 kg × 6 · 75 kg × 8\s*\+1 set/);
   assert.match(await row('empty').innerText(),/Inga pass ännu|No workouts yet/);
   assert.match(await row('bw').innerText(),/8 reps (KV|BW) · 5 kg (extra|added) × 6/);
   assert.match(await row('assist').innerText(),/20 kg (assistans|assistance) × 7/);
   const geometry=await list.locator('.exercise-compact-row').evaluateAll(rows=>rows.map(el=>{
    const rect=n=>n.getBoundingClientRect().toJSON(),main=el.querySelector('.exercise-select'),star=el.querySelector('.favorite-exercise-btn'),arrow=el.querySelector('.exercise-compact-arrow'),name=el.querySelector('.exercise-name'),meta=el.querySelector('.exercise-last');
    return {row:rect(el),main:rect(main),star:rect(star),starSvg:rect(star.querySelector('svg')),arrow:rect(arrow),arrowSvg:rect(arrow.querySelector('svg')),name:rect(name),meta:rect(meta),nameScroll:name.scrollWidth,nameClient:name.clientWidth,metaScroll:meta.scrollWidth,metaClient:meta.clientWidth,border:getComputedStyle(el).borderTopWidth,shadow:getComputedStyle(el).boxShadow};
   }));
   const mid=r=>[r.x+r.width/2,r.y+r.height/2];
   const aligned=(a,b)=>Math.hypot(mid(a)[0]-mid(b)[0],mid(a)[1]-mid(b)[1])<1.5;
   assert.ok(geometry.every(g=>g.row.height>=63.5&&g.main.height>=63.5&&g.star.width>=43.5&&g.star.height>=43.5&&Math.abs(g.arrow.width-26)<1&&Math.abs(g.arrowSvg.width-16)<1&&aligned(g.star,g.starSvg)&&aligned(g.arrow,g.arrowSvg)&&g.name.right<=g.star.left+1&&g.meta.right<=g.star.left+1&&g.arrow.left>=g.star.right-1&&g.name.bottom<=g.meta.top&&g.nameScroll<=g.nameClient+1&&g.metaScroll<=g.metaClient+1&&g.border==='0px'&&g.shadow==='none'),JSON.stringify(geometry));
   assert.ok(geometry.every(g=>Math.abs(g.arrow.right-geometry[0].arrow.right)<1),JSON.stringify(geometry));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(width===390&&lang==='sv'&&process.env.GYMLOGG_SCREENSHOT_DIR)await page.locator('[data-muscle-group="Rygg"]').screenshot({path:resolve(process.env.GYMLOGG_SCREENSHOT_DIR,'v146-exercises.png')});
   await star('lat').click();await page.waitForFunction(()=>document.querySelector('[data-favorite-id="lat"]')?.getAttribute('aria-pressed')==='false');assert.ok(await page.locator('#categoriesView').isVisible());
   await star('lat').click();await page.waitForFunction(()=>document.querySelector('[data-favorite-id="lat"]')?.getAttribute('aria-pressed')==='true');
   await row('lat').locator('.exercise-compact-arrow').click();await page.locator('#exerciseView').waitFor();assert.match(await page.locator('#detailTitle').innerText(),/Lat pulldown/);await page.locator('#backBtn').click();await group.waitFor();await open();
   await group.click();await list.waitFor({state:'hidden'});await open();
  }
 }
 await page.locator('#categorySearch').fill('wide grip');await page.waitForFunction(()=>document.querySelectorAll('.exercise-compact-row').length===1);assert.equal(await row('wide').count(),1);await page.locator('#categorySearch').fill('');await open();
 const ids=()=>list.locator('[data-exercise-card-id]').evaluateAll(nodes=>nodes.map(el=>el.dataset.exerciseCardId));
 // Keyboard reordering and actual long-press pointer drag both remain available.
 await select('wide').press('Alt+ArrowUp');await page.waitForFunction(()=>document.querySelector('.exercise-compact-row')?.dataset.exerciseCardId==='wide');
 await select('wide').press('Alt+ArrowDown');await page.waitForFunction(()=>document.querySelector('.exercise-compact-row')?.dataset.exerciseCardId==='lat');
 await page.clock.resume().catch(()=>{});
 await select('wide').scrollIntoViewIfNeeded();const box=await select('wide').boundingBox(),target=await select('close').boundingBox();
 await page.mouse.move(box.x+15,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(500);await page.mouse.move(target.x+15,target.y+target.height/2+5,{steps:10});await page.mouse.up();
 await page.waitForFunction(()=>[...document.querySelectorAll('.exercise-compact-row')].map(e=>e.dataset.exerciseCardId).slice(0,3).join(',')==='lat,close,wide');
 assert.deepEqual((await ids()).slice(0,3),['lat','close','wide']);
 assert.deepEqual(errors,[]);console.log('PASS flat exercise list, no PR badges, actual latest sets, long names, load types, favorites, search, navigation, keyboard and drag reorder, SV/EN widths 360/390/430');
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1)});
