'use strict';
// UI regressions for 4.1: existing analysis overview, direct favorite links,
// saved filters and owner isolation. All fixtures synthetic, network blocked.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http'),{readFileSync}=require('node:fs'),{resolve,extname,sep}=require('node:path');
const root=require('./root.cjs');
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const key='gymlogg-analysis-filters-v1';
const stamp='2026-01-01T00:00:00.000Z';
const longName='Bänkpress med en mycket lång maskinspecifik variant och modifierad teknik';
const exercises=[
 {id:'bench',name:longName,muscle:'Bröst',favorite:true,loadType:'external'},
 {id:'unknown',name:'Older unknown logs',muscle:'Rygg',favorite:true,loadType:'external'},
 {id:'marker',name:'Changed technique',muscle:'Ben',favorite:true,loadType:'external',executionMarkers:[{id:'m1',date:'2026-12-29',type:'technique'}]},
 {id:'fourth',name:'Fourth favorite',muscle:'Biceps',favorite:true,loadType:'external'},
 {id:'noLogs',name:'No logs favorite',muscle:'Axlar',favorite:true,loadType:'external'},
 {id:'recent',name:'Latest nonfavorite',muscle:'Bröst',favorite:false,loadType:'external'},
].map(x=>({...x,createdAt:stamp}));
const names={push:'Push',other:'Other program'};
const w=(id,exerciseId,date,weight,reps,templateId='push',loadType='external')=>({id,exerciseId,date,templateId,templateName:names[templateId],...(loadType===null?{}:{loadType}),sets:[{weight,reps,rir:1},{weight,reps:reps-2,rir:0}]});
const fixture={exercises,workouts:[
 w('b1','bench','2026-12-10',80,8),w('b2','bench','2026-12-20',100,8,'other'),w('b3','bench','2026-12-30',82.5,8),
 w('u1','unknown','2026-12-19',80,8),w('u2','unknown','2026-12-29',100,8,'push',null),
 w('m1','marker','2026-12-17',70,8),w('m2','marker','2026-12-28',75,8),
 w('f1','fourth','2026-12-27',22.5,8),
 w('r1','recent','2026-12-19',20,8),w('r2','recent','2026-12-31',20,9)
],templates:Object.entries(names).map(([id,name])=>({id,name,exerciseIds:exercises.map(e=>e.id),createdAt:stamp,updatedAt:stamp})),bodyWeights:[]};
const plain={...fixture,exercises:exercises.map(e=>({...e,favorite:false}))};
const empty={exercises:[],workouts:[],templates:[],bodyWeights:[]};
(async()=>{let b;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const launch={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){launch.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;launch.args=['--no-sandbox','--disable-dev-shm-usage'];}
 b=await chromium.launch(launch);
 const make=async (lang,width,data=fixture)=>{
  const ctx=await b.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({data,lang,key})=>{
   if(!localStorage.getItem('overview-ci-seed')){
    localStorage.setItem('overview-ci-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
    localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));
   }
   window.ciFilterWrites=[];const write=Storage.prototype.setItem;
   Storage.prototype.setItem=function(k,v){if(String(k).startsWith(key))window.ciFilterWrites.push(String(k));return write.call(this,k,v);};
  },{data,lang,key});
  const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date('2027-01-02T12:00:00+01:00'));
  return {ctx,p,errors};
 };
 const settle=p=>p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const route=async(p,hash,selector)=>{await p.evaluate(hash=>location.hash=hash,hash);await p.locator(selector).waitFor();await settle(p);};
 const storage=p=>p.evaluate(key=>localStorage.getItem(key),key);
 const noKeyboard=async p=>{const type=await p.evaluate(()=>document.activeElement?.tagName);assert.ok(!['INPUT','TEXTAREA'].includes(type),'unexpected keyboard focus: '+type);};
 const rowSelector='[data-analysis-exercise-id]',cardSelector='.phase2-quick-progression',modeSelector='.phase2-progression-mode';
 const overview=async p=>{await p.locator(cardSelector).waitFor();await settle(p);};
 const ids=p=>p.locator(cardSelector+' '+rowSelector).evaluateAll(rows=>rows.map(r=>r.dataset.analysisExerciseId));
 const assertPeriod=async(p,value)=>assert.equal(await p.locator('[data-phase2-period="'+value+'"]').getAttribute('aria-pressed'),'true');
 const openChart=async(p,id)=>{await p.locator('[data-analysis-exercise-id="'+id+'"]').click();await p.locator('#exerciseView').waitFor();await p.locator('#phaseChartSvg').waitFor();await settle(p);assert.equal(new URL(p.url()).hash,'#/exercise/'+encodeURIComponent(id));};
 const openFilter=async p=>{await p.locator('#phaseFilterOpen').click();await p.locator('#phaseFilterDialog').waitFor();await noKeyboard(p);};
 const closeFilter=async p=>{await p.locator('#phaseFilterClose').click();await p.locator('#phaseFilterDialog').waitFor({state:'hidden'});};
 const applyFilter=async p=>{await p.locator('#phaseFilterForm button[type=submit]').click();await p.locator('#phaseFilterDialog').waitFor({state:'hidden'});};
 const currentChart=async p=>{await openFilter(p);const entries=await p.evaluate(()=>Object.fromEntries(['phasePeriod','phaseTemplate','phaseSet','phaseMetric','phaseWeight','phaseTrend','phaseFrom','phaseTo'].map(id=>[id,document.getElementById(id).value])));await closeFilter(p);return entries;};
 const checkLayout=async(p,tag)=>{
  const result=await p.evaluate(({cardSelector,rowSelector})=>{
   const area=document.querySelector(cardSelector);
   const visible=e=>e.getClientRects().length>0;
   const targets=[...area.querySelectorAll('a,button')].filter(visible).map(e=>{const r=e.getBoundingClientRect();return [r.width,r.height];});
   const overflow=[area,...area.querySelectorAll(rowSelector+', .phase2-progression-main, .phase2-progression-main strong, .phase2-progression-main small, .phase2-progression-change')].filter(visible).filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+1).map(e=>e.className);
   const names=[...area.querySelectorAll('.phase2-progression-main strong')].map(e=>({text:e.textContent,clamp:getComputedStyle(e).webkitLineClamp,scroll:e.scrollHeight,height:e.clientHeight}));
   return {scroll:document.documentElement.scrollWidth,width:innerWidth,targets,overflow,names};
  },{cardSelector,rowSelector});
  assert.ok(result.scroll<=result.width+1,tag+' horizontal overflow');
  assert.ok(result.targets.length>=1&&result.targets.every(([w,h])=>w>=43.5&&h>=43.5),tag+' small target '+JSON.stringify(result.targets));
  assert.deepEqual(result.overflow,[],tag+' inside card overflow');assert.ok(result.names.every(n=>n.scroll<=n.height+1&&!['1','2'].includes(n.clamp)),tag+' clipped names '+JSON.stringify(result.names));
 };
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width,{ctx,p,errors}=await make(lang,width);const q=s=>p.locator(s);
  await p.goto(base+'/#/analysis');await overview(p);await noKeyboard(p);await assertPeriod(p,'3');await checkLayout(p,tag);
  assert.deepEqual(await ids(p),['bench','unknown','marker'],tag+' favorite priority, order and limit');
  assert.match(await q(modeSelector).innerText(),/Favoriter|Favorites/);
  const bench=q('[data-analysis-exercise-id=bench]'),unknown=q('[data-analysis-exercise-id=unknown]'),marker=q('[data-analysis-exercise-id=marker]');
  assert.equal(await bench.locator('.phase2-progression-main strong').textContent(),longName);
  assert.match(await bench.innerText(),/82[,.]5\s*kg\s*×\s*8/);assert.match(await bench.locator('.phase2-progression-change').innerText(),/^\+2[,.]5\s*kg$/);
  for(const [row,raw] of [[unknown,/100\s*kg\s*×\s*8/],[marker,/75\s*kg\s*×\s*8/]]){assert.match(await row.innerText(),raw);assert.match(await row.locator('.phase2-progression-change').innerText(),/Ingen jämförelse|No comparison/);}
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[],tag+' initial render wrote preferences');
  assert.equal(await storage(p),null);
  // One tap reaches the existing chart, explicit back returns exact scroll
  // and focus to the newly rendered shortcut. No filter writes on navigation.
  await bench.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-120));await settle(p);await bench.scrollIntoViewIfNeeded();await settle(p);const y=await p.evaluate(()=>scrollY);
  await openChart(p,'bench');await noKeyboard(p);assert.match(await q('#backBtn').innerText(),/Analys|Analysis/);
  assert.ok(await q('#phaseLatest').isVisible());await q('#backBtn').click();await overview(p);
  await p.waitForFunction(()=>document.activeElement?.dataset.analysisExerciseId==='bench');assert.ok(Math.abs(await p.evaluate(()=>scrollY)-y)<=2,tag+' scroll return');await noKeyboard(p);
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  // Native Back follows the same return path. Use a single case in addition
  // to the explicit button matrix, so slow CI runners remain bounded.
  if(lang==='sv'&&width===390){
   await unknown.evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-120));await settle(p);await unknown.scrollIntoViewIfNeeded();await settle(p);
   const nativeY=await p.evaluate(()=>scrollY);await openChart(p,'unknown');await p.goBack();await overview(p);
   await p.waitForFunction(()=>document.activeElement?.dataset.analysisExerciseId==='unknown');assert.ok(Math.abs((await p.evaluate(()=>scrollY))-nativeY)<=2);
  }
  await q('[data-phase2-period=week]').click();await assertPeriod(p,'week');assert.match(await bench.innerText(),/utanför perioden|outside period/);
  // Keep the all-exercises grouped page, not an inline second list.
  await q(cardSelector+' [data-phase2-key=progress]').click();await q('#analysisDetailView').waitFor();await q('[data-p2-group]').first().waitFor();
  assert.equal(new URL(p.url()).hash,'#/analysis/progress');await noKeyboard(p);
  const panel=q('[data-analysis-detail=progress]');assert.ok(await panel.locator('[data-p2-field=template]').isVisible());
  await panel.locator('[data-p2-field=template]').selectOption('push');await panel.locator('[data-p2-field=progressSet]').selectOption('2');
  await panel.locator('[data-p2-field=progressPeriod]').selectOption('6');await settle(p);assert.ok(await storage(p));
  const progressPrefs=await storage(p);await panel.locator('[data-p2-field=query]').fill('Bänkpress');await p.waitForTimeout(200);
  assert.equal(await storage(p),progressPrefs,'transient search must not persist');
  await p.reload();await panel.waitFor();await settle(p);await noKeyboard(p);
  assert.equal(await panel.locator('[data-p2-field=template]').inputValue(),'push');assert.equal(await panel.locator('[data-p2-field=progressSet]').inputValue(),'2');assert.equal(await panel.locator('[data-p2-field=progressPeriod]').inputValue(),'6');assert.equal(await panel.locator('[data-p2-field=query]').inputValue(),'');
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[],tag+' restored state wrote storage');
  await q('#analysisDetailView .analysis-detail-back').click();await overview(p);await assertPeriod(p,'6');
  // Explicit custom apply persists; merely opening/editing form does not.
  const beforeCustom=await storage(p);await q('[data-phase2-period=custom]').click();await q('#phase2From').fill('2026-12-01');await q('#phase2To').fill('2026-12-31');
  assert.equal(await storage(p),beforeCustom,'unapplied custom draft');
  await q('#phase2CustomRange button[type=submit]').click();await assertPeriod(p,'custom');
  const custom=await storage(p);assert.equal(JSON.parse(custom).overview.from,'2026-12-01');assert.equal(JSON.parse(custom).overview.to,'2026-12-31');
  await p.reload();await overview(p);await assertPeriod(p,'custom');assert.equal(await storage(p),custom);await noKeyboard(p);
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  // Restore a nondefault per-exercise chart selection after reload; this is
  // independent of overview and must not affect another exercise's defaults.
  await openChart(p,'bench');await openFilter(p);await q('#phasePeriod').selectOption('6');await q('#phaseTemplate').selectOption('push');await q('#phaseSet').selectOption('2');await q('#phaseMetric').selectOption('weight');await q('#phaseTrend').selectOption('3');await applyFilter(p);
  let c=await currentChart(p);assert.deepEqual([c.phasePeriod,c.phaseTemplate,c.phaseSet,c.phaseMetric,c.phaseTrend],['6','push','2','weight','3']);
  const applied=await storage(p);await openFilter(p);await q('#phaseMetric').selectOption('reps');await closeFilter(p);assert.equal(await storage(p),applied);
  await openFilter(p);await q('#phaseFilterReset').click();await closeFilter(p);assert.equal(await storage(p),applied,tag+' reset draft must not persist');
  await p.reload();await q('#phaseChartSvg').waitFor();await noKeyboard(p);c=await currentChart(p);assert.deepEqual([c.phasePeriod,c.phaseTemplate,c.phaseSet,c.phaseMetric,c.phaseTrend],['6','push','2','weight','3']);
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[],tag+' chart render/close wrote storage');
  await route(p,'#/analysis',cardSelector);await assertPeriod(p,'custom');await openChart(p,'marker');c=await currentChart(p);assert.deepEqual([c.phasePeriod,c.phaseTemplate,c.phaseSet,c.phaseMetric,c.phaseTrend],['3','all','best','performance','0']);
  await route(p,'#/analysis',cardSelector);await openChart(p,'bench');c=await currentChart(p);assert.equal(c.phaseMetric,'weight');assert.equal(c.phaseSet,'2');
  if(lang==='sv'&&width===390){
   await openFilter(p);await q('#phasePeriod').selectOption('custom');await q('#phaseFrom').fill('2026-12-21');await q('#phaseTo').fill('2026-12-01');
   await q('#phaseFilterForm button[type=submit]').click();assert.ok(await q('#phaseFilterDialog').isVisible());assert.match(await q('#phaseFilterError').innerText(),/giltigt datumintervall|valid date range/);
   assert.equal(await storage(p),applied);await q('#phaseFrom').fill('2026-12-01');await q('#phaseTo').fill('2026-12-31');await applyFilter(p);
   await p.reload();await q('#phaseChartSvg').waitFor();c=await currentChart(p);assert.deepEqual([c.phasePeriod,c.phaseFrom,c.phaseTo],['custom','2026-12-01','2026-12-31']);
  }
  await openFilter(p);await q('#phaseFilterReset').click();await applyFilter(p);await p.reload();await q('#phaseChartSvg').waitFor();c=await currentChart(p);assert.deepEqual([c.phasePeriod,c.phaseTemplate,c.phaseSet,c.phaseMetric,c.phaseTrend],['3','all','best','performance','0']);
  await route(p,'#/analysis',cardSelector);await assertPeriod(p,'custom');
  await checkLayout(p,tag);assert.deepEqual(errors,[]);await ctx.close();
  console.log('PASS',tag,'favorite priorities, exact raw and deltas, no false change, long names, graph and back, grouped list, overview/filter persistence and cancellation');
 }
 // Empty selected period lists user-defined favorites, no invented data.
 // No favorites fallback sorts genuinely logged exercises and quiet empty state.
 for(const [data,expect,mode] of [[plain,['recent','bench','unknown'],/Senast loggat|Recently logged/],[empty,[],/Senast loggat|Recently logged/]]){
  const {p,ctx,errors}=await make('sv',390,data);await p.goto(base+'/#/analysis');await overview(p);
  assert.deepEqual(await ids(p),expect);if(expect.length)assert.match(await p.locator(modeSelector).innerText(),mode);else assert.match(await p.locator(cardSelector).innerText(),/Inga loggningar i perioden|No logs in period/);
  await checkLayout(p,'fallback/empty');assert.deepEqual(errors,[]);await ctx.close();
 }
 // Profile owner guard, invalid preferences, and localStorage exception:
 // no accidental writing defaults on reads/render and no other profile data.
 {
  const {p,ctx,errors}=await make('en',390);await p.goto(base+'/#/analysis');await overview(p);
  await p.locator('[data-phase2-period="12"]').click();await assertPeriod(p,'12');
  const primary=await storage(p);const owner=JSON.parse(primary).owner;
  assert.equal(typeof owner,'string');assert.ok(owner.length);
  const corrupt='{oops';await p.evaluate(({key,corrupt})=>localStorage.setItem(key,corrupt),{key,corrupt});await p.reload();await overview(p);await assertPeriod(p,'3');assert.equal(await storage(p),corrupt);assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  // Wrong identity never restores valid-looking preferences.
  await p.evaluate(({key,primary})=>{const v=JSON.parse(primary);v.owner='different-profile-test';localStorage.setItem(key,JSON.stringify(v));},{key,primary});await p.reload();await overview(p);await assertPeriod(p,'3');
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  // Invalid period/date/metric values should produce safe defaults, not blank
  // controls, an exception or an implicit writeback.
  await p.evaluate(({key,primary})=>{const v=JSON.parse(primary);v.overview={period:'custom',from:'2026-02-31',to:'2026-01-01'};v.progress={templateId:'__deleted__',set:0};v.charts=[['bench',{period:'bad',metric:'bad',set:-1,weight:-100,trend:7,loadType:'bad'}]];localStorage.setItem(key,JSON.stringify(v));},{key,primary});
  await p.reload();await overview(p);await assertPeriod(p,'3');await openChart(p,'bench');const c=await currentChart(p);assert.equal(c.phaseMetric,'performance');assert.equal(c.phasePeriod,'3');assert.equal(c.phaseSet,'best');
  assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  await route(p,'#/analysis',cardSelector);
  const invalid=await storage(p);
  await p.evaluate(key=>{const write=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('Synthetic quota','QuotaExceededError');return write.call(this,k,v);};},key);
  await p.locator('[data-phase2-period="1"]').click();await assertPeriod(p,'1');assert.equal(await storage(p),invalid);
  await p.reload();await overview(p);await assertPeriod(p,'3');assert.equal(await storage(p),invalid);
  // Claiming primary profile for an owner puts the local guest into @guest.
  // Same exercise IDs across profiles must still have independent prefs.
  await p.evaluate(({key,primary,fixture})=>{
   localStorage.setItem(key,primary);localStorage.setItem('gymlogg-data-owner-v1',JSON.stringify({id:'synthetic-owner',email:'synthetic@example.invalid'}));
   localStorage.setItem('gymlogg-v1@guest',JSON.stringify(fixture));
  },{key,primary,fixture});
  await p.reload();await overview(p);await assertPeriod(p,'3');assert.deepEqual(await ids(p),['bench','unknown','marker']);assert.equal(await storage(p),primary);
  await p.locator('[data-phase2-period="1"]').click();await assertPeriod(p,'1');
  assert.equal(await storage(p),primary);assert.equal(JSON.parse(await p.evaluate(key=>localStorage.getItem(key+'@guest'),key)).overview.period,'1');
  await p.reload();await overview(p);await assertPeriod(p,'1');assert.deepEqual(await p.evaluate(()=>window.ciFilterWrites),[]);
  // Explicit empty historical scope should show actual missing favorite rows.
  await p.locator('[data-phase2-period=custom]').click();await p.locator('#phase2From').fill('2026-01-01');await p.locator('#phase2To').fill('2026-02-01');await p.locator('#phase2CustomRange button[type=submit]').click();
  assert.equal((await ids(p)).length,3);for(const row of await p.locator(cardSelector+' '+rowSelector).all())assert.match(await row.innerText(),/No logs in period/);
  assert.deepEqual(errors,[]);await ctx.close();
 }
 console.log('PASS 4.1 fallback, empty data, corrupt/invalid/foreign preferences, quota-safe session, profile-isolated guest storage, no render writebacks');
}finally{await b?.close();server.close();}})().catch(e=>{console.error(e);process.exit(1)});
