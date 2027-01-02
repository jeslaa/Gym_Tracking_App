'use strict';
// Regression for an uninterrupted observation graph, optional load metadata
// and exact logged differences. Records/statistics remain strict. All fixtures
// synthetic; external network blocked.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http'),{readFileSync}=require('node:fs'),{resolve,extname,sep}=require('node:path');
const root=process.env.GYMLOGG_TEST_CHECKOUT?resolve(process.env.GYMLOGG_TEST_CHECKOUT):require('./root.cjs');
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const stamp='2026-01-01T00:00:00.000Z';
const marker=(date,id)=>({id,date,type:'technique'});
const exercise=(id,name,extra={})=>({id,name,muscle:'Bröst',loadType:'external',createdAt:stamp,...extra});
const exercises=[
 exercise('flat','Known flat',{favorite:true}),exercise('single','Known single'),exercise('legacy','Unknown raw two dates',{favorite:true}),
 exercise('legacyOne','Unknown single'),exercise('mixed','Mixed known and unknown',{favorite:true}),exercise('split','Distinct templates and marker',{executionMarkers:[marker('2026-12-20','marker-split')]}),
 exercise('knownPlus','Known per-set difference'),exercise('otherWeight','Different raw recorded weight'),exercise('knownTypes','Different known load types'),
 exercise('otherTemplate','Different template'),exercise('otherMarker','Different execution',{executionMarkers:[marker('2026-12-20','marker-per-set')]}),
 exercise('missingOrdinal','Missing earlier set ordinal'),exercise('sameDay','Same-day local records'),
 exercise('oldStrict','Older confirmed prior and recent raw'),exercise('screenshot','Flies machine'),
 exercise('weightUp','Weight rises without rep change'),exercise('sameUnspecified','Same performance without optional metadata')
];
const templateNames={push:'Push',pull:'Pull'};
const w=(id,exerciseId,date,sets,loadType='external',templateId='push')=>({id,exerciseId,date,templateId,templateName:templateNames[templateId],...(loadType===null?{}:{loadType}),sets:sets.map(([weight,reps])=>({weight,reps,rir:1}))});
const fixture={exercises,workouts:[
 w('f1','flat','2026-12-01',[[80,8]]),w('f2','flat','2026-12-28',[[80,8]]),
 w('s1','single','2026-12-28',[[80,8]]),
 w('l1','legacy','2026-12-01',[[80,8],[60,6]],null),w('l2','legacy','2026-12-28',[[80,9],[60,7]],'unknown'),
 {...w('lo1','legacyOne','2026-12-26',[[80,8]],null),sets:[{weight:80,reps:8}]},
 w('m1','mixed','2026-12-01',[[80,8]]),w('m2','mixed','2026-12-16',[[80,9]]),w('m3','mixed','2026-12-28',[[80,10]],null),
 w('sp1','split','2026-12-01',[[80,8]],null),w('sp2','split','2026-12-05',[[80,9]],null),w('sp3','split','2026-12-22',[[80,10]],null),w('sp4','split','2026-12-28',[[80,11]],null,'pull'),
 w('k1','knownPlus','2026-12-01',[[80,8],[60,7]]),w('k2','knownPlus','2026-12-28',[[80,9],[60,7]]),
 w('ow1','otherWeight','2026-12-01',[[80,8]],null),w('ow2','otherWeight','2026-12-28',[[82.5,9]],null),
 w('kt1','knownTypes','2026-12-01',[[80,8]],'assisted'),w('kt2','knownTypes','2026-12-28',[[80,9]],'external'),
 w('ot1','otherTemplate','2026-12-01',[[80,8]],null),w('ot2','otherTemplate','2026-12-28',[[80,9]],null,'pull'),
 w('om1','otherMarker','2026-12-01',[[80,8]],null),w('om2','otherMarker','2026-12-28',[[80,9]],null),
 w('mo1','missingOrdinal','2026-12-01',[[80,8]],null),w('mo2','missingOrdinal','2026-12-28',[[80,9],[60,7]],null),
 w('sd1','sameDay','2026-12-28',[[80,8]],null),w('sd2','sameDay','2026-12-28',[[80,9]],null),
 w('os1','oldStrict','2026-12-01',[[80,7]]),w('os2','oldStrict','2026-12-20',[[80,8]],null),w('os3','oldStrict','2026-12-28',[[80,9]]),
 w('sc1','screenshot','2026-12-29',[[48.5,5]],null,null),w('sc2','screenshot','2027-01-01',[[48.5,6]],null,'pull'),
 w('wu1','weightUp','2026-12-29',[[48.5,6]],null,null),w('wu2','weightUp','2027-01-01',[[48.75,6]],null,'push'),
 w('su1','sameUnspecified','2026-12-29',[[48.5,6]],null,null),w('su2','sameUnspecified','2027-01-01',[[48.5,6]],null,'pull')
],templates:Object.entries(templateNames).map(([id,name])=>({id,name,exerciseIds:exercises.map(e=>e.id),createdAt:stamp,updatedAt:stamp})),bodyWeights:[]};
(async()=>{let b;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const launch={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){launch.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;launch.args=['--no-sandbox','--disable-dev-shm-usage'];}
 b=await chromium.launch(launch);
 for(const lang of (process.env.GYMLOGG_TEST_LANG?[process.env.GYMLOGG_TEST_LANG]:['sv','en']))for(const width of (process.env.GYMLOGG_TEST_WIDTH?[Number(process.env.GYMLOGG_TEST_WIDTH)]:[320,360,390,430])){
  const tag=lang+' '+width;
  const ctx=await b.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm',acceptDownloads:true});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({data,lang})=>{if(localStorage.getItem('raw-progress-seed'))return;localStorage.setItem('raw-progress-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));localStorage.setItem('gymlogg-analysis-filters-v1',JSON.stringify({owner:'guest',charts:[['screenshot',{period:'1',templateId:'all',set:1,metric:'performance',loadType:'unknown'}],['mixed',{period:'3',templateId:'all',set:'best',metric:'performance',loadType:'external'}]]}));},{data:fixture,lang});
  const p=await ctx.newPage(),errors=[];p.setDefaultTimeout(15000);p.on('pageerror',e=>errors.push(e.message));await p.clock.setFixedTime(new Date('2027-01-02T12:00:00+01:00'));
  const q=s=>p.locator(s),rawPaths=q('#phaseChartSvg path[data-raw-observation=true]'),strictPaths=q('#phaseChartSvg path[data-execution-segment]:not([data-raw-observation=true])'),chart=q('#phaseChartSvg');
  const rawLabel=/Loggad vikt.*rådata|Logged weight.*raw data/i;
  const noCompare=/Ingen jämförelse|No comparison|rådata|raw data|belastningstyp saknas|load type missing/i;
  const route=async (hash,selector)=>{await p.evaluate(hash=>location.hash=hash,hash);await q(selector).waitFor();await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));};
  const goExercise=async id=>{await route('#/exercise/'+id,'#progressContent');await p.waitForFunction(name=>document.querySelector('#detailTitle')?.textContent===name,exercises.find(e=>e.id===id).name);};
  const exportData=async()=>{await route('#/account','#accountView');const dl=p.waitForEvent('download');await q('#exportBtn').click();return JSON.parse(readFileSync(await(await dl).path(),'utf8'));};
  const check=async(control=null)=>{
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tag+' horizontal overflow');
   assert.ok(!['INPUT','TEXTAREA'].includes(await p.evaluate(()=>document.activeElement?.tagName)),tag+' unexpected text focus');
   if(control&&await control.isVisible()){const r=await control.boundingBox();assert.ok(r.height>=43.5&&r.width>=43.5,tag+' short hit target '+JSON.stringify(r));}
  };
  const filter=async opts=>{
   await q('#phaseFilterOpen').click();await q('#phaseFilterDialog').waitFor();await check();
   if(opts.period!==undefined)await q('#phasePeriod').selectOption(opts.period);
   if(opts.from!==undefined)await q('#phaseFrom').fill(opts.from);
   if(opts.to!==undefined)await q('#phaseTo').fill(opts.to);
   if(opts.metric!==undefined)await q('#phaseMetric').selectOption(opts.metric);
   if(opts.loadType!==undefined)await q('#phaseLoadType').selectOption(opts.loadType);
   if(opts.template!==undefined)await q('#phaseTemplate').selectOption(opts.template);
   if(opts.weight!==undefined)await q('#phaseWeight').selectOption(opts.weight);
   if(opts.set!==undefined)await q('#phaseSet').selectOption(opts.set);
   if(opts.adjusted!==undefined)await q('#phaseAdjusted').setChecked(opts.adjusted);
   await q('#phaseFilterForm button[type=submit]').click();await q('#phaseFilterDialog').waitFor({state:'hidden'});await check();
  };
  const getFilters=async()=>{await q('#phaseFilterOpen').click();await q('#phaseFilterDialog').waitFor();const values=await p.evaluate(()=>Object.fromEntries(['phasePeriod','phaseTemplate','phaseSet','phaseMetric','phaseWeight','phaseFrom','phaseTo'].map(id=>[id,document.getElementById(id).value])));await q('#phaseFilterClose').click();await q('#phaseFilterDialog').waitFor({state:'hidden'});return values;};
  const xy=async locator=>{const d=await locator.getAttribute('d');return [...d.matchAll(/([ML])\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map(m=>({command:m[1],x:Number(m[2]),y:Number(m[3])}));};
  const flat=async locator=>{const points=await xy(locator);assert.deepEqual(points.map(v=>v.command),['M','L']);assert.ok(points[1].x>points[0].x);assert.equal(points[0].y,points[1].y);};
  const rawPicture=async count=>{await chart.waitFor();assert.equal(await rawPaths.count(),count);assert.equal(await strictPaths.count(),0);for(const path of await rawPaths.all()){const dash=await path.getAttribute('stroke-dasharray');assert.ok(dash&&dash!=='none','raw trace must be dashed');assert.notEqual((await path.getAttribute('stroke')||'').toLowerCase(),'#b7ef45','raw is neutral, not a progress line');}assert.equal(await q('#phaseChange').innerText(),'');assert.equal(await q('#phaseRawReset').isVisible(),false);await check();};
  const openSet=async id=>{await goExercise(id);const box=q('#setProgressComparison');if(await box.getAttribute('open')===null)await box.locator(':scope > summary').click();await q('[data-set-progress-index="1"]').waitFor();await check();};
  const row=ordinal=>q('#setProgressContent [data-set-progress-index="'+ordinal+'"]');
  const delta=ordinal=>row(ordinal).locator('.set-progress-delta');
  const rawNeutral=async ordinal=>{assert.match(await delta(ordinal).innerText(),/\+1\s*rep/);assert.equal(await row(ordinal).locator('.set-progress-delta.positive,.set-progress-delta.negative').count(),0);};
  const noFalseDelta=async ordinal=>assert.doesNotMatch(await delta(ordinal).innerText(),/[+−-]\s*\d/);
  const old=sort=>[...sort].sort((a,b)=>a.id.localeCompare(b.id));
  await p.goto(base+'/#/account');await q('#accountView').waitFor();const baseline=await exportData();
  // Known equal actual performances still produce a real horizontal series.
  await goExercise('flat');await chart.waitFor();assert.equal(await strictPaths.count(),1);assert.equal(await rawPaths.count(),0);await flat(strictPaths.first());assert.match(await q('#phaseCoverage').innerText(),/2\s*(pass i grafen|workouts in chart|av\s*2|of\s*2)/);assert.equal(await q('#phaseRawReset').isVisible(),false);await check();
  // One valid point is a true dot, never falsely a line or an empty graph.
  await goExercise('single');await chart.waitFor();assert.equal((await xy(strictPaths.first())).length,1);const dot=await q('#phaseChartDot').evaluate(e=>({x:e.getAttribute('cx'),y:e.getAttribute('cy'),r:e.getAttribute('r')}));assert.ok(Number.isFinite(Number(dot.x))&&Number.isFinite(Number(dot.y))&&Number(dot.r)>0);assert.equal(await q('#phaseChange').innerText(),'');await check();
  // The concrete screenshot case: one earlier workout without a template,
  // and a later workout in Upper B. A rep gain must increase a single line.
  const noRepeatedOptional=async()=>{
   assert.doesNotMatch(await q('.phase-chart-panel').innerText(),/Ej angiven belastningstyp|Unspecified load type|load type missing|belastningstyp saknas|Rådata:|Raw data:/i);
   assert.equal(await q('#phaseLegend .phase-legend-item').count(),0,'one series needs no duplicate legend');
  };
  const increased=async locator=>{const points=await xy(locator);assert.equal(points.length,2);assert.ok(points[1].x>points[0].x);assert.ok(points[1].y<points[0].y,'higher performance should move upwards');};
  const singleLine=async id=>{await goExercise(id);await chart.waitFor();assert.equal(await strictPaths.count(),1);assert.equal(await rawPaths.count(),0);await check();await noRepeatedOptional();};
  await singleLine('screenshot');assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('gymlogg-analysis-filters-v1')).charts[0][1].loadType),'unknown','old preference migrated in memory only');await increased(strictPaths.first());assert.match(await q('#phaseMetricLabel').innerText(),/Vikt\s*\+\s*reps|Weight\s*\+\s*reps/i);assert.doesNotMatch(await q('#phaseAxisLabel').innerText(),/^kg$/);assert.match(await q('#phaseLatest').innerText(),/48[,.]5\s*kg\s*×\s*6/);
  assert.match(await q('#phasePointInfo').innerText(),/48[,.]5\s*kg\s*×\s*6/);await q('#phasePointPrev').click();assert.match(await q('#phasePointInfo').innerText(),/48[,.]5\s*kg\s*×\s*5/);assert.match(await q('#phasePointInfo').innerText(),/29\s*dec|dec\s*29/i);await check(q('#phasePointPrev'));await q('#phasePointNext').click();assert.match(await q('#phasePointInfo').innerText(),/48[,.]5\s*kg\s*×\s*6/);
  await filter({template:'pull'});assert.equal((await xy(strictPaths.first())).length,1);assert.match(await q('#phasePointInfo').innerText(),/48[,.]5\s*kg\s*×\s*6/);assert.equal(await q('#phasePointPrev').isDisabled(),true);
  await filter({template:'all'});await increased(strictPaths.first());
  await singleLine('weightUp');await increased(strictPaths.first());assert.match(await q('#phaseLatest').innerText(),/48[,.]75\s*kg\s*×\s*6/);
  await singleLine('sameUnspecified');await flat(strictPaths.first());
  // Legacy load-type omission does not block observing reps and actual weight,
  // and the graph is not mislabeled as logged kg while plotting an index.
  await singleLine('legacy');await increased(strictPaths.first());assert.match(await q('#phaseLatest').innerText(),/80\s*kg\s*×\s*9/);
  const records=q('#phaseRecords');if(await records.isVisible()){await records.locator(':scope > summary').click();assert.equal(await records.locator('[data-phase-record]').count(),0);assert.equal(await records.locator('[data-phase-record=e1rm],[data-phase-record=volume]').count(),0);}
  await filter({metric:'weight'});assert.equal(await strictPaths.count(),1);await flat(strictPaths.first());assert.match(await q('#phaseAxisLabel').innerText(),/kg/i);
  await filter({metric:'reps'});assert.equal(await strictPaths.count(),1);await increased(strictPaths.first());assert.match(await q('#phaseAxisLabel').innerText(),/reps/i);
  await filter({metric:'rir'});assert.equal(await strictPaths.count(),1);await flat(strictPaths.first());assert.match(await q('#phaseAxisLabel').innerText(),/RIR/i);
  if(lang==='sv'&&width===390){
   // Advanced calculations still cannot invent E1RM or volume records from
   // unknown load type. Unsupported advanced metrics must not silently switch.
   await q('#phaseFilterOpen').click();await q('#phaseFilterDialog').waitFor();
   for(const name of ['e1rm','volume']){
    const disabled=await q('#phaseMetric option[value='+name+']').evaluate(e=>e.disabled);
    if(!disabled){
     await q('#phaseMetric').selectOption(name);await q('#phaseFilterForm button[type=submit]').click();await q('#phaseFilterDialog').waitFor({state:'hidden'});
     assert.equal(await strictPaths.count(),0);assert.equal(await q('#phaseChange').innerText(),'');
     if(await q('#phaseRawToggle').isVisible()){await q('#phaseRawToggle').click();await rawPicture(1);assert.match(await q('#phaseMetricLabel').innerText(),rawLabel);await q('#phaseRawToggle').click();}
     await q('#phaseFilterOpen').click();await q('#phaseFilterDialog').waitFor();
    }
   }
   await q('#phaseFilterClose').click();
  }
  await singleLine('legacyOne');assert.equal((await xy(strictPaths.first())).length,1);assert.match(await q('#phaseLatest').innerText(),/80\s*kg\s*×\s*8/);
  if(lang==='sv'&&width===390){
   await filter({metric:'rir'});assert.equal(await chart.count(),0);assert.ok(await q('#phaseRawToggle').isVisible());assert.ok(await q('#phaseRawReset').isVisible());await check(q('#phaseRawReset'));
   await q('#phaseRawToggle').click();await rawPicture(1);assert.match(await q('#phaseMetricLabel').innerText(),rawLabel);
   await q('#phaseRawToggle').click();assert.equal(await chart.count(),0);assert.equal((await getFilters()).phaseMetric,'rir');
  }
  // Explicit recorded technique change splits segments; different templates
  // no longer create separate graph lines in the default all-pass view.
  await goExercise('split');await chart.waitFor();assert.equal(await strictPaths.count(),2);const splitCounts=[];for(const path of await strictPaths.all())splitCounts.push((await xy(path)).length);assert.deepEqual(splitCounts.sort(),[2,2]);assert.equal(await q('#phaseChartSvg [data-execution-marker-date="2026-12-20"]').count(),1);
  await filter({template:'pull'});assert.equal(await strictPaths.count(),1);assert.equal((await xy(strictPaths.first())).length,1);
  // Known+unspecified historical types can be observed without reclassifying
  // the saved records and without an extra series or raw graph toggle.
  await singleLine('mixed');assert.equal((await xy(strictPaths.first())).length,3);assert.match(await q('#phaseLatest').innerText(),/80\s*kg\s*×\s*10/);assert.equal(await q('#phaseRawToggle').isVisible(),false);
  await filter({period:'6',template:'push',metric:'weight',set:'1'});const applied=await getFilters();assert.equal(await strictPaths.count(),1);assert.equal((await xy(strictPaths.first())).length,3);assert.deepEqual(await getFilters(),applied);
  // Actual explicit incompatible types must not be joined into one false line.
  await goExercise('knownTypes');await chart.waitFor();assert.equal(await strictPaths.count(),1);assert.equal((await xy(strictPaths.first())).length,1);assert.match(await q('#phaseLatest').innerText(),/80\s*kg\s*×\s*9/);await filter({loadType:'assisted'});assert.equal(await strictPaths.count(),1);assert.equal((await xy(strictPaths.first())).length,1);assert.match(await q('#phaseLatest').innerText(),/80\s*kg.*×\s*8/);await p.reload();await chart.waitFor();assert.equal((await xy(strictPaths.first())).length,1);assert.match(await q('#phaseLatest').innerText(),/80\s*kg.*×\s*8/);await filter({loadType:'all'});
  // Empty selected scope offers an explicit reset only then; never silently
  // clears intentionally selected period or changes actual logs.
  await goExercise('mixed');await filter({period:'custom',from:'2026-01-01',to:'2026-02-01'});assert.equal(await chart.count(),0);assert.ok(await q('#phaseRawReset').isVisible());await check(q('#phaseRawReset'));let selected=await getFilters();assert.deepEqual([selected.phasePeriod,selected.phaseFrom,selected.phaseTo],['custom','2026-01-01','2026-02-01']);
  await q('#phaseRawReset').click();await chart.waitFor();selected=await getFilters();assert.equal(selected.phasePeriod,'all');assert.equal(await q('#phaseRawReset').isVisible(),false);
  // Exact per-set difference for same ordinal, weight, context; unknown
  // fallback is factual and neutral. Missing metadata is not a mismatch.
  // Actual incompatible types, explicit templates, markers and absent
  // ordinal must remain guarded.
  await openSet('knownPlus');assert.match(await delta(1).innerText(),/\+1\s*rep/);assert.match(await row(1).locator('.set-progress-before').innerText(),/80\s*kg\s*×\s*8/);assert.match(await row(1).locator('.set-progress-after').innerText(),/80\s*kg\s*×\s*9/);
  await openSet('legacy');await rawNeutral(1);await rawNeutral(2);assert.match(await q('.set-raw-comparison-label').innerText(),/Loggad skillnad|Logged difference/i);assert.match(await row(1).locator('.set-progress-before').innerText(),/80\s*kg\s*×\s*8/);assert.match(await row(1).locator('.set-progress-after').innerText(),/80\s*kg\s*×\s*9/);
  assert.match(await q('.set-progress-head').innerText(),/1\/12|1\s*dec|dec\s*1/i);assert.match(await q('.set-progress-head').innerText(),/28\/12|28\s*dec|dec\s*28/i);
  await row(1).locator(':scope > summary').click();await row(1).locator('.set-history-row').first().waitFor();assert.equal(await row(1).locator('.set-history-row').count(),2);await check();
  await openSet('mixed');await rawNeutral(1);assert.match(await q('.set-raw-comparison-label').innerText(),/Loggad skillnad|Logged difference/i);
  for(const id of ['knownTypes','otherTemplate','otherMarker','sameDay']){await openSet(id);await noFalseDelta(1);}
  await openSet('missingOrdinal');await rawNeutral(1);await noFalseDelta(2);assert.match(await row(2).innerText(),/Set saknas|Set missing|–/);
  await openSet('otherWeight');assert.match(await delta(1).innerText(),/\+2[,.]5\s*kg/);assert.match(await delta(1).innerText(),/\+1\s*rep/);assert.equal(await row(1).locator('.set-progress-delta.positive,.set-progress-delta.negative').count(),0);
  await openSet('screenshot');await rawNeutral(1);assert.match(await row(1).locator('.set-progress-before').innerText(),/48[,.]5\s*kg\s*×\s*5/);assert.match(await row(1).locator('.set-progress-after').innerText(),/48[,.]5\s*kg\s*×\s*6/);
  await openSet('oldStrict');await rawNeutral(1);assert.equal(await q('.set-raw-latest').count(),0);await check();
  // Grouped list: same performance graph, no redundant metadata; strict
  // comparison remains independently validated by its comparison fields.
  await route('#/analysis/progress','#analysisDetailView');const muscle=q('[data-p2-group="Bröst"]');if(await muscle.getAttribute('aria-expanded')==='false')await muscle.click();
  const grouped=id=>q('[data-p2-progress-row="'+id+'"]');
  await grouped('legacy').waitFor();const mini=grouped('legacy').locator('.p2d-mini.p2d-performance-chart[data-p2-performance-chart]');assert.equal(await mini.count(),1);assert.doesNotMatch(await grouped('legacy').innerText(),/rådata|raw data|belastningstyp saknas|load type missing/i);assert.equal(await grouped('legacy').locator('.p2d-progress-change > strong').count(),0,'no unsupported comparison headline');assert.equal(await mini.locator('circle').count(),2);
  const miniLine=mini.locator('polyline');assert.equal(await miniLine.count(),1);const coords=(await miniLine.getAttribute('points')).trim().split(/\s+/).map(s=>s.split(',').map(Number));assert.equal(coords.length,2);assert.ok(coords[0][0]<coords[1][0]);assert.ok(coords[1][1]<coords[0][1]);
  await grouped('legacy').click();const expanded=q('.p2d-progress-entry:has([data-p2-progress-row="legacy"]) .p2d-progress-detail');assert.match(await expanded.innerText(),/Loggade värden i grafen|Logged values in chart/i);assert.doesNotMatch(await expanded.innerText(),/\d\s*%/);await check();
  // The list paginates at 15 exercises. Its search must still expose dots
  // for single-point exercises and a flat line for repeated equal results.
  const search=async id=>{await q('[data-p2-field="query"]').fill(exercises.find(e=>e.id===id).name);const group=q('[data-p2-group="Bröst"]');await group.waitFor();if(await group.getAttribute('aria-expanded')==='false')await group.click();await grouped(id).waitFor();};
  await search('legacyOne');assert.equal(await grouped('legacyOne').locator('.p2d-performance-chart circle').count(),1);assert.equal(await grouped('legacyOne').locator('.p2d-performance-chart polyline').count(),0);
  await search('single');assert.equal(await grouped('single').locator('.p2d-mini circle').count(),1);
  await search('flat');assert.equal(await grouped('flat').locator('.p2d-mini polyline').count(),1);
  await search('screenshot');const screenshotMini=grouped('screenshot').locator('.p2d-performance-chart');assert.equal(await screenshotMini.locator('polyline').count(),1);assert.equal(await screenshotMini.locator('circle').count(),2);
  await route('#/analysis','.phase2-quick-progression');assert.equal(await q('.phase2-quick-progression svg[data-p2-performance-chart]').count(),0);assert.equal(await q('.phase2-quick-progression [data-analysis-exercise-id]').count(),3);await check();
  const after=await exportData();assert.deepEqual(old(after.workouts),old(baseline.workouts),tag+' analysis changed saved workouts');assert.deepEqual(old(after.exercises),old(baseline.exercises),tag+' analysis changed exercise metadata');assert.deepEqual(errors,[]);await ctx.close();
  console.log('PASS',tag,'raw/strict graphs, neutral exact set differences, same context, mini graphs, explicit filter reset, no writes to saved training records, touch/layout');
 }
}finally{await b?.close();server.close();}})().catch(e=>{console.error(e);process.exit(1)});
