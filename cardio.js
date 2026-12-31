(function () {
  'use strict';
  const activities = {
    treadmill_walk:['Löpband – gång','Treadmill walk',['speedKmh','inclinePercent','distanceKm']],
    treadmill_run:['Löpband – löpning','Treadmill run',['speedKmh','inclinePercent','distanceKm']],
    bike:['Cykel','Bike',['speedKmh','level','distanceKm']],
    stair_climber:['Trappmaskin','Stair climber',['level']],
    elliptical:['Crosstrainer','Elliptical',['level','distanceKm']],
    rower:['Roddmaskin','Rower',['level','distanceKm']],
    outdoor_walk:['Promenad utomhus','Outdoor walk',['speedKmh','distanceKm']],
    outdoor_run:['Löpning utomhus','Outdoor run',['speedKmh','distanceKm']],
    other:['Annat','Other',['speedKmh','inclinePercent','level','distanceKm']]
  };
  const optional = {
    speedKmh:['Hastighet (km/h)','Speed (km/h)',0,100],
    inclinePercent:['Lutning (%)','Incline (%)',-30,100],
    level:['Nivå','Level',0,1000],
    distanceKm:['Distans (km)','Distance (km)',0,1000]
  };
  let ctx, period='week', visibleDates=15, edit=null, busy=false, undo=null, undoTimer, back='#/templates';
  const el=id=>document.getElementById(id);
  const t=(sv,en)=>ctx.t(sv,en);
  const esc=value=>String(value??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
  const icon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19h18M5 15v-4m5 4V8m5 7V5m5 10V3"/></svg>';
  const chevron='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
  const rows=()=>Array.isArray(ctx.getData().cardioEntries)?ctx.getData().cardioEntries:[];
  const plans=()=>Array.isArray(ctx.getData().cardioPlans)?ctx.getData().cardioPlans:[];
  const templates=()=>Array.isArray(ctx.getData().templates)?ctx.getData().templates:[];
  const templateName=value=>typeof value==='string'?value.trim().slice(0,80):'';
  const planLinkName=plan=>plan?name(plan):t('Raderad cardioplan','Deleted cardio plan');
  const templateLinkName=row=>row.templateId?(row.templateName||t('Kopplat till pass','Linked to workout')):t('Fristående','Standalone');
  const fmt=n=>new Intl.NumberFormat(ctx.locale,{maximumFractionDigits:2}).format(n);
  const name=row=>row.activity==='other'&&row.customName?row.customName:t(...(activities[row.activity]||activities.other).slice(0,2));
  function weekDays(now=new Date()){
    const monday=new Date(now); monday.setDate(monday.getDate()-((monday.getDay()+6)%7));
    return Array.from({length:7},(_,i)=>{const d=new Date(monday);d.setDate(d.getDate()+i);return ctx.localDate(d);});
  }
  const total=list=>list.reduce((sum,row)=>sum+row.durationMinutes,0);
  const dayCount=(from,to)=>validDate(from)&&validDate(to)&&from<=to?Math.round((Date.parse(to)-Date.parse(from))/86400000)+1:0;
  function selectedStart(list,today=ctx.localDate()){
    if(period==='week')return weekDays()[0];
    if(period==='month')return today.slice(0,7)+'-01';
    return [...list].map(row=>row.date).sort()[0]||null;
  }
  function filtered(list) {
    const today=ctx.localDate(), days=weekDays();
    return list.filter(row=>row.date<=today&&(period==='all'||(period==='week'?row.date>=days[0]:row.date.slice(0,7)===today.slice(0,7))));
  }
  function bars(list,days) {
    const values=days.map(day=>total(list.filter(row=>row.date===day))), max=Math.max(1,...values);
    return '<div class="cardio-bars" role="list">'+values.map((n,i)=>'<div role="listitem" aria-label="'+esc(new Intl.DateTimeFormat(ctx.locale,{weekday:'long'}).format(new Date(days[i]+'T12:00:00'))+', '+n+' min')+'"><i class="'+(!n?'cardio-bar-empty':'')+'" style="--cardio-bar:'+Math.round(n/max*100)+'%"></i><span>'+esc(t(['M','T','O','T','F','L','S'][i],['M','T','W','T','F','S','S'][i]))+'</span></div>').join('')+'</div>';
  }
  function render(context) {
    ctx=context;
    if(ctx.locked()) return;
    const all=rows(), days=weekDays(), week=all.filter(row=>row.date>=days[0]&&row.date<=ctx.localDate());
    el('cardioHome').innerHTML='<div class="cardio-home-top"><span>'+icon+' '+t('Cardio denna vecka','Cardio this week')+'</span><a class="cardio-link" href="#/cardio" data-cardio-origin="home">'+t('Visa cardio','View cardio')+chevron+'</a></div><div class="cardio-home-stats"><div><strong>'+fmt(total(week))+'</strong> <span>min</span><small>'+week.length+' '+t('pass',week.length===1?'session':'sessions')+'</small></div>'+bars(week,days)+'</div><a class="ghost cardio-home-add" href="#/cardio/new" data-cardio-origin="home">+ '+t('Logga cardio','Log cardio')+'</a>';
    el('cardioPass').innerHTML='<h3 class="subhead">Cardio</h3><a href="#/cardio" data-cardio-origin="pass" class="cardio-pass-link"><span>'+icon+'<span><strong>'+t('Cardiohistorik','Cardio history')+'</strong><small>'+fmt(total(week))+' min · '+t('denna vecka','this week')+'</small></span></span>'+chevron+'</a>';
    if(!el('cardioView').hidden) renderScreen();
  }
  function stepsCard(){
    const history=ctx.getRecoveryHistory?.(), latest=ctx.getGarminCache?.();
    const byDate=new Map();
    const add=(date,steps)=>{
      if(validDate(date)&&date<=ctx.localDate()&&typeof steps==='number'&&Number.isInteger(steps)&&steps>=0&&steps<=200000)byDate.set(date,steps);
    };
    if(Array.isArray(history))history.forEach(item=>add(item.date||item.data?.date,item.steps??item.data?.steps));
    else if(history&&typeof history==='object')Object.entries(history).forEach(([date,item])=>add(item?.date||item?.data?.date||date,item?.steps??item?.data?.steps));
    const date=latest?.data?.date||latest?.date;
    if(!byDate.has(date)&&(!latest?.data?.diagnostics||latest.data.diagnostics.daily>=200&&latest.data.diagnostics.daily<300))add(date,latest?.data?.steps);
    const entries=[...byDate].sort((a,b)=>b[0].localeCompare(a[0]));
    const newest=entries[0], matches=filtered(entries.map(([date,steps])=>({date,steps})));
    const avg=matches.length?Math.round(matches.reduce((sum,row)=>sum+row.steps,0)/matches.length):null;
    const countDays=dayCount(selectedStart(entries.map(([date])=>({date}))),ctx.localDate());
    return '<section class="cardio-steps"><h3>'+t('Steg · Garmin','Steps · Garmin')+'</h3><div class="cardio-summary"><div><small>'+t('Senast registrerat','Latest recorded')+'</small><strong>'+ (newest?fmt(newest[1]):'–')+'</strong><small>'+(newest?esc(ctx.formatDate(newest[0])):t('Ingen registrering','No record'))+'</small></div><div><small>'+t('Snitt steg/dag','Avg steps/day')+'</small><strong>'+(avg===null?'–':fmt(avg))+'</strong><small>'+matches.length+(countDays?'/'+countDays:'')+' '+t('registrerade dagar',matches.length===1?'recorded day':'recorded days')+'</small></div></div><p>'+t('Snittet gäller registrerade dagar i vald period; steg kan avse en del av dagen. Steg ingår inte i cardiotiden.','Average covers recorded days in the selected period; steps may represent part of a day. Steps are not counted as cardio time.')+'</p></section>';
  }
  function renderScreen(){
    const all=rows(), list=filtered(all), days=weekDays(), week=all.filter(row=>row.date>=days[0]&&row.date<=ctx.localDate());
    const sorted=[...list].sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt).localeCompare(String(a.createdAt))||a.id.localeCompare(b.id));
    const groups=new Map();
    sorted.forEach(row=>{if(!groups.has(row.date))groups.set(row.date,[]);groups.get(row.date).push(row);});
    const periods=[['week',t('Vecka','Week')],['month',t('Månad','Month')],['all',t('Alla','All')]];
    const daysInPeriod=dayCount(selectedStart(list),ctx.localDate()), average=daysInPeriod?total(list)*7/daysInPeriod:null,activeDays=new Set(week.map(row=>row.date)).size;
    el('cardioScreen').innerHTML='<a class="cardio-back" href="'+back+'">'+chevron+(back==='#/'?t('Hem','Home'):back==='#/analysis'?t('Analys','Analysis'):back==='#/cardio/plans'?t('Cardioplan','Cardio plan'):t('Pass','Workouts'))+'</a><div class="cardio-heading"><h2 id="cardioHeading" tabindex="-1">Cardio</h2><button class="primary" data-cardio-add>+ '+t('Logga cardio','Log cardio')+'</button></div><a class="ghost cardio-plan-link" href="#/cardio/plans" data-cardio-plans-origin="history"><span>'+t('Cardioplan','Cardio plan')+'</span>'+chevron+'</a><div class="cardio-filters" role="group" aria-label="'+t('Period','Period')+'">'+periods.map(([v,label])=>'<button type="button" class="ghost" data-cardio-period="'+v+'" aria-pressed="'+(period===v)+'">'+label+'</button>').join('')+'</div><div class="cardio-summary"><div><small>'+t('Totalt vald period','Total selected period')+'</small><strong>'+fmt(total(list))+' <span>min</span></strong><small>'+list.length+' '+t('pass',list.length===1?'session':'sessions')+'</small></div><div><small>'+(period==='week'?t('Veckans fördelning','Weekly breakdown'):t('Snitt min/vecka','Avg min/week'))+'</small><strong>'+(period==='week'?activeDays+'/7':average===null?'–':fmt(average))+' <span>'+(period==='week'?t('dagar','days'):'min')+'</span></strong>'+(period==='week'?bars(week,days):'<small>'+daysInPeriod+' '+t('dagar','days')+'</small>')+'</div></div>'+stepsCard()+'<div class="cardio-undo" role="status" '+(!undo?'hidden':'')+'>'+ (undo?esc(t('Cardiopass raderat','Cardio session deleted'))+'<button type="button" class="ghost" data-cardio-undo>'+t('Ångra','Undo')+'</button>':'')+'</div><h3>'+t('Historik','History')+'</h3>'+([...groups].slice(0,visibleDates).map(([date,entries])=>'<section class="cardio-date"><h4>'+esc(ctx.formatDate(date))+'</h4>'+entries.map(row=>'<button type="button" class="cardio-history-row" data-cardio-edit="'+esc(row.id)+'"><span><strong>'+esc(name(row))+'</strong><small>'+esc(details(row))+'</small></span><b>'+fmt(row.durationMinutes)+' min</b>'+chevron+'</button>').join('')+'</section>').join('')||'<p class="cardio-empty">'+t('Inga cardiopass för perioden.','No cardio sessions for this period.')+'</p>')+(groups.size>visibleDates?'<button type="button" class="ghost cardio-more" data-cardio-more>'+t('Visa fler','Show more')+' ('+Math.min(visibleDates,groups.size)+'/'+groups.size+')</button>':'');
  }
  function details(row){
    return [templateLinkName(row),...Object.entries(optional).filter(([key])=>Number.isFinite(row[key])).map(([key])=>fmt(row[key])+({speedKmh:' km/h',inclinePercent:' %',level:' '+t('nivå','level'),distanceKm:' km'}[key]))].join(' · ');
  }
  function renderAnalysis(host,context){
    if(!host)return;
    const prior=ctx;ctx={...(ctx||{}),...context};
    const from=context.range?.from||ctx.localDate(),to=context.range?.to&&context.range.to<ctx.localDate()?context.range.to:ctx.localDate();
    const all=rows().filter(row=>row.date>=from&&row.date<=to);
    const groups=new Map();
    all.forEach(row=>{const key=row.activity==='other'?'other:'+String(row.customName||''):row.activity;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);});
    const periodDays=dayCount(from,to),avg=periodDays?total(all)*7/periodDays:null;
    host.innerHTML='<div class="cardio-analysis"><div class="cardio-summary"><div><small>'+t('Vald period','Selected period')+'</small><strong>'+fmt(total(all))+' <span>min</span></strong><small>'+all.length+' '+t('pass',all.length===1?'session':'sessions')+'</small></div><div><small>'+t('Snitt min/vecka','Avg min/week')+'</small><strong>'+(avg===null?'–':fmt(avg))+' <span>min</span></strong></div></div>'+([...groups].sort((a,b)=>total(b[1])-total(a[1])).map(([activity,items])=>'<section class="cardio-analysis-row"><div><strong>'+esc(name(items[0]))+'</strong><span>'+fmt(total(items))+' min · '+items.length+' '+t('pass',items.length===1?'session':'sessions')+'</span></div>'+Object.entries(optional).map(([key,[sv,en]])=>{const values=items.filter(row=>Number.isFinite(row[key]));if(!values.length)return '';const vals=values.map(row=>row[key]);return '<small>'+esc(t(sv,en))+': '+fmt(vals.reduce((a,b)=>a+b,0)/vals.length)+' ('+t('snitt','avg')+' · '+values.length+'/'+items.length+')</small>';}).join('')+'</section>').join('')||'<p class="cardio-empty">'+t('Ingen cardio i vald period.','No cardio in selected period.')+'</p>')+'<a class="cardio-link" href="#/cardio" data-cardio-origin="analysis">'+t('Visa cardio','View cardio')+chevron+'</a></div>';
    ctx=prior;
  }
  function fields(){
    const activity=el('cardioActivity').value;
    el('cardioCustomWrap').hidden=activity!=='other';
    for(const key of Object.keys(optional))el('cardioField-'+key).hidden=!(activities[activity]?.[2]||[]).includes(key);
  }
  function open(id,prefill={}){
    const dlg=el('cardioDialog'), content=el('cardioDialogContent');
    if(!ctx||ctx.locked()||busy||!dlg||dlg.open||!content)return false;
    const row=id?rows().find(x=>x.id===id):null;
    if(id&&!row)return false;
    const plan=row?.planId?plans().find(x=>x.id===row.planId):!row&&prefill.planId?plans().find(x=>x.id===prefill.planId):null;
    // A caller cannot invent a plan association. Historical references to a
    // removed plan remain valid on edit (until the user explicitly clears it).
    if(!row&&prefill.planId&&!plan)return false;
    const source=row||plan||{};
    const date=row?.date||(validDate(prefill.date)&&prefill.date<=ctx.localDate()?prefill.date:ctx.localDate());
    const liveTemplateNames=new Map(templates().map(item=>[item.id,templateName(item.name)]));
    const templateNames=new Map(liveTemplateNames);
    let selectedTemplateId='';
    if(row?.templateId){
      selectedTemplateId=row.templateId;
      // Preserve the actual linked workout name at the time of this log,
      // including a deleted or renamed template. A missing historical name
      // is never replaced with an invented name in the saved entry.
      templateNames.set(selectedTemplateId,templateName(row.templateName));
    }else if(!row&&prefill.templateId&&templateNames.has(prefill.templateId)){
      selectedTemplateId=prefill.templateId;
      const snapshot=templateName(prefill.templateName);
      if(snapshot)templateNames.set(selectedTemplateId,snapshot);
    }
    const planId=row?.planId||plan?.id||'';
    const planActivity=row?.activity||plan?.activity;
    edit={profile:ctx.profile, original:row?JSON.stringify(row):null,id:row?.id,templateNames,planId,planActivity};
    const templateOptions='<option value="">'+t('Ingen · fristående','None · standalone')+'</option>'+[...templateNames].map(([key,label])=>'<option value="'+esc(key)+'" '+(selectedTemplateId===key?'selected':'')+'>'+esc(label||liveTemplateNames.get(key)||t('Raderad passmall','Deleted workout template'))+'</option>').join('');
    const planControl=planId?'<label class="cardio-plan-association"><input type="checkbox" id="cardioPlanLink" checked><span><strong>'+t('Koppla till cardioplan','Link to cardio plan')+'</strong><small>'+esc(planLinkName(plan))+'</small></span></label>':'';
    content.innerHTML='<header><h2 id="cardioDialogTitle" tabindex="-1">'+(row?t('Ändra cardio','Edit cardio'):t('Logga cardio','Log cardio'))+'</h2><button type="button" class="ghost cardio-close" data-cardio-close aria-label="'+t('Stäng','Close')+'">×</button></header><form id="cardioForm" novalidate><label>'+t('Aktivitet','Activity')+'<select id="cardioActivity" required><option value="">'+t('Välj aktivitet','Choose activity')+'</option>'+Object.entries(activities).map(([key,[sv,en]])=>'<option value="'+key+'" '+(source.activity===key?'selected':'')+'>'+t(sv,en)+'</option>').join('')+'</select></label><label id="cardioCustomWrap">'+t('Eget namn (valfritt)','Custom name (optional)')+'<input id="cardioCustom" maxlength="80" value="'+esc(source.customName)+'"></label><div class="cardio-form-grid"><label>'+t('Datum','Date')+'<input type="date" id="cardioDate" required value="'+esc(date)+'"></label><label>'+t('Tid (min)','Duration (min)')+'<input id="cardioDuration" type="number" inputmode="numeric" min="1" max="1440" step="1" required value="'+esc(source.durationMinutes)+'"></label></div><div class="cardio-form-grid">'+Object.entries(optional).map(([key,[sv,en,min,max]])=>'<label id="cardioField-'+key+'">'+t(sv,en)+'<input type="number" id="cardioValue-'+key+'" inputmode="decimal" step="any" min="'+min+'" max="'+max+'" value="'+esc(source[key])+'" placeholder="'+t('Valfritt','Optional')+'"></label>').join('')+'</div><label>'+t('Koppla till pass (valfritt)','Link to workout (optional)')+'<select id="cardioTemplate">'+templateOptions+'</select></label>'+planControl+'<label>'+t('Anteckning (valfritt)','Note (optional)')+'<textarea id="cardioNote" maxlength="500" rows="2">'+esc(row?.note)+'</textarea></label><p class="cardio-error" id="cardioError" role="alert"></p><footer><button type="button" class="ghost" data-cardio-close>'+t('Avbryt','Cancel')+'</button><button type="submit" class="primary">'+t('Spara','Save')+'</button></footer>'+(row?'<button type="button" class="ghost cardio-danger" data-cardio-delete>'+t('Radera cardiopass','Delete cardio session')+'</button>':'')+'</form>';
    fields();
    el('cardioActivity').addEventListener('change',()=>{
      fields();
      // A different activity is not automatically completion of this plan;
      // the user can still explicitly choose to associate it.
      if(el('cardioPlanLink')&&el('cardioActivity').value!==edit?.planActivity)el('cardioPlanLink').checked=false;
    });
    el('cardioForm').addEventListener('submit',save);
    dlg.showModal();
    el('cardioDialogTitle').focus({preventScroll:true});
    return true;
  }
  function openPlan(plan,options={}){
    if(!plan?.id)return false;
    return open(null,{...options,planId:plan.id});
  }
  function close(){if(el('cardioDialog').open)el('cardioDialog').close();edit=null;}
  const scope=state=>state&&state.profile===ctx.profile&&!ctx.locked();
  const fail=text=>{if(el('cardioError'))el('cardioError').textContent=text;};
  function validDate(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;const d=new Date(date+'T12:00:00');return Number.isFinite(d.getTime())&&ctx.localDate(d)===date;}
  function value(input,min,max,integer=false){if(input.validity.badInput||input.value===''||!Number.isFinite(input.valueAsNumber)||input.valueAsNumber<min||input.valueAsNumber>max||(integer&&!Number.isInteger(input.valueAsNumber)))return null;return input.valueAsNumber;}
  function setBusy(flag){busy=flag;el('cardioDialogContent')?.querySelectorAll('button').forEach(button=>button.disabled=flag);}
  async function save(event){
    event.preventDefault();
    const state=edit;if(busy||!scope(state))return;
    const current=state.id?rows().find(x=>x.id===state.id):null;
    if(state.id&&(!current||JSON.stringify(current)!==state.original))return fail(t('Passet ändrades. Stäng och öppna igen.','Session changed. Close and reopen.'));
    const activity=el('cardioActivity').value,date=el('cardioDate').value,durationMinutes=value(el('cardioDuration'),1,1440,true);
    if(!activities[activity]||!validDate(date)||date>ctx.localDate()||durationMinutes===null)return fail(t('Välj aktivitet, datum i dag eller tidigare och tid 1–1440 minuter.','Choose an activity, today or an earlier date and duration of 1–1440 minutes.'));
    if(!current&&rows().length>=20000)return fail(t('Gränsen för cardiopass är nådd. Exportera din historik innan du fortsätter.','Cardio entry limit reached. Export your history before continuing.'));
    const timestamp=new Date().toISOString();
    const row={id:current?.id||ctx.uid(),activity,date,durationMinutes,createdAt:current?.createdAt||timestamp,updatedAt:timestamp};
    if(activity==='other'&&el('cardioCustom').value.trim())row.customName=el('cardioCustom').value.trim().slice(0,80);
    const note=el('cardioNote').value.trim();if(note)row.note=note.slice(0,500);
    const linkedTemplate=el('cardioTemplate').value;
    if(linkedTemplate&&state.templateNames.has(linkedTemplate)){
      row.templateId=linkedTemplate;
      const snapshot=state.templateNames.get(linkedTemplate);
      if(snapshot)row.templateName=snapshot;
    }
    if(state.planId&&el('cardioPlanLink')?.checked)row.planId=state.planId;
    for(const [key,[sv,en,min,max]] of Object.entries(optional)){
      const input=el('cardioValue-'+key);
      if(!activities[activity][2].includes(key)){if(current?.activity===activity&&Number.isFinite(current[key]))row[key]=current[key];continue;}
      if(input.value!==''||input.validity.badInput){const n=value(input,min,max);if(n===null)return fail(t(sv,en)+': '+min+'–'+max);row[key]=n;}
    }
    const model=ctx.getData(), before=rows(), next=current?before.map(x=>x.id===row.id?row:x):[...before,row];
    model.cardioEntries=next;setBusy(true);
    let ok=false;try{ok=await ctx.saveData();}catch{}finally{setBusy(false);}
    if(!ok){if(ctx.getData()===model&&model.cardioEntries===next)model.cardioEntries=before;fail(t('Kunde inte spara. Försök igen.','Could not save. Try again.'));return;}
    if(scope(state)){close(); if(!filtered([row]).length){period='all';visibleDates=15;}ctx.refresh();}
  }
  async function remove(){
    const state=edit;if(busy||!state?.id||!scope(state))return;
    const current=rows().find(x=>x.id===state.id);
    if(!current||JSON.stringify(current)!==state.original)return fail(t('Passet ändrades. Stäng och öppna igen.','Session changed. Close and reopen.'));
    if(!window.confirm(t('Radera detta cardiopass?','Delete this cardio session?')))return;
    const model=ctx.getData(),before=rows(),next=before.filter(x=>x.id!==state.id);
    model.cardioEntries=next;setBusy(true);
    let ok=false;try{ok=await ctx.saveData();}catch{}finally{setBusy(false);}
    if(!ok){if(ctx.getData()===model&&model.cardioEntries===next)model.cardioEntries=before;fail(t('Kunde inte radera. Försök igen.','Could not delete. Try again.'));return;}
    if(scope(state)){
      if(!el('cardioView').hidden){
        undo={row:current,profile:ctx.profile,model};clearTimeout(undoTimer);undoTimer=setTimeout(()=>{undo=null;if(!el('cardioView').hidden)renderScreen();},8000);
      }
      close();ctx.refresh();
    }
  }
  async function restore(){
    const state=undo;if(busy||!scope(state)||ctx.getData()!==state.model||rows().length>=20000||rows().some(x=>x.id===state.row.id))return;
    clearTimeout(undoTimer);undo=null;
    const model=ctx.getData(),before=rows(),next=[...before,state.row];model.cardioEntries=next;busy=true;
    let ok=false;try{ok=await ctx.saveData();}catch{}finally{busy=false;}
    if(!ok&&ctx.getData()===model&&model.cardioEntries===next)model.cardioEntries=before;
    if(scope(state))ctx.refresh();
  }
  document.addEventListener('click',event=>{
    if(!ctx||ctx.locked())return;
    const link=event.target.closest('[data-cardio-origin]');if(link){back=link.dataset.cardioOrigin==='home'?'#/':link.dataset.cardioOrigin==='analysis'?'#/analysis':link.dataset.cardioOrigin==='plans'?'#/cardio/plans':'#/templates';return;}
    const button=event.target.closest('button');if(!button)return;
    if(button.hasAttribute('data-cardio-period')){period=button.dataset.cardioPeriod;visibleDates=15;renderScreen();el('cardioScreen').querySelector('[data-cardio-period="'+period+'"]')?.focus();}
    else if(button.hasAttribute('data-cardio-more')){visibleDates+=15;renderScreen();}
    else if(button.hasAttribute('data-cardio-add'))open();
    else if(button.hasAttribute('data-cardio-edit'))open(button.dataset.cardioEdit);
    else if(button.hasAttribute('data-cardio-close')&&!busy)close();
    else if(button.hasAttribute('data-cardio-delete'))remove();
    else if(button.hasAttribute('data-cardio-undo'))restore();
  });
  document.addEventListener('DOMContentLoaded',()=>{
    el('cardioDialog').addEventListener('cancel',e=>{if(busy)e.preventDefault();else edit=null;});
    el('cardioDialog').addEventListener('close',()=>{if(!el('cardioDialog').open)edit=null;});
  });
  window.GymloggCardio={render,renderAnalysis,open,openPlan,leave(){close();clearTimeout(undoTimer);undo=null;},originTab(){return back==='#/'?'overview':back==='#/analysis'?'stopwatch':'templates';},reset(){period='week';visibleDates=15;},refresh:renderScreen};
})();
