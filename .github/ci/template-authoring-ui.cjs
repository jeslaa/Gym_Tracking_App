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
const fixture={cardioPlans:[{id:'cp',activity:'bike',durationMinutes:20,templateIds:['upper'],weekdays:[],createdAt:stamp,updatedAt:stamp}],exercises,workouts:[...exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),{id:'old-earlier-a',exerciseId:'a',templateId:'upper',templateName:'Upper A',date:'2026-12-26',loadType:'external',sets:[{weight:77.54,reps:8,rir:1}]}],templates:[{id:'upper',name:'Upper A',exerciseIds:exercises.map(e=>e.id),setCounts:{a:3,b:3,c:3,d:3},createdAt:stamp,updatedAt:stamp}]};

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
   if(localStorage.getItem('template-authoring-seed'))return;
   localStorage.setItem('template-authoring-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
   localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));localStorage.setItem('gymlogg-days-upper','[0,4]');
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
      return {session:meta?.v??null,workouts,exercises,templates,cardioPlans:(await req(tx.objectStore('meta').get('cardioPlans')))?.v};
    }finally{database.close();}
  });
  const loc=id=>page.locator('#'+id);
  const closed=()=>loc('templateEditorBackdrop').waitFor({state:'hidden'});
  const edit=()=>click('[data-edit-template-id="upper"]');
  const stage=async(name)=>{await click('#templateNewExerciseBtn');await loc('templateDraftExerciseName').fill(name);await loc('templateDraftExerciseMuscle').selectOption('Rygg');await click('#templateDraftExerciseAdd');};
  const geometry=async()=>{
    for(const id of ['templateDraftExerciseAdd','templateDraftExerciseCancel','templateDraftExerciseName','templateDraftExerciseMuscle']){
      const box=await loc(id).boundingBox();assert.ok(box.width>=43.9 && box.height>=43.9,tag+' touch target '+id+JSON.stringify(box));
    }
    const overflow=await loc('templateEditorDialog').evaluate(e=>e.scrollWidth-e.clientWidth);
    assert.ok(overflow<=1,tag+' dialog horizontal overflow '+overflow);
  };
  await page.goto(base+'/#/templates');await page.locator('#templatesView').waitFor();await edit();
  const initial=await db();assert.equal(initial.exercises.length,4);assert.equal(initial.templates.v.length,1);
  assert.deepEqual(initial.cardioPlans.map(p=>p.templateIds),[['upper']]);
  assert.equal(await page.locator('#templateDays [aria-pressed=true]').count(),2);
  const addStyle=await loc('templateNewExerciseBtn').evaluate(e=>{const s=getComputedStyle(e),b=e.getBoundingClientRect();return {color:s.color,bg:s.backgroundColor,w:b.width,h:b.height};});
  assert.equal(addStyle.color,'rgb(183, 239, 69)',tag+' supportive add color');assert.notEqual(addStyle.bg,'rgb(183, 239, 69)',tag+' add not final solid action');assert.ok(addStyle.w>=44&&addStyle.h>=44,tag+' add target');
  await click('#templateNewExerciseBtn');
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'templateDraftExerciseTitle');
  assert.ok(await loc('templateEditorSave').isDisabled());assert.ok(await loc('templateEditorCancel').isDisabled());assert.ok(await loc('templateDuplicateBtn').isDisabled());
  await geometry();
  const arrow=await page.locator('#templateDraftExerciseOptions>summary').evaluate(e=>{const a=e.getBoundingClientRect(),b=e.querySelector('svg').getBoundingClientRect();return {w:b.width,h:b.height,center:Math.abs((a.top+a.height/2)-(b.top+b.height/2)),right:a.right-b.right};});
  assert.ok(arrow.w===16&&arrow.h===16&&arrow.center<1.5&&arrow.right>=8,tag+' advanced chevron '+JSON.stringify(arrow));
  await loc('templateDraftExerciseName').fill('Lat pulldown');await loc('templateDraftExerciseMuscle').selectOption('Rygg');await click('#templateDraftExerciseAdd');assert.equal(await loc('templateDraftExerciseName').getAttribute('aria-invalid'),'true');
  await click('#templateDraftExerciseCancel');assert.deepEqual(await db(),initial);
  await stage('Discarded exercise');assert.deepEqual(await db(),initial);
  await click('#templateEditorCancel');await closed();assert.deepEqual(await db(),initial);
  await edit();await stage('Route draft');await page.evaluate(()=>location.hash='#/categories');await closed();assert.deepEqual(await db(),initial);
  await route('#/templates','#templatesView');await edit();await stage('Reload draft');await page.reload();await page.locator('#templatesView').waitFor();await closed();assert.deepEqual(await db(),initial);
  await edit();await stage('Discarded on save');
  const removedId=await page.locator('#templateSelectedList [data-template-remove-id]').last().getAttribute('data-template-remove-id');
  await click('[data-template-remove-id="'+removedId+'"]');
  await click('#templateNewExerciseBtn');
  const newName='Custom exercise '+ 'long name '.repeat(5);
  await loc('templateDraftExerciseName').fill(newName.trim());await loc('templateDraftExerciseMuscle').selectOption('Rygg');
  await click('#templateDraftExerciseOptions > summary');
  await loc('templateDraftExerciseLoad').selectOption('assisted');
  await loc('templateDraftExerciseWeightStep').fill('1,25');
  await click('#templateDraftExerciseSecondary > summary');
  await page.locator('#templateDraftExerciseSecondary input[value=Biceps]').check();
  await click('#templateDraftExerciseAdd');
  const newId=await page.locator('#templateSelectedList [data-template-remove-id]').last().getAttribute('data-template-remove-id');
  await click('[data-template-set-id="'+newId+'"][data-set-step="1"]');
  await click('[data-template-remove-id="'+newId+'"]');await click('#toast button');
  assert.equal(await page.locator('[data-template-set-id="'+newId+'"]+output').innerText(),'1');
  assert.deepEqual(await db(),initial);
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    window.__templateTestPut=put;
    IDBObjectStore.prototype.put=function(...args){
      if(this.name==='meta' && args[0]?.k==='templates'){this.transaction.abort();throw new Error('test transaction abort');}
      return put.apply(this,args);
    };
  });
  await click('#templateEditorSave');await page.waitForFunction(()=>!document.querySelector('#templateEditorSave').disabled);
  assert.ok(await loc('templateEditorDialog').isVisible());assert.deepEqual(await db(),initial);
  await page.evaluate(()=>{IDBObjectStore.prototype.put=window.__templateTestPut;});
  await click('#templateEditorSave');await closed();
  let after=await db();assert.equal(after.exercises.length,5);const added=after.exercises.find(e=>e.i===newId);
  assert.equal(added.n,newName.trim());assert.equal(added.l,'assisted');assert.equal(added.ws,1.25);assert.deepEqual(added.h,['Biceps']);
  assert.ok(!after.exercises.some(e=>e.i===removedId));assert.equal(after.templates.v[0].s[newId],1);assert.deepEqual(after.workouts,initial.workouts);
  await page.reload();await page.locator('#templatesView').waitFor();await edit();
  const original=after.templates.v[0];await loc('templateName').fill('Dirty name');
  await click('#templateDuplicateBtn');assert.equal(await loc('templateName').inputValue(),lang==='sv'?'Upper A (kopia)':'Upper A (copy)');
  assert.equal(await page.locator('#templateDays [aria-pressed=true]').count(),0);
  assert.equal(await page.locator('#templateCardio input:checked').count(),0);
  assert.deepEqual(await db(),after);
  await click('#templateEditorSave');await closed();
  const copied=await db(),copy=copied.templates.v.find(t=>t.i!=='upper');
  assert.deepEqual(copy.x,original.x);assert.deepEqual(copy.s,original.s);assert.deepEqual(copied.templates.v.find(t=>t.i==='upper'),original);
  assert.deepEqual(copied.exercises,after.exercises);assert.deepEqual(copied.workouts,after.workouts);assert.deepEqual(copied.cardioPlans,after.cardioPlans);
  assert.equal(await page.evaluate(id=>localStorage.getItem('gymlogg-days-'+id),copy.i),null);
  await edit();await click('#templateDuplicateBtn');assert.equal(await loc('templateName').inputValue(),lang==='sv'?'Upper A (kopia) 2':'Upper A (copy) 2');
  await click('#templateEditorCancel');await closed();assert.deepEqual(await db(),copied);
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS',tag,'atomic template authoring, cancel/route/reload, undo, failed write and independent duplicate');
 }
 // Brand-new guest: an empty library must not block creating a first
 // template and its first exercise together.
 const emptyCtx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
 try{
  await emptyCtx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await emptyCtx.addInitScript(()=>{localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1','sv');if(!localStorage.getItem('template-empty-init')){localStorage.setItem('template-empty-init','1');localStorage.setItem('gymlogg-v1',JSON.stringify({exercises:[],workouts:[],templates:[]}));}});
  const page=await emptyCtx.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/#/templates');await page.locator('#newTemplateBtn').click();await page.waitForFunction(()=>document.activeElement?.id==='templateEditorTitle');
  await page.locator('#templateName').fill('Min första mall');await page.locator('#templateNewExerciseBtn').click();
  await page.locator('#templateDraftExerciseName').fill('Min första övning');await page.locator('#templateDraftExerciseMuscle').selectOption('Axlar');await page.locator('#templateDraftExerciseAdd').click();
  assert.equal(await page.locator('#templateSelectedList [data-template-remove-id]').count(),1);
  const id=await page.locator('#templateSelectedList [data-template-remove-id]').getAttribute('data-template-remove-id');
  await page.locator('#templateEditorSave').click();await page.locator('#templateEditorBackdrop').waitFor({state:'hidden'});
  await page.reload();await page.locator('#templatesView').waitFor();
  await page.locator('[data-start-template-id]').first().click();await page.locator('#templateRunView').waitFor();
  assert.equal(await page.locator('[data-template-log-id="'+id+'"]').count(),1);assert.deepEqual(errors,[]);
  console.log('PASS empty library first template + first exercise, reload and launch');
 }finally{await emptyCtx.close();}
 }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
