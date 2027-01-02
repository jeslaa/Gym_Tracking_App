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
const exercises=[['a','Incline bench press (long user-defined machine setup)','Bröst'],['b','Lat pulldown','Rygg'],['c','Leg press','Ben'],['d','Cable curl','Biceps']].map(([id,name,muscle],order)=>({id,name,muscle,order,loadType:'external',createdAt:stamp}));
const sets=[{weight:77.5,reps:8,rir:1,restSeconds:180},{weight:77.5,reps:7,rir:0},{weight:77.5,reps:6}];
const fixture={exercises,workouts:exercises.map(e=>({id:'old-'+e.id,exerciseId:e.id,templateId:'upper',templateName:'Upper A',date:'2026-12-27',loadType:'external',sets})),templates:[{id:'upper',name:'Upper A – long gym workout template name',exerciseIds:exercises.map(e=>e.id),setCounts:{a:3,b:3,c:3,d:3},createdAt:stamp,updatedAt:stamp}]};
const lime='rgb(183, 239, 69)',dark='rgb(24, 33, 11)',red='rgb(255, 157, 138)',blue='rgb(144, 183, 255)';
const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
async function rect(locator){return locator.evaluate(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,color:s.color,bg:s.backgroundColor,font:parseFloat(s.fontSize)};});}
async function style(locator,kind,tag){
  const r=await rect(locator);
  assert.ok(r.width>=43.5&&r.height>=43.5,tag+' target '+JSON.stringify(r));
  if(kind==='primary'){assert.equal(r.color,dark,tag);assert.equal(r.bg,lime,tag);}
  if(kind==='support'){assert.equal(r.color,lime,tag);assert.notEqual(r.bg,lime,tag);}
  if(kind==='danger')assert.equal(r.color,red,tag);
  if(kind==='edit')assert.equal(r.color,blue,tag);
  return r;
}
async function geometry(page,tag,dialog=false){
  const a=await page.evaluate(dialog=>{
    const d=document.querySelector('#quickLogDialog');
    const parent=dialog?d:document.querySelector('#templateRunView');
    const b=parent.getBoundingClientRect();
    const focus=document.activeElement?.tagName;
    return {w:innerWidth,scroll:document.documentElement.scrollWidth,parentWidth:parent.clientWidth,parentScroll:parent.scrollWidth,focus,left:b.left,right:b.right};
  },dialog);
  assert.ok(a.scroll<=a.w+1&&a.parentScroll<=a.parentWidth+1&&a.left>=-1&&a.right<=a.w+1,tag+' overflow '+JSON.stringify(a));
  assert.ok(!['INPUT','TEXTAREA'].includes(a.focus),tag+' unexpected keyboard focus '+a.focus);
}
(async()=>{
  let browser;
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const base='http://127.0.0.1:'+server.address().port;
    const opt={headless:true};
    if(process.env.GYMLOGG_CHROMIUM_PATH){opt.executablePath=process.env.GYMLOGG_CHROMIUM_PATH;opt.args=['--no-sandbox','--disable-dev-shm-usage'];}
    browser=await chromium.launch(opt);
    for(const lang of ['sv','en'])for(const width of [320,360,390,430]){
      const tag=lang+' '+width;
      const ctx=await browser.newContext({viewport:{width,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',timezoneId:'Europe/Stockholm'});
      const page=await ctx.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
      await ctx.addInitScript(({fixture,lang})=>{if(localStorage.getItem('hierarchy-seeded'))return;localStorage.setItem('hierarchy-seeded','1');localStorage.setItem('gymlogg-guest-mode-v1','1');localStorage.setItem('gymlogg-language-v1',lang);localStorage.setItem('gymlogg-v1',JSON.stringify(fixture));},{fixture,lang});
      await page.clock.setFixedTime(new Date('2027-01-01T12:00:00+01:00'));
      await page.goto(base+'/#/templates');await page.locator('[data-start-template-id=upper]').click();
      await page.locator('#templateRunList .template-run-item.next').waitFor();
      await settle(page);await geometry(page,tag);
      await style(page.locator('.template-run-item.next [data-template-log-id]'),'primary',tag+' next');
      for(const b of await page.locator('.template-run-item:not(.next) [data-template-log-id]').all())await style(b,'support',tag+' other logs');
      await style(page.locator('#templateAddSwapExerciseBtn'),'edit',tag+' edit workout');
      await style(page.locator('#templateFinishBtn'),'primary',tag+' finish');
      await style(page.locator('#templateClockToggle'),'support',tag+' timer start');
      await page.locator('[data-template-log-id=a]').click();
      const dlg=page.locator('#quickLogDialog'),rows=dlg.locator('.set-row');
      await rows.first().waitFor();await settle(page);await geometry(page,tag,true);
      assert.equal(await rows.count(),3);
      assert.equal(await dlg.locator('.set-check,#quickLogSetCount').count(),0,tag+' no set checklist');
      assert.match(await rows.first().locator('.set-reference').innerText(),/77[,.]5.*8/);
      assert.ok((await rect(rows.first().locator('.set-reference'))).font>=11.5);
      await style(dlg.locator('#quickLogSave'),'primary',tag+' quick save');
      await style(dlg.locator('#quickAddSetBtn'),'support',tag+' add set');
      await style(dlg.locator('#quickLogCancel'),'ghost',tag+' cancel');
      await rows.first().locator('.set-options-toggle').click();
      await style(rows.first().locator('.remove-set-btn'),'danger',tag+' remove');
      await rows.first().locator('.set-options-toggle').click();
      await style(dlg.locator('#quickLogClockToggle'),'support',tag+' clock');
      for(const mode of ['stopwatch','timer']){
        await dlg.locator('[data-rest-mode='+mode+']').click();await settle(page);
        if(mode==='timer'){
          for(const b of await dlg.locator('[data-rest-minutes]').all())await style(b,'ghost',tag+' timer minutes');
          await dlg.locator('[data-rest-minutes="3"]').click();assert.match(await dlg.locator('#quickLogClockTime').innerText(),/03:00/);
        }
        // Both existing rest clocks still start/pause via their own controls.
        const toggle=dlg.locator('#quickLogClockToggle');
        assert.equal(await toggle.getAttribute('aria-pressed'),'false',tag+' '+mode+' ready');
        await toggle.click();assert.equal(await toggle.getAttribute('aria-pressed'),'true',tag+' '+mode+' started');
        await toggle.click();assert.equal(await toggle.getAttribute('aria-pressed'),'false',tag+' '+mode+' paused');
        await dlg.evaluate(e=>e.scrollTop=500);await settle(page);
        const box=await rect(dlg),clock=await rect(dlg.locator('.quick-log-clock-sticky')),footer=await rect(dlg.locator('.modal-actions'));
        assert.ok(clock.y>=box.y-1&&clock.bottom<=footer.y+1&&footer.bottom<=box.bottom+2,tag+' sticky geometry '+JSON.stringify({box,clock,footer}));
        await geometry(page,tag+' '+mode,true);
        await dlg.evaluate(e=>e.scrollTop=0);
      }
      // Existing input/undo behaviors remain accessible. Exercise save stages the
      // exact actual values; cancelling the workout still discards staged data.
      await rows.first().locator('.reps').fill('9');
      await rows.first().locator('.set-rir').selectOption('1');
      await rows.first().locator('.set-options-toggle').click();
      await rows.first().locator('.set-rest-details summary').click();
      await rows.first().locator('.set-rest-seconds').fill('120');
      await dlg.locator('#quickAddSetBtn').click();assert.equal(await rows.count(),4);
      if(await rows.last().locator('.set-options-toggle').getAttribute('aria-expanded')!=='true')await rows.last().locator('.set-options-toggle').click();
      await rows.last().locator('.remove-set-btn').click();assert.equal(await rows.count(),3);
      await page.locator('#toastActionBtn').click();assert.equal(await rows.count(),4);
      if(await rows.last().locator('.set-options-toggle').getAttribute('aria-expanded')!=='true')await rows.last().locator('.set-options-toggle').click();
      await rows.last().locator('.remove-set-btn').click();assert.equal(await rows.count(),3);
      await dlg.locator('#quickLogSave').click();
      await page.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent.includes('Lat pulldown'));
      assert.equal(await dlg.locator('#quickLogClockToggle').getAttribute('aria-pressed'),'false',tag+' saving does not start clock');
      await dlg.locator('#quickLogCancel').click();await page.locator('#quickLogBackdrop').waitFor({state:'hidden'});
      await style(page.locator('[data-template-log-id=a]'),'edit',tag+' draft edit');
      await style(page.locator('[data-template-log-id=b]'),'primary',tag+' next after draft');
      await page.locator('[data-template-log-id=a]').click();await rows.first().waitFor();
      assert.equal(await rows.first().locator('.reps').inputValue(),'9');
      assert.equal(await rows.first().locator('.set-rir').inputValue(),'1');
      assert.equal(await rows.first().locator('.set-rest-seconds').inputValue(),'120');
      await dlg.locator('#quickLogCancel').click();
      await page.locator('#templateCancelBtn').click();await page.locator('#templatesView').waitFor();
      assert.equal(await page.locator('#recentTraining [data-open-training-date="2027-01-01"]').count(),0,tag+' cancelled draft must not be in history');
      await page.locator('[data-start-template-id=upper]').click();await page.locator('#templateRunView').waitFor();
      assert.equal(await page.locator('.template-run-item.done').count(),0);
      await page.locator('[data-template-log-id=a]').click();await rows.first().waitFor();
      assert.equal(await rows.first().locator('.reps').inputValue(),'8');
      if(width===390){
        await rows.first().locator('.reps').fill('10');
        await dlg.locator('#quickLogSave').click();
        await page.waitForFunction(()=>document.querySelector('#quickLogTitle')?.textContent.includes('Lat pulldown'));
        await dlg.locator('#quickLogCancel').click();
        await page.locator('#templateFinishBtn').click();await page.locator('#templatesView').waitFor();
        const saved=page.locator('#recentTraining [data-open-training-date="2027-01-01"]');
        await saved.click();await page.locator('#trainingDetailDialog').waitFor();
        const detail=await page.locator('#trainingDetailList').innerText();
        assert.match(detail,/Incline bench press/);assert.match(detail,/77[,.]5\s*kg\s+10/);
        await page.locator('#trainingDetailClose').click();
      }else await dlg.locator('#quickLogCancel').click();
      assert.deepEqual(errors,[],tag+' page errors');
      await ctx.close();console.log('PASS',tag,'hierarchy, sticky modes, inputs and draft cancellation');
    }
  }finally{await browser?.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
