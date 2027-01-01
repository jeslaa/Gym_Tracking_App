const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { resolve, extname, sep } = require('node:path');
const root = require('./root.cjs');
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://localhost').pathname;
  const f = resolve(root,'.'+(path==='/'?'/index.html':path));
  if(!f.startsWith(root+sep)){res.writeHead(403);return res.end();}
  try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(f)]||'text/plain'});res.end(readFileSync(f));}
  catch{res.writeHead(404);res.end();}
});
const stamp='2026-01-01T00:00:00.000Z';
const exercises=[['a','Incline bench press (long user-defined machine setup)','Bröst',undefined],['b','Lat pulldown','Rygg',2.3],['c','Leg press','Ben',10],['d','Cable curl','Biceps',0.5]].map(([id,name,muscle,step],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp,...(step===undefined?{}:{weightStepKg:step})}));
const sets=[{weight:77.55,reps:8,rir:1,restSeconds:180},{weight:77.5,reps:7,rir:0},{weight:77.5,reps:6}];
const fixture={exercises,workouts:[...exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),{id:'old-earlier-a',exerciseId:'a',templateId:'upper',templateName:'Upper A',date:'2026-12-26',loadType:'external',sets:[{weight:77.54,reps:8,rir:1}]}],templates:[{id:'upper',name:'Upper A',exerciseIds:exercises.map(e=>e.id),setCounts:{a:3,b:3,c:3,d:3},createdAt:stamp,updatedAt:stamp}]};

