/* A template's cardio associations are a draft until the entire template saves. */
(function(){
  'use strict';
  const activities={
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
  const metrics={speedKmh:['Hastighet (km/h)','Speed (km/h)',0,100],inclinePercent:['Lutning (%)','Incline (%)',-30,100],level:['Nivå','Level',0,1000],distanceKm:['Distans (km)','Distance (km)',0,1000]};
  const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  const $=id=>document.getElementById(id);
  const host=()=>$('templateCardio');
  const chevron='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg>';
  let state=null,ctx;
  const t=(sv,en)=>ctx.t(sv,en);
  const name=p=>p.activity==='other'&&p.customName?p.customName:t(...(activities[p.activity]||activities.other).slice(0,2));
  const daysSv=['Mån','Tis','Ons','Tor','Fre','Lör','Sön'];
  const daysEn=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  const fullSv=['måndag','tisdag','onsdag','torsdag','fredag','lördag','söndag'];
  const fullEn=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const normalizedDays=value=>Array.isArray(value)?[...new Set(value.filter(d=>Number.isInteger(d)&&d>=0&&d<=6))].sort((a,b)=>a-b):null;
  const restriction=(plan,templateId)=>{
    const entry=(plan.templateDays||[]).find(item=>item.templateId===templateId);
    const days=normalizedDays(entry?.weekdays);
    return days?.length?days:null;
  };
  const sameDays=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function dayControls(id,days){
    return '<div class="tc-schedule" data-tc-plan-id="'+esc(id)+'"><span class="tc-schedule-label">'+t('Cardio på passdagar','Cardio on workout days')+'</span><div class="tc-day-modes" role="group" aria-label="'+t('Cardiodagar','Cardio days')+'"><button type="button" class="ghost" data-tc-day-mode="all" aria-pressed="'+(days===null)+'">'+t('Alla passdagar','All workout days')+'</button><button type="button" class="ghost" data-tc-day-mode="specific" aria-pressed="'+(days!==null)+'">'+t('Välj dagar','Choose days')+'</button></div>'+(days===null?'':'<div class="tc-weekdays" role="group" aria-label="'+t('Välj veckodagar','Choose weekdays')+'">'+daysSv.map((sv,d)=>'<button type="button" class="ghost" data-tc-weekday="'+d+'" aria-label="'+t(fullSv[d],fullEn[d])+'" aria-pressed="'+days.includes(d)+'">'+t(sv,daysEn[d])+'</button>').join('')+'</div><small>'+t('Cardio föreslås bara när denna passmall är planerad på valda dagar.','Cardio is suggested only when this workout template is scheduled on the selected days.')+'</small>')+'</div>';
  }
  function changeDays(button){
    const wrapper=button.closest('.tc-schedule');
    if(!wrapper||!state)return false;
    const id=wrapper.dataset.tcPlanId;
    const previous=id?state.days.get(id)??null:state.newDays;
    let next;
    if(button.dataset.tcDayMode==='all')next=null;
    else if(button.dataset.tcDayMode==='specific')next=previous===null?[]:previous;
    else if(button.dataset.tcWeekday!==undefined){
      const day=Number(button.dataset.tcWeekday),values=previous||[];
      next=values.includes(day)?values.filter(d=>d!==day):[...values,day].sort((a,b)=>a-b);
    }else return false;
    if(id){state.days.set(id,next);state.dirtyDays.add(id);}else state.newDays=next;
    const selector=button.dataset.tcDayMode!==undefined?'[data-tc-day-mode="'+button.dataset.tcDayMode+'"]':'[data-tc-weekday="'+button.dataset.tcWeekday+'"]';
    const container=wrapper.parentNode;
    wrapper.outerHTML=dayControls(id,next);
    container.querySelector(selector)?.focus({preventScroll:true});
    $('templateCardioError').textContent='';
    return true;
  }
  function updateCount(){
    $('templateCardioCount').textContent=state.selected.size+state.added.length+' '+t('kopplade','linked');
  }
  function list(){
    // Newly staged plans are only in memory. An unchecked new row is removed
    // from this draft; an unchecked existing row stages association removal.
    const all=[...state.initial,...state.added];
    $('templateCardioList').innerHTML=all.length?all.map(p=>{
      const added=state.added.includes(p),checked=added||state.selected.has(p.id);
      return '<div class="tc-plan-row"><label class="template-cardio-plan"><input type="checkbox" data-template-cardio-link="'+esc(p.id)+'" '+(checked?'checked':'')+'><span><strong>'+esc(name(p))+'</strong><small>'+esc([p.durationMinutes?String(p.durationMinutes)+' min':'',added?t('Ny • sparas med mallen','New • saved with template'):t('Befintlig plan','Existing plan')].filter(Boolean).join(' · '))+'</small></span></label><div class="tc-schedule-container"'+(checked?'':' hidden')+'>'+ (checked?dayControls(p.id,state.days.get(p.id)??null):'')+'</div></div>';
    }).join(''):'<p class="template-cardio-note">'+t('Inga cardioplaner ännu. Lägg till en nedan.','No cardio plans yet. Add one below.')+'</p>';
    updateCount();
  }
  function openForm(){
    const form=$('templateCardioNew');
    form.hidden=false;$('templateCardioAdd').hidden=true;state.newDays=null;
    form.innerHTML='<label>'+t('Aktivitet','Activity')+'<select id="templateCardioActivity"><option value="">'+t('Välj aktivitet','Choose activity')+'</option>'+Object.entries(activities).map(([v,[sv,en]])=>'<option value="'+v+'">'+t(sv,en)+'</option>').join('')+'</select></label><label id="templateCardioCustomWrap" hidden>'+t('Eget namn (valfritt)','Custom name (optional)')+'<input id="templateCardioCustom" type="text" maxlength="80" autocomplete="off"></label><label>'+t('Tid (min, valfritt)','Duration (min, optional)')+'<input id="templateCardioDuration" type="text" inputmode="numeric" placeholder="–" autocomplete="off"></label><details id="templateCardioSettings"><summary>'+t('Maskininställningar (valfritt)','Machine settings (optional)')+chevron+'</summary><div class="template-cardio-settings-grid">'+Object.entries(metrics).map(([key,[sv,en]])=>'<label id="templateCardioField-'+key+'" hidden>'+t(sv,en)+'<input type="text" inputmode="decimal" id="templateCardioValue-'+key+'" placeholder="–" autocomplete="off"></label>').join('')+'</div></details><div id="templateCardioNewDays">'+dayControls('',state.newDays)+'</div><div class="template-cardio-new-actions"><button type="button" class="ghost" data-template-cardio-action="cancel">'+t('Avbryt','Cancel')+'</button><button type="button" class="ghost" data-template-cardio-action="stage">'+t('Lägg till i mallen','Add to template')+'</button></div>';
    $('templateCardioSettings').hidden=true;
  }
  function resetForm(){
    state.newDays=null;$('templateCardioNew').hidden=true;$('templateCardioNew').innerHTML='';$('templateCardioAdd').hidden=false;
  }
  function fieldVisibility(){
    const activity=$('templateCardioActivity').value, allowed=activities[activity]?.[2]||[];
    $('templateCardioCustomWrap').hidden=activity!=='other';
    $('templateCardioSettings').hidden=!allowed.length;
    for(const key of Object.keys(metrics))$('templateCardioField-'+key).hidden=!allowed.includes(key);
  }
  function error(text){
    $('templateCardioError').textContent=text;
    host().open=true;
    return null;
  }
  function number(id,min,max,integer=false){
    const raw=$(id).value.trim();
    if(!raw)return undefined;
    if(!/^-?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw))return null;
    const n=Number(raw.replace(',','.'));
    return Number.isFinite(n)&&n>=min&&n<=max&&(!integer||Number.isInteger(n))?n:null;
  }
  function stage(){
    const activity=$('templateCardioActivity')?.value;
    if(!activities[activity])return error(t('Välj en aktivitet.','Choose an activity.'));
    const duration=number('templateCardioDuration',1,1440,true);
    if(duration===null)return error(t('Ange tid 1–1440 minuter i hela tal.','Enter duration 1–1440 whole minutes.'));
    if(state.newDays!==null&&!state.newDays.length)return error(t('Välj minst en cardiodag eller alla passdagar.','Choose at least one cardio day or all workout days.'));
    if(state.initial.length+state.added.length>=500)return error(t('Max 500 cardioplaner.','Maximum 500 cardio plans.'));
    const now=new Date().toISOString();
    const p={id:ctx.uid(),activity,weekdays:[],templateIds:[],createdAt:now,updatedAt:now};
    if(duration!==undefined)p.durationMinutes=duration;
    const custom=$('templateCardioCustom').value.trim();
    if(activity==='other'&&custom)p.customName=custom.slice(0,80);
    for(const key of activities[activity][2]){
      const [sv,en,min,max]=metrics[key],n=number('templateCardioValue-'+key,min,max);
      if(n===null){$('templateCardioSettings').open=true;return error(t(sv,en)+': '+min+'–'+max);}
      if(n!==undefined)p[key]=n;
    }
    state.days.set(p.id,state.newDays===null?null:[...state.newDays]);
    state.added.push(p);$('templateCardioError').textContent='';resetForm();list();return p;
  }
  function begin(templateId,plans,context){
    ctx=context;
    const initial=Array.isArray(plans)?plans.map(p=>({...p,templateIds:[...(p.templateIds||[])],weekdays:[...(p.weekdays||[])],templateDays:(p.templateDays||[]).map(item=>({templateId:item.templateId,weekdays:[...item.weekdays]}))})):[];
    state={templateId,initial,selected:new Set(initial.filter(p=>templateId&&p.templateIds.includes(templateId)).map(p=>p.id)),added:[],days:new Map(initial.map(p=>[p.id,restriction(p,templateId)])),dirtyDays:new Set(),newDays:null};
    host().open=false;host().innerHTML='<summary><span><strong>'+t('Cardio (valfritt)','Cardio (optional)')+'</strong><small id="templateCardioCount"></small></span><span class="template-cardio-chevron">'+chevron+'</span></summary><div class="template-cardio-body"><p class="template-cardio-note">'+t('Koppla befintliga cardioplaner eller skapa en ny. Allt sparas med passmallen.','Link existing cardio plans or create a new one. Changes are saved with the workout template.')+'</p><div id="templateCardioList"></div><button id="templateCardioAdd" class="ghost" type="button" data-template-cardio-action="new">+ '+t('Ny cardioplan','New cardio plan')+'</button><div id="templateCardioNew" hidden></div><p id="templateCardioError" role="alert"></p></div>';
    list();
    host().onchange=e=>{
      if(!state)return;
      if(e.target.id==='templateCardioActivity'){fieldVisibility();return;}
      if(!e.target.matches('[data-template-cardio-link]'))return;
      const id=e.target.dataset.templateCardioLink;
      $('templateCardioError').textContent='';
      if(state.added.some(p=>p.id===id)){if(!e.target.checked){state.added=state.added.filter(p=>p.id!==id);state.days.delete(id);list();}return;}
      if(e.target.checked)state.selected.add(id);else state.selected.delete(id);
      const container=e.target.closest('.tc-plan-row').querySelector('.tc-schedule-container');
      container.hidden=!e.target.checked;container.innerHTML=e.target.checked?dayControls(id,state.days.get(id)??null):'';
      updateCount();
    };
    host().onclick=e=>{
      const dayButton=e.target.closest('[data-tc-day-mode],[data-tc-weekday]');
      if(dayButton&&changeDays(dayButton))return;
      const action=e.target.closest('[data-template-cardio-action]')?.dataset.templateCardioAction;
      if(!action||!state)return;
      $('templateCardioError').textContent='';
      if(action==='new')openForm();
      else if(action==='cancel')resetForm();
      else if(action==='stage')stage();
    };
  }
  // Returns an updated array or null when the user needs to resolve an error.
  // Never mutates the input (which may have changed through cloud sync since
  // opening the template). Only apply the draft's explicit association deltas.
  function prepare(templateId,plans){
    if(!state)return Array.isArray(plans)?plans:[];
    if(!$('templateCardioNew').hidden){
      const activity=$('templateCardioActivity')?.value;
      const dirty=activity||state.newDays!==null||[...$('templateCardioNew').querySelectorAll('input')].some(input=>input.value.trim());
      if(dirty&&!stage())return null;
    }
    const current=Array.isArray(plans)?plans:[];
    if(current.length+state.added.length>500)return error(t('Max 500 cardioplaner.','Maximum 500 cardio plans.'));
    const byId=new Map(current.map(p=>[p.id,p]));
    const original=new Set(state.initial.filter(p=>state.templateId&&p.templateIds.includes(state.templateId)).map(p=>p.id));
    const add=[...state.selected].filter(id=>!original.has(id)),remove=[...original].filter(id=>!state.selected.has(id));
    if(add.some(id=>!byId.has(id)))return error(t('En vald cardioplan finns inte längre. Stäng och öppna mallen igen.','A selected cardio plan no longer exists. Close and reopen the template.'));
    if(add.some(id=>!(byId.get(id).templateIds||[]).includes(templateId)&&(byId.get(id).templateIds||[]).length>=500))return error(t('En vald cardioplan har redan 500 kopplade mallar.','A selected cardio plan already has 500 linked templates.'));
    const touched=[...state.selected].filter(id=>state.dirtyDays.has(id)||add.includes(id));
    const selected=[...state.selected,...state.added.map(p=>p.id)];
    if(selected.some(id=>Array.isArray(state.days.get(id))&&!state.days.get(id).length))return error(t('Välj minst en cardiodag eller alla passdagar.','Choose at least one cardio day or all workout days.'));
    // A concurrent edit to a different plan or template association is kept.
    // If someone changed this particular restriction since opening, ask the
    // user to reopen instead of silently overwriting a competing change.
    for(const id of touched){
      const item=byId.get(id);
      if(!item||(!add.includes(id)&&!(item.templateIds||[]).includes(templateId)))return error(t('En vald cardioplan har ändrats. Stäng och öppna mallen igen.','A selected cardio plan changed. Close and reopen the template.'));
      const initial=state.initial.find(p=>p.id===id);
      const old=restriction(initial,state.templateId),live=restriction(item,templateId),next=state.days.get(id)??null;
      if(!sameDays(old,live)&&!sameDays(live,next))return error(t('Cardiodagarna har ändrats på annat håll. Stäng och öppna mallen igen.','Cardio days have changed elsewhere. Close and reopen the template.'));
    }
    const now=new Date().toISOString(),removeSet=new Set(remove),addSet=new Set(add),daySet=new Set(touched);
    function withDays(p,days,templateIds){
      const templateDays=(p.templateDays||[]).filter(item=>item.templateId!==templateId);
      if(days?.length)templateDays.push({templateId,weekdays:[...days]});
      // Optional field absent when no restrictions remain, retaining legacy
      // semantics of all scheduled days without affecting standalone days.
      const next={...p,templateIds,updatedAt:now};
      if(templateDays.length)next.templateDays=templateDays;else delete next.templateDays;
      return next;
    }
    return [...current.map(p=>{
      if(removeSet.has(p.id))return withDays(p,null,(p.templateIds||[]).filter(id=>id!==templateId));
      if(addSet.has(p.id)||daySet.has(p.id)){
        const ids=[...new Set([...(p.templateIds||[]),templateId])];
        const days=state.days.get(p.id)??null;
        if(!addSet.has(p.id)&&sameDays(restriction(p,templateId),days))return p;
        return withDays(p,days,ids);
      }
      return p;
    }),...state.added.map(p=>withDays(p,state.days.get(p.id)??null,[templateId]))];
  }
  function clear(){state=null;if(host()){host().open=false;host().innerHTML='';host().onchange=null;host().onclick=null;}}
  window.GymloggTemplateCardio={begin,prepare,clear};
})();
