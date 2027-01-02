const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {createServer}=require('node:http'),{readFileSync,writeFileSync,mkdirSync}=require('node:fs'),{resolve,extname,sep}=require('node:path');
const root=require('./root.cjs');
const out=process.env.GYMLOGG_MOBILE_REPORT_DIR?resolve(process.env.GYMLOGG_MOBILE_REPORT_DIR):null;if(out)mkdirSync(out,{recursive:true});
const server=createServer((req,res)=>{const pathname=new URL(req.url,'http://localhost').pathname,file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname));if(!file.startsWith(root+sep)){res.writeHead(403);return res.end();}try{res.writeHead(200,{'Content-Type':{'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}[extname(file)]||'text/plain'});res.end(readFileSync(file));}catch{res.writeHead(404);res.end();}});
const stamp='2025-01-01T00:00:00.000Z';
const exercises=[['bench','Incline bench press (long user-defined machine setup)','Bröst','external',true],['lat','Lat pulldown','Rygg','external',true],['leg','Leg press','Ben','external',false],['bw','Pull-up','Rygg','bodyweight',false],['assist','Assisted pull-up','Rygg','assisted',false],['empty','Cable fly','Bröst','external',false]].map(([id,name,muscle,loadType,favorite],order)=>({id,name,loadType,favorite,muscle,order,createdAt:stamp}));
const workouts=[];for(let i=0;i<30;i++){const day=new Date(Date.UTC(2026,6,6+i*6)).toISOString().slice(0,10);for(const [n,e] of exercises.slice(0,5).entries()){const weight=n===3?0:n===4?20:70+Math.floor(i/8)*2.5+n*10;workouts.push({id:e.id+'-'+day,exerciseId:e.id,date:day,loadType:e.loadType,templateId:'upper',templateName:'Upper A',exerciseIndex:n,sets:[{weight,reps:8,rir:1,restSeconds:180},{weight,reps:7,rir:0,restSeconds:150},{weight,reps:6}],note:'Synthetic workout note'});}}
const data={exercises,workouts,templates:[{id:'upper',name:'Upper A – long gym workout template name',exerciseIds:['bench','lat','bw','assist'],setCounts:{bench:3,lat:3,bw:2,assist:2},createdAt:stamp,updatedAt:stamp}],trainingPhases:[{id:'a',name:'Building phase – long user-defined phase name',startDate:'2026-07-01',endDate:'2026-09-30',description:'Synthetic',createdAt:stamp,updatedAt:stamp}, {id:'b',name:'Cutting phase',startDate:'2026-10-01',endDate:'2026-12-31',description:'Synthetic',createdAt:stamp,updatedAt:stamp}],bodyWeights:[{id:'b1',date:'2026-12-27',weight:61.95},{id:'b2',date:'2026-12-31',weight:61.8}],cardioEntries:[{id:'c1',date:'2026-12-30',activity:'treadmill_walk',durationMinutes:30,speedKmh:5,inclinePercent:8,createdAt:stamp,updatedAt:stamp}],cardioPlans:[{id:'p1',activity:'treadmill_walk',durationMinutes:20,weekdays:[0,5,6],templateIds:['upper'],templateDays:[{templateId:'upper',weekdays:[5,6]}],createdAt:stamp,updatedAt:stamp}]};
const routes=[['home','#/','#overviewView'],['week','#/week','#weekView'],['templates','#/templates','#templatesView'],['exercises','#/categories','#categoriesView'],['exercise','#/exercise/bench','#exerciseView'],['analysis','#/analysis','#analysisView'],['progress','#/analysis/progress','#analysisDetailView'],['volume','#/analysis/volume','#analysisDetailView'],['sets','#/analysis/sets','#analysisDetailView'],['period','#/analysis/period','#periodCompareView'],['phases','#/training-phases','#trainingPhasesView'],['cardio','#/cardio','#cardioView'],['cardio-plans','#/cardio/plans','#cardioPlansView'],['weight','#/hem/vikt','#bodyWeightView'],['garmin','#/garmin','#viewGarmin'],['account','#/account','#accountView'],['clock','#/stopwatch','#stopwatchView'],['run','#/templates/upper/run','#templateRunView']];
const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function audit(page,sel,tag){
  const res=await page.evaluate(sel=>{
    const scope=document.querySelector(sel);
    if(!scope)throw new Error('missing '+sel);
    const valid=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e),d=e.closest('details:not([open])');return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility==='visible'&&!e.closest('[hidden],.visually-hidden')&&(!d||e===d||d.querySelector(':scope > summary')?.contains(e));};
    const box=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom};};
    const name=e=>e.id||e.getAttribute('aria-label')||e.getAttribute('class')||e.textContent.trim().slice(0,60)||e.tagName;
    const label=e=>['checkbox','radio'].includes(e.type)?(e.closest('label')||e.labels?.[0]||e):e;
    const controls=[...scope.querySelectorAll('button,a[href],summary,input:not([type=hidden]),select,textarea')].filter(valid).map(e=>{
      const target=label(e),r=box(target),id=name(e),s=getComputedStyle(e);
      return {id,tag:e.tagName,type:e.type||'',text:e.textContent.trim().slice(0,50),font:s.fontSize,inputMode:e.inputMode||'',disabled:e.disabled||false,...r,self:box(e),labelTarget:target!==e};
    });
    const overlap=[];
    for(let i=0;i<controls.length;i++)for(let j=i+1;j<controls.length;j++){
      const a=controls[i],b=controls[j],w=Math.min(a.right,b.right)-Math.max(a.x,b.x),h=Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y);if(w>2&&h>2&&!(a.labelTarget||b.labelTarget))overlap.push([a.id,b.id,Math.round(w),Math.round(h)]);
    }
    const clip=[...scope.querySelectorAll('button,a,summary,p,span,strong,label,h1,h2,h3,h4,small,td,th,div')].filter(e=>valid(e)&&e.clientWidth>0&&e.scrollWidth>e.clientWidth+2&&e.childElementCount<2&&!e.closest('svg')&&getComputedStyle(e).textOverflow!=='ellipsis').map(e=>({id:name(e),sw:e.scrollWidth,cw:e.clientWidth,text:e.textContent.trim().slice(0,70),overflow:getComputedStyle(e).overflowX}));
    const rings=[...scope.querySelectorAll('[class*="chevron"],[class*="arrow"]')].filter(e=>valid(e)&&e.tagName.toLowerCase()!=='svg'&&e.querySelector('svg')).map(e=>{const a=box(e),b=box(e.querySelector('svg'));return {id:name(e),w:a.w,h:a.h,svgW:b.w,svgH:b.h,dx:Math.abs((a.x+a.w/2)-(b.x+b.w/2)),dy:Math.abs((a.y+a.h/2)-(b.y+b.h/2))};}).filter(e=>e.w<=52&&e.h<=52&&(e.svgW>e.w+1||e.svgH>e.h+1||e.dx>1.5||e.dy>1.5));
    const b=box(scope),f=document.activeElement;
    return {viewport:innerWidth,height:innerHeight,doc:document.documentElement.scrollWidth,scope:{...b,scroll:scope.scrollWidth,client:scope.clientWidth},focus:{tag:f?.tagName,id:f?.id,type:f?.type},controls,small:controls.filter(a=>!a.disabled&&(a.w<43.5||a.h<43.5)),outside:controls.filter(a=>a.x<b.x-2||a.right>b.right+2),overlap:overlap.slice(0,30),clip:clip.slice(0,30),rings};
  },sel);
  return {...tag,...res};
}
async function runLang(browser,base,lang){
  const results=[],errors=[];const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(({data,lang})=>{if(localStorage.getItem('mobile-audit'))return;localStorage.setItem('mobile-audit','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(data));},{data,lang});
  const page=await ctx.newPage();page.setDefaultTimeout(4500);page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
  await page.goto(base+'/#/');await page.locator('#homeNextPass').waitFor();
  // Only ignore fixture's update-unavailable toast; no app file changes.
  await page.addStyleTag({content:'#toast {display:none!important}'});
  for(const w of [320,360,390,430]){
    await page.setViewportSize({width:w,height:844});
    const capture=async (name,sel,short=false)=>{
      await settle(page);const r=await audit(page,sel,{lang,w,name,short});results.push(r);
      const tag=lang+' '+w+' '+name;
      assert.ok(r.doc<=w+1&&r.scope.scroll<=r.scope.client+1,tag+' horizontal overflow');
      assert.ok(!['INPUT','TEXTAREA'].includes(r.focus.tag),tag+' autofocus '+JSON.stringify(r.focus));
      assert.deepEqual(r.outside,[],tag+' control outside surface');
      assert.ok(r.small.length===0,tag+' real hit target below 44px '+JSON.stringify(r.small.map(({id,w,h})=>({id,w,h}))));
      assert.deepEqual(r.rings,[],tag+' misaligned ring/chevron');
      if(name==='edit-template'){
        const distances=await page.locator('#templateSelectedList .template-selected-item').evaluateAll(rows=>rows.map(e=>{
          const box=s=>e.querySelector(s).getBoundingClientRect(),a=box('[data-template-remove-id]');
          return ['[data-direction="-1"]','[data-direction="1"]','[data-set-step="-1"]','[data-set-step="1"]'].map(s=>{const b=box(s);return Math.hypot(Math.max(0,b.left-a.right,a.left-b.right),Math.max(0,b.top-a.bottom,a.top-b.bottom));});
        }));
        assert.ok(distances.length>0&&distances.every(d=>d[0]>=100&&d[1]>=100&&d[2]>=20&&d[3]>=20),tag+' unsafe removal spacing '+JSON.stringify(distances));
      }
      if(name.startsWith('quicklog')){
        const boxes=await page.locator('#quickLogSets .set-row').evaluateAll(rows=>rows.map(row=>{
          const nodes=[...row.querySelectorAll('button,.weight,.reps,.set-rir,summary')].filter(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0);
          const overlap=[];for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){const a=nodes[i].getBoundingClientRect(),b=nodes[j].getBoundingClientRect();if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)overlap.push([nodes[i].className,nodes[j].className]);}return overlap;
        }));
        assert.ok(boxes.every(x=>x.length===0),tag+' set control overlap '+JSON.stringify(boxes));
      }
      if(out&&w===320&&lang==='sv'&&['quicklog','edit-template','edit-workout','inline-log','swap-new','quicklog-timer-short','analysis','period','weight','cardio-edit'].includes(name)){try{await page.screenshot({path:resolve(out,name+'.png')});}catch{}}
    };
    const click=async s=>page.locator(s).first().click();
    const flow=async(name,fn)=>{try{await fn();}catch(e){results.push({lang,w,name,error:String(e).split('\n')[0]});console.log('FLOW ERROR',lang,w,name,String(e).slice(0,900));}};
    const route=async(h,s)=>{await page.evaluate(h=>location.hash=h,h);await page.locator(s).waitFor();await page.evaluate(()=>scrollTo(0,0));await settle(page);};
    for(const [name,hash,sel] of routes){
      await flow(name,async()=>{
        await route(hash,sel);
        if(name==='exercises'){const group=page.locator('[data-category-toggle="Bröst"]');if(await group.getAttribute('aria-expanded')!=='true')await group.click();}
        if(name==='analysis'){for(const k of ['pr','weight','cardio','recovery']){const d=page.locator('details[data-phase2-key="'+k+'"]');if(await d.getAttribute('open')===null)await d.locator('summary').click();}}
        await capture(name,sel);
        if(name==='templates'){
          await click('[data-edit-template-id=upper]');await capture('edit-template','#templateEditorDialog');
          await click('#templateCardio > summary');await capture('template-cardio','#templateEditorDialog');
          await click('#templateCardioAdd');await page.locator('#templateCardioActivity').selectOption('treadmill_walk');await capture('template-cardio-new','#templateEditorDialog');
          const names=page.locator('#templateSelectedList .template-selected-item>span');const first=await names.first().innerText();
          await click('#templateSelectedList [data-template-move-id="bench"][data-direction="1"]');
          assert.notEqual(await names.first().innerText(),first);
          await click('#templateSelectedList [data-template-move-id="bench"][data-direction="-1"]');
          assert.equal(await names.first().innerText(),first);
          const output=page.locator('#templateSelectedList .template-selected-item').first().locator('output');const prior=Number(await output.innerText());
          await click('#templateSelectedList [data-template-set-id="bench"][data-set-step="1"]');
          assert.equal(Number(await output.innerText()),prior+1);
          await click('#templateEditorCancel');
          await click('#newTemplateBtn');await capture('new-template','#templateEditorDialog');await click('#templateEditorCancel');
          await click('#recentTraining [data-open-training-date]');await capture('saved-workout','#trainingDetailDialog');await click('#trainingDetailClose');
          await click('[data-open-training-delete]');await capture('delete-history','#trainingDeleteDialog');await click('#trainingDeleteClose');
        }
        if(name==='exercises'){
          await click('#addExerciseToggle');await capture('new-exercise',sel);await click('#addExerciseToggle');
        }
        if(name==='exercise'){
          await click('#editExerciseBtn');await capture('edit-exercise','#editExerciseDialog');await click('#editExerciseCancel');
          await click('#phaseFilterOpen');await capture('progress-filter','#phaseFilterDialog');await page.locator('#phasePeriod').selectOption('custom');await capture('progress-filter-custom','#phaseFilterDialog');await click('#phaseFilterClose');
          if(await page.locator('#logToggle').getAttribute('aria-expanded')!=='true')await click('#logToggle');await capture('inline-log','#logContent');await click('#logToggle');
          if(await page.locator('#historyToggle').getAttribute('aria-expanded')!=='true')await click('#historyToggle');const entry=page.locator('#historyList details').first();if(!await entry.evaluate(e=>e.open))await entry.locator('summary').click();await capture('exercise-history',sel);
          await click('#historyList [data-edit-workout-id]');await capture('edit-workout','#editWorkoutDialog');await click('#editWorkoutCancel');
        }
        if(name==='phases'){await click('[data-tp-action=edit]');await capture('phase-edit','[data-tp-form]');await click('[data-tp-action=cancel]');await click('[data-tp-action=new]');await capture('phase-new','[data-tp-form]');await click('[data-tp-action=cancel]');}
        if(name==='cardio'){await click('[data-cardio-add]');await page.locator('#cardioActivity').selectOption('treadmill_walk');await capture('cardio-new','#cardioDialog');await click('#cardioDialog [data-cardio-close]');await click('[data-cardio-edit]');await capture('cardio-edit','#cardioDialog');await click('#cardioDialog [data-cardio-close]');}
        if(name==='cardio-plans'){await click('[data-cp-action=edit]');await capture('cardio-plan-edit','[data-cp-form]');await click('[data-cp-action=cancel]');await click('[data-cp-action=new]');await page.locator('[data-cp-form] select[name=activity]').selectOption('bike');await capture('cardio-plan-new','[data-cp-form]');await click('[data-cp-action=cancel]');}
        if(name==='weight'){await click('#bodyWeightLogBtn');await capture('weight-new','#bodyWeightDialog');await click('#bodyWeightDialogClose');}
        if(name==='run'){
          await click('#templateAddSwapExerciseBtn');await capture('swap-existing','#templateSessionExerciseDialog');
          await click('[data-template-session-mode=swap]');await click('[data-template-session-source=new]');await capture('swap-new','#templateSessionExerciseDialog');
          await click('[data-template-session-mode=remove]');await capture('remove-from-run','#templateSessionExerciseDialog');
          assert.ok(await page.locator('#templateSessionRemoveTarget').isVisible());
          assert.ok(!await page.locator('#templateSessionExistingWrap').isVisible()&&!await page.locator('#templateSessionNewWrap').isVisible());
          assert.equal(await page.locator('#templateSessionSave').evaluate(e=>getComputedStyle(e).color),'rgb(255, 157, 138)');
          await click('#templateSessionCancel');
          await click('[data-template-log-id=bench]');await capture('quicklog','#quickLogDialog');
          await click('#quickLogSets .set-options-toggle');
          await click('#quickLogSets .set-rest-details summary');
          await capture('quicklog-rest-open','#quickLogDialog');
          const input=page.locator('#quickLogSets .set-rest-details[open] .set-rest-seconds').first();
          assert.equal(await input.getAttribute('inputmode'),'numeric');
          await click('#quickLogSets .set-rest-details[open] summary');
          await click('#quickLogSets .set-options-toggle');
          await click('#quickAddSetBtn');await capture('quicklog-add-set','#quickLogDialog');
          assert.ok(!['INPUT','TEXTAREA'].includes(await page.evaluate(()=>document.activeElement?.tagName)));
          await click('#quickLogSets .set-row:last-child .set-options-toggle');
          await click('#quickLogSets .set-row:last-child .remove-set-btn');
          await click('#quickLogDialog [data-rest-mode=timer]');await capture('quicklog-timer','#quickLogDialog');
          await page.setViewportSize({width:w,height:460});await page.locator('#quickLogDialog').evaluate(e=>e.scrollTop=500);await capture('quicklog-timer-short','#quickLogDialog',true);
          const sticky=await page.locator('#quickLogDialog').evaluate(e=>{const r=s=>e.querySelector(s).getBoundingClientRect(),a=r('.quick-log-clock-sticky'),f=r('.modal-actions'),d=e.getBoundingClientRect();return a.top>=d.top-1&&a.bottom<=f.top+1&&f.bottom<=d.bottom+2;});
          assert.ok(sticky,'short viewport sticky timer overlaps action footer');
          await page.setViewportSize({width:w,height:844});await click('#quickLogCancel');
        }
      });
      // Recover safely if a dialog-flow fixture failed. Only test data is involved.
      await page.evaluate(()=>{for(const d of document.querySelectorAll('dialog[open]'))d.close();for(const b of document.querySelectorAll('.modal-backdrop:not([hidden])'))b.hidden=true;document.body.classList.remove('modal-open');});
    }
    console.log('AUDITED',lang,w,results.filter(x=>x.w===w).length);
  }
  if(out)writeFileSync(resolve(out,lang+'.json'),JSON.stringify({results,errors},null,2));await ctx.close();assert.deepEqual(errors,[]);const failed=results.filter(x=>x.error);assert.deepEqual(failed,[],lang+' mobile flow failures');console.log('PASS '+lang+' '+results.length+' mobile view/dialog combinations');
}

async function runEmpty(browser,base,lang){
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
 try{
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await ctx.addInitScript(lang=>{if(localStorage.getItem('audit-empty'))return;localStorage.setItem('audit-empty','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify({exercises:[{id:'bench',name:'New exercise with no training history',muscle:'Bröst',loadType:'external',createdAt:'2026-01-01T00:00:00.000Z'}],workouts:[],templates:[],bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]}));},lang);
  const page=await ctx.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(base+'/#/');await page.locator('#homeNextPass').waitFor();
  let checked=0;
  for(const w of [320,360,390,430]){
   await page.setViewportSize({width:w,height:844});
   for(const [name,hash,sel] of routes.filter(x=>x[0]!=='run')){
    await page.evaluate(hash=>location.hash=hash,hash);await page.locator(sel).waitFor();await page.evaluate(()=>scrollTo(0,0));await settle(page);
    const r=await audit(page,sel,{lang,w,name:'empty-'+name}),tag=lang+' '+w+' empty '+name;
    assert.ok(r.doc<=w+1&&r.scope.scroll<=r.scope.client+1,tag+' overflow');assert.deepEqual(r.outside,[],tag+' control outside surface');assert.ok(r.small.length===0,tag+' undersized controls '+JSON.stringify(r.small.map(({id,w,h})=>({id,w,h}))));assert.deepEqual(r.rings,[],tag+' chevrons');assert.ok(!['INPUT','TEXTAREA'].includes(r.focus.tag),tag+' autofocus');checked++;
   }
  }
  assert.deepEqual(errors,[]);assert.equal(checked,68);console.log('PASS '+lang+' '+checked+' empty-state combinations');
 }finally{await ctx.close();}
}
(async()=>{let b;try{await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const opts={headless:true};if(process.env.GYMLOGG_CHROMIUM_PATH){opts.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;opts.args=['--no-sandbox','--disable-dev-shm-usage'];}b=await chromium.launch(opts);await Promise.all(['sv','en'].map(l=>runLang(b,base,l)));await Promise.all(['sv','en'].map(l=>runEmpty(b,base,l)));}finally{await b?.close();server.close();}})().catch(e=>{console.error(e);process.exit(1)});
