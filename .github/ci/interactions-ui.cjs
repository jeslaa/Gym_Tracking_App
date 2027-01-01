'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {createServer}=require('node:http');
const {readFileSync}=require('node:fs');
const {resolve,extname,sep}=require('node:path');
const root=require('./root.cjs');
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname,f=resolve(root,'.'+(path==='/'?'/index.html':path));
 if(!f.startsWith(root+sep)){res.writeHead(403);return res.end();}
 try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(f)]||'text/plain'});res.end(readFileSync(f));}
 catch{res.writeHead(404);res.end();}
});
const stamp='2026-01-01T00:00:00.000Z';
const exercises=[['a','Long machine chest press','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
const sets=[{weight:77.5,reps:8,rir:1,restSeconds:180},{weight:77.5,reps:7,rir:0}];
const fixture={exercises,workouts:exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),templates:[{id:'upper',name:'Upper A',exerciseIds:['a','b','c'],setCounts:{a:2,b:3,c:2},createdAt:stamp,updatedAt:stamp}],bodyWeights:[{id:'bw',date:'2026-12-30',weight:61.95}]};
(async()=>{
 let browser;try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 const options={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){options.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;options.args=['--no-sandbox','--disable-dev-shm-usage'];}
 browser=await chromium.launch(options);
 for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
  const tag=lang+' '+width;
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:width===320?'reduce':'no-preference',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({fixture,lang})=>{
   if(!localStorage.getItem('interaction-seed')){
    localStorage.setItem('interaction-seed','1');localStorage.setItem('gymlogg-guest-mode-v1','1');
    localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));
   }
   window.ciAbortMain=false;window.ciAbortCount=0;window.ciHaptics=[];
   Object.defineProperty(navigator,'vibrate',{configurable:true,value:n=>{window.ciHaptics.push(n);return true;}});
   const put=IDBObjectStore.prototype.put;
   IDBObjectStore.prototype.put=function(value,...args){
    const req=put.call(this,value,...args);
    if(window.ciAbortMain&&this.name==='meta'&&value?.k==='selected'){
     window.ciAbortMain=false;window.ciAbortCount++;const tx=this.transaction;queueMicrotask(()=>tx.abort());
    }
    return req;
   };
  },{fixture,lang});
  const page=await ctx.newPage();page.setDefaultTimeout(9000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  const route=hash=>page.evaluate(hash=>location.hash=hash,hash);
  const toast=page.locator('#toastMessage'),undo=page.locator('#toastActionBtn');
  const message=async re=>{await page.waitForFunction(re=>new RegExp(re).test(document.querySelector('#toastMessage')?.textContent||''),re.source);assert.match(await toast.innerText(),re,tag);};
  const expectGeometry=async (dialog,save)=>{
   await page.locator(save).scrollIntoViewIfNeeded();
   const g=await page.evaluate(({dialog,save})=>{
    const d=document.querySelector(dialog),s=document.querySelector(save),t=document.querySelector('#toast'),a=document.querySelector('#toastActionBtn');
    const r=e=>e.getBoundingClientRect().toJSON();
    return {d:r(d),t:r(t),s:r(s),a:r(a),undoVisible:!a.hidden,scroll:document.documentElement.scrollWidth,w:innerWidth,dlgScroll:d.scrollWidth,dlgWidth:d.clientWidth,focus:document.activeElement?.tagName};
   },{dialog,save});
   assert.ok(g.scroll<=g.w+1&&g.dlgScroll<=g.dlgWidth+1&&g.t.left>=g.d.left-1&&g.t.right<=g.d.right+1&&g.t.bottom<=g.s.top+1,tag+' toast geometry '+JSON.stringify(g));
   if(g.undoVisible)assert.ok(g.a.height>=43.5&&g.a.width>=43.5,tag+' undo target '+JSON.stringify(g.a));
   assert.ok(!['INPUT','TEXTAREA'].includes(g.focus),tag+' unexpected autofocus');
  };
  await page.goto(base+'/#/templates');
  await page.locator('[data-edit-template-id=upper]').click();
  const selected=page.locator('#templateSelectedList');
  await selected.locator('[data-template-remove-id=b]').click();
  await message(/Övningen togs bort|Exercise removed/);
  assert.equal(await selected.locator('[data-template-remove-id=b]').count(),0);
  await expectGeometry('#templateEditorDialog','#templateEditorSave');
  await selected.locator('[data-template-set-id=a][data-set-step="1"]').click();
  await undo.click();await message(/Övningen återställdes|Exercise restored/);
  assert.deepEqual(await selected.locator('[data-template-remove-id]').evaluateAll(es=>es.map(e=>e.dataset.templateRemoveId)),['a','b','c']);
  assert.equal(await selected.locator('[data-template-set-id=b]').first().locator('..').locator('output').innerText(),'3');
  assert.equal(await selected.locator('[data-template-set-id=a]').first().locator('..').locator('output').innerText(),'3');
  await selected.locator('[data-template-remove-id=b]').click();await undo.waitFor();
  await page.locator('#templateEditorCancel').click();await undo.waitFor({state:'hidden'});
  await page.locator('[data-edit-template-id=upper]').click();
  assert.equal(await selected.locator('[data-template-remove-id=b]').count(),1);
  await page.locator('#templateEditorCancel').click();
  // Failed quick log stays usable; haptic only follows a real draft save.
  await page.locator('[data-start-template-id=upper]').click();
  await page.locator('[data-template-log-id=a]').click();
  await page.locator('#quickLogSets .reps').first().fill('9');
  await page.evaluate(()=>window.ciAbortMain=true);await page.locator('#quickLogSave').click();
  await message(/Kunde inte spara lokalt|Could not save locally/);
  assert.ok(await page.locator('#quickLogDialog').isVisible());
  assert.equal(await page.locator('#quickLogSets .reps').first().inputValue(),'9');
  assert.equal(await page.evaluate(()=>window.ciHaptics.length),0);
  await expectGeometry('#quickLogDialog','#quickLogSave');
  await page.locator('#quickLogSave').click();
  await page.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent.includes('Lat pulldown'));
  assert.equal(await page.evaluate(()=>window.ciHaptics.filter(x=>x===12).length),width===320?0:1);
  await page.locator('#quickLogCancel').click();await page.locator('#templateCancelBtn').click();
  await page.locator('#templatesView').waitFor();
  await page.evaluate(()=>window.ciHaptics=[]);
  // Whole-template delete can undo normally, but never over a newer write.
  await page.locator('[data-edit-template-id=upper]').click();await page.locator('#templateEditorDelete').click();await message(/Upper A.*(togs bort|deleted)/);
  await undo.click();await message(/Upper A.*(återställdes|restored)/);
  await page.locator('[data-edit-template-id=upper]').click();await page.locator('#templateEditorDelete').click();await undo.waitFor();
  // Navigate and star another exercise, a successful save without a new toast.
  await route('#/categories');await page.locator('#categoriesView').waitFor();
  const group=page.locator('[data-category-toggle="Rygg"]');if(await group.getAttribute('aria-expanded')!=='true')await group.click();
  const star=page.locator('[data-favorite-id=b]');await star.click();await page.waitForFunction(()=>document.querySelector('[data-favorite-id=b]')?.getAttribute('aria-pressed')==='true');
  await undo.click();await message(/Kan inte ångra|Cannot undo/);
  assert.equal(await star.getAttribute('aria-pressed'),'true');
  await route('#/templates');await page.locator('#templatesView').waitFor();assert.equal(await page.locator('[data-edit-template-id=upper]').count(),0);
  // Failed undo must preserve the deleted state; a later save must not resurrect it.
  await route('#/exercise/a');await page.locator('#deleteExerciseBtn').waitFor();await page.waitForTimeout(100);
  await page.locator('#deleteExerciseBtn').click();await message(/Long machine chest press.*(togs bort|deleted)/);
  await page.evaluate(()=>window.ciAbortMain=true);await undo.click();
  await message(/Kunde inte spara lokalt|Could not save locally/);
  assert.equal(await page.evaluate(()=>window.ciAbortCount),2);
  await route('#/categories');await page.locator('#categoriesView').waitFor();
  await page.locator('#categorySearch').fill('Long machine chest press');
  await page.waitForFunction(()=>!document.querySelector('[data-exercise-card-id="a"]'));
  assert.equal(await page.locator('[data-exercise-card-id="a"]').count(),0);
  await page.locator('#categorySearch').fill('');
  if(await group.getAttribute('aria-expanded')!=='true')await group.click();
  await star.click();await page.waitForFunction(()=>document.querySelector('[data-favorite-id=b]')?.getAttribute('aria-pressed')==='false');
  await page.reload();await page.locator('#categoriesView').waitFor();
  await page.locator('#categorySearch').fill('Long machine chest press');
  await page.waitForFunction(()=>!document.querySelector('[data-exercise-card-id="a"]'));
  assert.equal(await page.locator('[data-exercise-card-id="a"]').count(),0);
  await page.locator('#categorySearch').fill('');
  await route('#/templates');await page.locator('#newTemplateBtn').click();
  assert.equal(await page.locator('[data-template-pick-id=a]').count(),0);
  await page.locator('#templateEditorCancel').click();
  // Historical single-entry undo restores precisely the removed log.
  await route('#/exercise/b');await page.locator('#historyToggle').click();
  await page.locator('[data-history-workout-id=old-b] summary').click();
  await page.locator('[data-delete-workout-id=old-b]').click();await message(/Passet togs bort|Workout deleted/);
  await undo.click();await message(/Passet återställdes|Workout restored/);
  if(await page.locator('#historyToggle').getAttribute('aria-expanded')!=='true')await page.locator('#historyToggle').click();
  assert.equal(await page.locator('[data-delete-workout-id=old-b]').count(),1);
  // Cardio is a separate native dialog; success follows the actual committed write.
  await route('#/cardio');await page.locator('[data-cardio-add]').click();
  await page.locator('#cardioActivity').selectOption('bike');await page.locator('#cardioDuration').fill('23');
  await page.evaluate(()=>window.ciAbortMain=true);await page.locator('#cardioForm button[type=submit]').click();
  await page.waitForFunction(()=>/Kunde inte spara|Could not save/.test(document.querySelector('#cardioError')?.textContent||''));
  assert.ok(await page.locator('#cardioDialog').isVisible());assert.equal(await page.evaluate(()=>window.ciHaptics.length),0);
  await page.locator('#cardioForm button[type=submit]').click();await message(/Cardiopasset sparades|Cardio session saved/);
  assert.ok(await page.locator('#cardioDialog').isHidden());
  assert.equal(await page.evaluate(()=>window.ciHaptics.filter(x=>x===12).length),width===320?0:1);
  await page.locator('[data-cardio-edit]').first().click();await page.locator('#cardioDuration').fill('25');
  await page.locator('#cardioForm button[type=submit]').click();await message(/Cardiopasset uppdaterades|Cardio session updated/);
  assert.match(await page.locator('.cardio-history-row').first().innerText(),/25 min/);
  assert.deepEqual(errors,[],tag);await ctx.close();console.log('PASS interactions '+tag);
 }
 }finally{await browser?.close();server.close();}
})().catch(err=>{console.error(err);process.exit(1);});
