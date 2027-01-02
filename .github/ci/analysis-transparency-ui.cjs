'use strict';
// Regression for 3.4: disclosure uses the actual chart/headline selection,
// never a separate comparison or inferred historical context.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http'),{readFileSync}=require('node:fs'),{resolve,extname,sep}=require('node:path');
const root=process.env.GYMLOGG_TEST_CHECKOUT?resolve(process.env.GYMLOGG_TEST_CHECKOUT):require('./root.cjs');
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const stamp='2026-01-01T00:00:00.000Z';
const marker=(date,id)=>({id,date,type:'technique'});
const exercises=[
 {id:'bench',name:'Bänkpress',muscle:'Bröst',loadType:'external',executionMarkers:[marker('2026-12-26','m1')]},
 {id:'emptyActive',name:'Incline press',muscle:'Bröst',loadType:'external',executionMarkers:[marker('2026-12-31','m2')]},
 {id:'oneActive',name:'Chest press',muscle:'Bröst',loadType:'external',executionMarkers:[marker('2026-12-26','m3')]},
 {id:'multiple',name:'Row',muscle:'Rygg',loadType:'external'},
 {id:'bw',name:'Pullups',muscle:'Rygg',loadType:'bodyweight'},
 {id:'assist',name:'Assisted pullups',muscle:'Rygg',loadType:'assisted'},
 {id:'zero',name:'Zero load test',muscle:'Annat',loadType:'external'},
 {id:'sameDay',name:'Same day test',muscle:'Bröst',loadType:'external'},
].map(e=>({...e,createdAt:stamp}));
const templateNames={push:'Push',other:'Other program with a deliberately long template name'};
const w=(id,exerciseId,date,sets,templateId='push',loadType='external')=>({id,exerciseId,date,templateId,templateName:templateNames[templateId],...(loadType===null?{}:{loadType}),sets:sets.map(([weight,reps,rir])=>({weight,reps,...(rir===undefined?{}:{rir})}))});
const fixture={exercises,workouts:[
 w('b1','bench','2026-12-14',[[80,8,1],[77.5,8,0]]),w('b2','bench','2026-12-21',[[82.5,8,1],[80,8]]),w('b3','bench','2026-12-22',[[85,8,1]],'push',null),w('b4','bench','2026-12-27',[[75,8,0],[75,6]]),w('b5','bench','2026-12-29',[[77.5,8,0],[75,8,0]]),
 w('e1','emptyActive','2026-12-15',[[80,8]]),w('e2','emptyActive','2026-12-21',[[82.5,8]]),
 w('o1','oneActive','2026-12-21',[[80,8]]),w('o2','oneActive','2026-12-29',[[72.5,8]]),
 w('m1','multiple','2026-12-11',[[100,8]],'other'),w('m2','multiple','2026-12-20',[[105,8]],'other'),w('m3','multiple','2026-12-27',[[50,8]]),w('m4','multiple','2026-12-30',[[52.55,8]]),
 w('bw1','bw','2026-12-17',[[0,7]],'push','bodyweight'),w('bw2','bw','2026-12-21',[[5,12]],'push','bodyweight'),w('bw3','bw','2026-12-29',[[0,9]],'push','bodyweight'),
 w('as1','assist','2026-12-17',[[20,7]],'push','assisted'),w('as2','assist','2026-12-21',[[10,12]],'push','assisted'),w('as3','assist','2026-12-29',[[20,9]],'push','assisted'),
 w('z1','zero','2026-12-17',[[0,7]]),w('z2','zero','2026-12-29',[[1,8]]),
 w('s1','sameDay','2026-12-29',[[50,8]]),w('s2','sameDay','2026-12-29',[[55,8]])
],templates:Object.entries(templateNames).map(([id,name])=>({id,name,exerciseIds:exercises.map(e=>e.id),createdAt:stamp,updatedAt:stamp})),bodyWeights:[]};
(async()=>{let b;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const opt={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){opt.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;opt.args=['--no-sandbox','--disable-dev-shm-usage'];}
 b=await chromium.launch(opt);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  const ctx=await b.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm',acceptDownloads:true});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({data,lang})=>{if(localStorage.getItem('transparency-seed'))return;localStorage.setItem('transparency-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));},{data:fixture,lang});
  const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  const q=s=>p.locator(s),footer=q('#phaseCoverageDisclosure'),summary=footer.locator(':scope > summary'),body=q('#phaseCoverageBody'),graph=body.locator('.phase-coverage-graph'),selection=body.locator('.phase-coverage-selection'),detail=body.locator('.phase-coverage-detail'),scope=body.locator('.phase-coverage-scope'),delta=body.locator('.phase-coverage-delta'),endpoints=body.locator('.phase-coverage-endpoint');
  const first=()=>body.locator('.phase-coverage-endpoint[data-endpoint="first"]'),last=()=>body.locator('.phase-coverage-endpoint[data-endpoint="last"]');
  const ratio=(n,total)=>new RegExp(`\\b${n}\\s*(av|of)\\s*${total}\\b`);
  const check=async()=>{
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tag+' horizontal overflow');
   const box=await summary.boundingBox();assert.ok(box&&box.height>=43.5&&box.width>=43.5,tag+' coverage tap target');
   if(await footer.getAttribute('open')!==null){
    const overflow=await body.evaluate(el=>[el,...el.querySelectorAll('.phase-coverage-detail,.phase-coverage-endpoint,.phase-coverage-value,.phase-coverage-scope')].map(e=>({c:e.className,w:e.clientWidth,scroll:e.scrollWidth})).filter(e=>e.w>0&&e.scroll>e.w+1));
    assert.deepEqual(overflow,[],tag+' disclosure overflow');
   }
  };
  const plot=q('#phaseChartSvg path[data-execution-segment]');
  const snapshot=async()=>({paths:await plot.evaluateAll(paths=>paths.map(p=>({seg:p.dataset.executionSegment,d:p.getAttribute('d'),stroke:p.getAttribute('stroke')}))),headline:await q('#phaseLatest').innerText(),compare:await q('#phaseCompare').innerText(),change:await q('#phaseChange').innerText()});
  const setOpen=async on=>{if((await footer.getAttribute('open')!==null)!==on)await summary.click();await check();};
  const route=async id=>{await p.evaluate(id=>location.hash='#/exercise/'+id,id);await q('#progressContent').waitFor();await p.waitForFunction(name=>document.querySelector('#detailTitle')?.textContent===name,exercises.find(e=>e.id===id).name);await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));assert.equal(await footer.getAttribute('open'),null);};
  const filter=async opts=>{
   await q('#phaseFilterOpen').click();await q('#phaseFilterDialog').waitFor();
   if(opts.metric!==undefined)await q('#phaseMetric').selectOption(opts.metric);
   if(opts.set!==undefined)await q('#phaseSet').selectOption(opts.set);
   if(opts.template!==undefined)await q('#phaseTemplate').selectOption(opts.template);
   if(opts.weight!==undefined)await q('#phaseWeight').selectOption(opts.weight);
   if(opts.adjusted!==undefined)await q('#phaseAdjusted').setChecked(opts.adjusted);
   await q('#phaseFilterForm button[type="submit"]').click();await q('#phaseFilterDialog').waitFor({state:'hidden'});
  };
  const assertDelta=async expected=>{
   const headline=await q('#phaseChange').innerText();assert.match(headline,expected,tag+' headline delta');
   assert.equal(await delta.innerText(),headline,tag+' disclosure delta must exactly match headline');
  };
  const assertEndpoints=async(a,b)=>{
   assert.equal(await endpoints.count(),2,tag+' exactly two endpoints');
   assert.match(await first().innerText(),a,tag+' first endpoint');assert.match(await last().innerText(),b,tag+' last endpoint');
  };
  await p.goto(base+'/#/exercise/bench');await q('#phaseChartSvg').waitFor();
  await filter({metric:'weight'});assert.match(await q('#phaseCoverage').innerText(),ratio(4,5));
  assert.equal(await footer.getAttribute('open'),null);assert.equal(await body.isVisible(),false);assert.equal(await plot.count(),2);
  const before=await snapshot();assert.match(before.headline,/77[,.]5\s*kg/);assert.match(before.compare,/75\s*kg\s*×\s*8/);assert.match(before.change,/^\+2[,.]5\s*kg$/);
  assert.deepEqual(before.paths.map(x=>x.seg).sort(),['','2026-12-26']);assert.ok(before.paths.every(x=>(x.d.match(/L/g)||[]).length===1));
  await setOpen(true);assert.deepEqual(await snapshot(),before,tag+' expanding disclosure may not redraw/change chart or headline');
  assert.match(await graph.innerText(),ratio(4,5));assert.match(await graph.innerText(),/2\s*(utföranden|executions)/);
  assert.match(await selection.innerText(),ratio(4,8));assert.match(await scope.innerText(),/2\s*(pass|workouts)/);assert.match(await scope.innerText(),/26\s*dec|dec\s*26|26\/12|12\/26/i);
  await assertEndpoints(/75\s*kg\s*×\s*8/,/77[,.]5\s*kg\s*×\s*8/);assert.match(await first().innerText(),/27\s*dec|dec\s*27|27\/12|12\/27/i);assert.match(await last().innerText(),/29\s*dec|dec\s*29|29\/12|12\/29/i);
  for(const ep of [first(),last()])assert.match(await ep.innerText(),/set\s*1/i);
  await assertDelta(/^\+2[,.]5\s*kg$/);assert.match(await detail.innerText(),/Push/);
  assert.equal(await body.locator('.phase-coverage-entry').count(),1);assert.match(await body.locator('.phase-coverage-entry').innerText(),/85\s*kg\s*×\s*8/);assert.match(await body.locator('.phase-coverage-entry').innerText(),/belastningstyp saknas|load type.*(missing|unspecified|unknown)|missing.*load type/i);
  await setOpen(false);assert.deepEqual(await snapshot(),before);
  // The chosen primary series must remain visible and auditable when the
  // engine intentionally does not populate stats.first/last (multiple lines).
  await filter({set:'all'});await setOpen(true);assert.equal(await plot.count(),4);assert.match(await graph.innerText(),ratio(4,5));assert.match(await selection.innerText(),/8\s*(av\s*8|of\s*8|valda set|selected sets)/);assert.match(await detail.innerText(),/set\s*1/i);await assertEndpoints(/75\s*kg\s*×\s*8/,/77[,.]5\s*kg\s*×\s*8/);await assertDelta(/^\+2[,.]5\s*kg$/);await check();
  // Whole-workout volume endpoints are aggregates, not fictional Set 1.
  await filter({metric:'volume',set:'best'});await setOpen(true);assert.equal(await plot.count(),2);await assertEndpoints(/1[\s\u00a0,]?050\s*kg\s*×\s*reps/,/1[\s\u00a0,]?220\s*kg\s*×\s*reps/);for(const ep of [first(),last()]){assert.match(await ep.innerText(),/2\s*(set|sets)/i);assert.doesNotMatch(await ep.locator(':scope > span').innerText(),/set\s*1\b/i);}await assertDelta(/^\+170\s*kg\s*×\s*reps$/);await check();
  // Weight filter changes the aggregate contributors and the exact scope.
  await filter({weight:'75'});await setOpen(true);assert.match(await graph.innerText(),ratio(2,5));assert.match(await scope.innerText(),/75\s*kg/);await assertEndpoints(/1[\s\u00a0,]?050\s*kg\s*×\s*reps/,/600\s*kg\s*×\s*reps/);await assertDelta(/^[-−]450\s*kg\s*×\s*reps$/);assert.match(await first().innerText(),/2\s*sets?/);assert.match(await last().innerText(),/1\s*sets?/);await check();
  // RIR adjustment excludes missing values while keeping actual 0 RIR.
  await filter({metric:'performance',set:'best',adjusted:true,weight:''});await setOpen(true);assert.match(await selection.innerText(),ratio(4,6));assert.match(await body.innerText(),/2\s*sets?\s*(utan|excluded for missing)/i);await assertEndpoints(/75\s*kg\s*×\s*8/,/77[,.]5\s*kg\s*×\s*8/);for(const ep of [first(),last()])assert.match(await ep.innerText(),/RIR\s*0|0\s*RIR/i);await assertDelta(/^\+\d+[,.]?\d*\s*%$/);await check();
  await filter({metric:'rir',adjusted:false});await setOpen(true);assert.match(await body.innerText(),/2\s*sets?\s*(utan|excluded for missing)/i);for(const ep of [first(),last()])assert.match(await ep.innerText(),/RIR\s*0|0\s*RIR/i);await assertDelta(/^0\s*RIR$/);await check();
  await filter({metric:'weight',adjusted:false});await q('#phaseMarkerToggle').click();await setOpen(true);assert.match(await q('#phaseCoverage').innerText(),ratio(2,2));assert.match(await graph.innerText(),ratio(2,2));assert.match(await selection.innerText(),ratio(2,4));assert.equal(await plot.count(),1);assert.equal(await body.locator('.phase-coverage-entry').count(),0);await assertDelta(/^\+2[,.]5\s*kg$/);await q('#phaseMarkerToggle').click();assert.match(await graph.innerText(),ratio(4,5));await check();
  // A marker with no subsequent comparable result preserves the earlier chart.
  await route('emptyActive');await setOpen(true);assert.equal(await plot.count(),1);assert.match(await graph.innerText(),ratio(2,2));assert.equal(await q('#phaseChange').innerText(),'');assert.equal(await q('#phaseLatest').innerText(),'–');assert.equal(await endpoints.count(),0);assert.equal(await delta.count(),0);assert.ok(await body.locator('.phase-coverage-empty').isVisible());await check();
  await q('#phaseMarkerToggle').click();assert.match(await q('#phaseCoverage').innerText(),ratio(0,0));assert.equal(await plot.count(),0);assert.ok(await body.locator('.phase-coverage-empty').isVisible());await check();
  // A single active point has no comparison delta; earlier segment is not the baseline.
  await route('oneActive');await setOpen(true);assert.match(await graph.innerText(),ratio(2,2));assert.equal(await q('#phaseChange').innerText(),'');assert.equal(await delta.count(),0);assert.ok(await body.locator('.phase-coverage-empty').isVisible());assert.doesNotMatch(await detail.innerText(),/80\s*kg\s*×/);await check();
  // Latest template wins; the earlier, heavier template is a different line.
  await route('multiple');await filter({metric:'weight'});await setOpen(true);assert.match(await graph.innerText(),ratio(4,4));assert.equal(await plot.count(),2);assert.match(await detail.innerText(),/Push/);await assertEndpoints(/50\s*kg\s*×\s*8/,/52[,.]55\s*kg\s*×\s*8/);assert.doesNotMatch(await detail.innerText(),/10[05]\s*kg\s*×/);await assertDelta(/^\+2[,.]55\s*kg$/);await check();
  await filter({template:'other'});await setOpen(true);assert.match(await graph.innerText(),ratio(2,2));assert.match(await detail.innerText(),/Other program with a deliberately long template name/);await assertEndpoints(/100\s*kg\s*×\s*8/,/105\s*kg\s*×\s*8/);await assertDelta(/^\+5\s*kg$/);await check();
  // Rep-type best comparisons must keep extra weight/assistance fixed.
  for(const [id,weight] of [['bw',0],['assist',20]]){
   await route(id);await filter({metric:'reps'});await setOpen(true);assert.equal(await plot.count(),2);assert.match(await graph.innerText(),ratio(3,3));
   const extra=id==='bw'?'extra vikt|added weight':'assistans|assistance';await assertEndpoints(new RegExp(`${weight}\\s*kg\\s*(${extra})\\s*×\\s*7`),new RegExp(`${weight}\\s*kg\\s*(${extra})\\s*×\\s*9`));await assertDelta(/^\+2\s*reps$/);await check();
  }
  // Bodyweight/assistance labels above and zero external weight below are real values.
  await route('zero');await filter({metric:'weight'});await setOpen(true);await assertEndpoints(/0\s*kg\s*×\s*7/,/1\s*kg\s*×\s*8/);await assertDelta(/^\+1\s*kg$/);await check();
  // Existing local normalization merges exercise/date records; Best set must
  // not treat two sets within that single workout as two comparison endpoints.
  await route('sameDay');await filter({metric:'weight'});await setOpen(true);assert.match(await graph.innerText(),ratio(1,1));assert.match(await scope.innerText(),/1\s*(pass|workout)/);assert.equal(await endpoints.count(),1);assert.match(await first().innerText(),/55\s*kg\s*×\s*8/);assert.match(await first().innerText(),/set\s*2/i);assert.equal(await q('#phaseChange').innerText(),'');assert.equal(await delta.count(),0);assert.ok(await body.locator('.phase-coverage-empty').isVisible());await check();
  assert.deepEqual(errors,[]);await ctx.close();console.log('PASS',tag,'chart/headline unchanged; coverage, exact selected sets/delta, marker scopes, aggregate volume, RIR, no/one points, template and load series, decimals and touch/layout');
 }
}finally{await b?.close();server.close();}})().catch(e=>{console.error(e);process.exit(1)});