(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(localStorage.getItem('weight-step-seed'))return;
   localStorage.setItem('weight-step-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
   localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
  },{fixture,lang});
  const page=await ctx.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  const click=async selector=>page.locator(selector).first().click();
  const route=async(h,s)=>{await page.evaluate(h=>location.hash=h,h);await page.locator(s).waitFor();await page.evaluate(()=>scrollTo(0,0));};
  const db=()=>page.evaluate(async()=>{
    const names=await indexedDB.databases(),name=names.find(x=>x.name==='gymlogg-db'||x.name.startsWith('gymlogg-db-'))?.name;
    if(!name)throw Error('Missing local DB');
    const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const database=await req(indexedDB.open(name));
    try{const tx=database.transaction(['meta','workouts','exercises'],'readonly');
      const [meta,workouts,exercises,templates]=await Promise.all([req(tx.objectStore('meta').get('activeTemplateSession')),req(tx.objectStore('workouts').getAll()),req(tx.objectStore('exercises').getAll()),req(tx.objectStore('meta').get('templates'))]);
      return {session:meta?.v??null,workouts,exercises,templates};
    }finally{database.close();}
  });
  const locale=n=>lang==='sv'?String(n).replace('.',','):String(n);
  const assertWeight=async(row,expected)=>assert.equal(await row.locator('.weight').inputValue(),locale(expected),tag);
  const inc=async(row,positive=true)=>row.locator('.stepper-btn[data-field="weight"]'+(positive?':not([data-step^="-"])':'[data-step^="-"]')).click();
  const checkGeometry=async(selector)=>{
   const loc=page.locator(selector);await loc.waitFor();const bounds=await loc.boundingBox();
   assert.ok(bounds.width>=44&&bounds.height>=44,tag+' input target '+JSON.stringify(bounds));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),tag+' horizontal overflow');
   assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)),tag+' unexpected input focus');
  };
  await page.goto(base+'/#/exercise/a');await page.locator('#exerciseView').waitFor();
  const initial=await db();assert.equal(initial.exercises.find(e=>e.i==='a').ws,undefined);
  await click('#logToggle');const detailRow=page.locator('#setsContainer .set-row').first();
  await assertWeight(detailRow,77.55);await inc(detailRow);await assertWeight(detailRow,80.05);await inc(detailRow,false);await assertWeight(detailRow,77.55);
  assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)));
  await click('#logToggle');await click('#editExerciseBtn');
  const field=page.locator('#editExerciseWeightStep');assert.equal(await field.inputValue(),'');
  assert.equal(await field.getAttribute('placeholder'),locale(2.5));await checkGeometry('#editExerciseWeightStep');
  // Saving an unmodified old default must keep the field absent.
  await click('#editExerciseSave');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
  assert.equal((await db()).exercises.find(e=>e.i==='a').ws,undefined);
  await click('#editExerciseBtn');
  for(const invalid of ['0','-1','1.234','2000.01','xx']){
   await field.fill(invalid);await click('#editExerciseSave');assert.equal(await field.getAttribute('aria-invalid'),'true',tag+' invalid '+invalid);
   assert.ok(await page.locator('#editExerciseDialog').isVisible());assert.equal((await db()).exercises.find(e=>e.i==='a').ws,undefined);
  }
  await field.fill(locale(1.25));await click('#editExerciseSave');await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});
  let after=await db();assert.equal(after.exercises.find(e=>e.i==='a').ws,1.25);assert.deepEqual(after.workouts,initial.workouts);assert.deepEqual(after.templates,initial.templates);
  await page.reload();await page.locator('#exerciseView').waitFor();await click('#editExerciseBtn');assert.equal(await field.inputValue(),locale(1.25));await click('#editExerciseCancel');
  if(await page.locator('#logToggle').getAttribute('aria-expanded')!=='true')await click('#logToggle');
  await assertWeight(detailRow,77.55);await inc(detailRow);await assertWeight(detailRow,78.8);
  await detailRow.locator('.weight').fill(locale(0.125));await inc(detailRow);await assertWeight(detailRow,1.375);await inc(detailRow,false);await assertWeight(detailRow,0.125);await inc(detailRow,false);await assertWeight(detailRow,0);
  const huge='0.'+'1'.repeat(150);
  await detailRow.locator('.weight').fill(locale(huge));await inc(detailRow);await assertWeight(detailRow,huge);
  await click('#logToggle');
  await click('#phaseFilterOpen');await page.locator('#phaseMetric').selectOption('weight');await click('#phaseFilterForm button[type=submit]');
  const yTicks=await page.locator('#phaseChartSvg text[dominant-baseline="middle"]').evaluateAll(es=>es.map(e=>({text:e.textContent,x:e.getBBox().x})));
  assert.ok(yTicks.length>=2&&new Set(yTicks.map(e=>e.text)).size===yTicks.length,tag+' unique centesimal weight ticks '+JSON.stringify(yTicks));
  assert.ok(yTicks.every(e=>e.x>=0),tag+' chart tick fits gutter '+JSON.stringify(yTicks));
  assert.match(await page.locator('#phasePointInfo').innerText(),lang==='sv'?/77,55 kg/:/77\.55 kg/);
  if(await page.locator('#historyToggle').getAttribute('aria-expanded')!=='true')await click('#historyToggle');
  const entry=page.locator('#historyList details').first();if(!await entry.evaluate(e=>e.open))await entry.locator('summary').click();
  assert.match(await entry.innerText(),lang==='sv'?/77,55 kg/:/77\.55 kg/);
  await click('#historyList [data-edit-workout-id]');const historyRow=page.locator('#editWorkoutSets .set-row').first();
  await assertWeight(historyRow,77.55);await inc(historyRow);await assertWeight(historyRow,78.8);await click('#editWorkoutCancel');
  assert.deepEqual((await db()).workouts,initial.workouts,tag+' historical edit cancelled');
  await route('#/categories','#categoriesView');const group=page.locator('[data-category-toggle="Bröst"]');
  if(await group.getAttribute('aria-expanded')!=='true')await group.click();
  const logButton=page.locator('[data-log-id="a"]');
  if(await logButton.isVisible()){
    await logButton.click();const inlineRow=page.locator('[data-exercise-card-id="a"] [data-exercise-log-panel]:visible .set-row').first();
    await assertWeight(inlineRow,77.55);await inc(inlineRow);await assertWeight(inlineRow,78.8);await logButton.click();
  }
  await click('#addExerciseToggle');await checkGeometry('#exerciseWeightStep');
  await page.locator('#exerciseName').fill('Micro increment test');await page.locator('#exerciseWeightStep').fill(locale(0.01));
  await click('#exerciseForm button[type=submit]');await page.waitForFunction(()=>document.querySelector('#exerciseName')?.value==='');
  const newExercise=(await db()).exercises.find(e=>e.n==='Micro increment test');assert.equal(newExercise.ws,0.01);
  if(await page.locator('#addExerciseToggle').getAttribute('aria-expanded')==='true')await click('#addExerciseToggle');
  await route('#/templates','#templatesView');await click('[data-start-template-id=upper]');
  const quick=page.locator('#quickLogDialog'),rows=quick.locator('.set-row');
  for(const [id,step] of [['a',1.25],['b',2.3],['c',10],['d',0.5]]){
    await click('[data-template-log-id="'+id+'"]');await rows.first().waitFor();
    assert.equal(await rows.count(),3,tag+' planned set count');
    await assertWeight(rows.first(),77.55);await inc(rows.first());await assertWeight(rows.first(),Number((77.55+step).toFixed(2)));
    await inc(rows.first(),false);await assertWeight(rows.first(),77.55);
    await click('#quickLogCancel');await quick.waitFor({state:'hidden'});
  }
  await click('#templateAddSwapExerciseBtn');await click('[data-template-session-source=new]');await checkGeometry('#templateSessionNewWeightStep');
  await page.locator('#templateSessionNewName').fill('New session exercise');await page.locator('#templateSessionNewWeightStep').fill(locale(1.25));
  await click('#templateSessionSave');await page.locator('#templateSessionExerciseBackdrop').waitFor({state:'hidden'});
  const draft=(await db()).session.draftExercises.find(e=>e.name==='New session exercise');assert.equal(draft.weightStepKg,1.25);
  await page.reload();await page.locator('#templateRunView').waitFor();await click('[data-template-log-id="'+draft.id+'"]');
  await rows.first().waitFor();await assertWeight(rows.first(),'');await inc(rows.first());await assertWeight(rows.first(),1.25);
  await rows.first().locator('.reps').fill('8');await rows.first().locator('.set-check').click();await click('#quickLogSave');
  await page.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent.includes('Incline bench'));await click('#quickLogCancel');
  const staged=await db();assert.deepEqual(staged.workouts,initial.workouts);assert.deepEqual(staged.session.draftWorkouts.find(w=>w.exerciseId===draft.id).sets,[{weight:1.25,reps:8}]);
  await click('#templateFinishBtn');await page.locator('#templatesView').waitFor();
  const finished=await db();assert.equal(finished.exercises.find(e=>e.i===draft.id).ws,1.25);assert.deepEqual(finished.workouts.find(w=>w.d==='2027-01-01').s,[[8,1.25]]);
  assert.deepEqual(finished.workouts.filter(w=>w.d!=='2027-01-01'),initial.workouts);
  // Clearing an actual step is explicit null and the default works after reload.
  await route('#/exercise/a','#exerciseView');await click('#editExerciseBtn');
  await page.waitForFunction(()=>document.activeElement?.id==='editExerciseHeading');
  assert.match(await page.locator('#editExerciseName').inputValue(),/Incline bench/);
  assert.equal(await field.inputValue(),locale(1.25));await field.fill('');
  assert.equal(await field.inputValue(),'');await click('#editExerciseSave');
  await page.locator('#editExerciseBackdrop').waitFor({state:'hidden'});assert.equal((await db()).exercises.find(e=>e.i==='a').ws,null);
  await page.reload();await page.locator('#exerciseView').waitFor();
  if(await page.locator('#logToggle').getAttribute('aria-expanded')!=='true')await click('#logToggle');
  await assertWeight(detailRow,77.55);await inc(detailRow);await assertWeight(detailRow,80.05);
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS',tag,'weight steps, precision, default/reset, create/edit, draft, history, reload');
 }
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
