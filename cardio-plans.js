/* Gymlogg recurring cardio plans. Planning never creates a cardio log. */
(function(root){
  'use strict';
  const states=new WeakMap(), PAGE=15, MAX_PLANS=500, MAX_TEMPLATES=500;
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
  const dayLabels=[['Mån','Mon'],['Tis','Tue'],['Ons','Wed'],['Tor','Thu'],['Fre','Fri'],['Lör','Sat'],['Sön','Sun']];
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const T=(c,sv,en)=>esc(c.t(sv,en));
  const svg=path=>'<svg class="cp-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="'+path+'"/></svg>';
  const right=svg('M9 6 15 12 9 18'),left=svg('M15 6 9 12 15 18'),down=svg('M6 9 12 15 18 9');
  const plans=c=>Array.isArray(c.getData().cardioPlans)?c.getData().cardioPlans:[];
  const templates=c=>Array.isArray(c.getData().templates)?c.getData().templates:[];
  const fmt=(n,locale)=>new Intl.NumberFormat(locale||'sv-SE',{maximumFractionDigits:2}).format(n);
  function activityName(plan,t=(sv)=>sv){return plan?.activity==='other'&&plan.customName?plan.customName:t(...(activities[plan?.activity]||activities.other).slice(0,2));}
  function formatSettings(plan,t=(sv)=>sv,locale='sv-SE'){
    return Object.keys(optional).filter(k=>Number.isFinite(plan?.[k])).map(k=>fmt(plan[k],locale)+({speedKmh:' km/h',inclinePercent:' %',level:' '+t('nivå','level'),distanceKm:' km'}[k])).join(' · ');
  }
  function weekday(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return -1;
    const d=new Date(date+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==date)return -1;
    return (d.getUTCDay()+6)%7;
  }
  function templateRestriction(plan,id){
    const row=(Array.isArray(plan?.templateDays)?plan.templateDays:[]).find(x=>x?.templateId===id);
    return Array.isArray(row?.weekdays)?row.weekdays:null;
  }
  function matchingTemplateIds(plan,date,templateIds=[]){
    const day=weekday(date);
    if(day<0||!Array.isArray(plan?.templateIds))return [];
    const ids=new Set(Array.isArray(templateIds)?templateIds:(typeof templateIds==='string'?[templateIds]:[]));
    return [...new Set(plan.templateIds)].filter(id=>{
      if(!ids.has(id))return false;
      const restriction=templateRestriction(plan,id);
      // A linked template with no stored restriction is eligible on every day.
      return restriction===null||restriction.includes(day);
    });
  }
  function matches(plan,date,templateIds=[]){
    if(!plan)return false;const day=weekday(date);if(day<0)return false;
    return (Array.isArray(plan.weekdays)&&plan.weekdays.includes(day))||matchingTemplateIds(plan,date,templateIds).length>0;
  }
  function matchingPlans(rows,date,templateIds=[]){
    const unique=new Set();return (Array.isArray(rows)?rows:[]).filter(p=>p&&typeof p.id==='string'&&matches(p,date,templateIds)&&!unique.has(p.id)&&unique.add(p.id));
  }
  function scope(s,state=s.edit){return state&&state.profile===s.ctx.profile&&!s.ctx.locked?.();}
  function header(c){return '<a class="cp-back" href="#/cardio">'+left+T(c,'Cardio','Cardio')+'</a><div class="cp-heading"><h2 id="cardioPlansHeading" tabindex="-1">'+T(c,'Cardioplan','Cardio plan')+'</h2><button class="primary" type="button" data-cp-action="new">+ '+T(c,'Ny plan','New plan')+'</button></div>';}
  function row(c,p){
    const mapping=new Map(templates(c).map(t=>[t.id,t.name])), days=(p.weekdays||[]).map(d=>dayLabels[d]?c.t(...dayLabels[d]):'').filter(Boolean).join(' · ');
    const linked=(p.templateIds||[]).map(id=>{const name=mapping.get(id)||c.t('Borttagen passmall','Deleted workout template'),days=templateRestriction(p,id);return name+' ('+(days===null?c.t('alla dagar','all days'):days.map(d=>dayLabels[d]?c.t(...dayLabels[d]):'').filter(Boolean).join(', '))+')';}).join(' · ');
    const meta=formatSettings(p,c.t,c.locale);
    return '<article class="cp-list-card"><button type="button" class="cp-row" data-cp-action="edit" data-cp-id="'+esc(p.id)+'"><span class="cp-row-main"><strong>'+esc(activityName(p,c.t))+'</strong><span>'+(days||linked?(days?T(c,'Fristående dagar','Standalone days')+': '+esc(days):'')+(days&&linked?' · ':'')+esc(linked):T(c,'Fristående','Standalone'))+'</span>'+(meta?'<small>'+esc(meta)+'</small>':'')+'</span><b>'+(Number.isInteger(p.durationMinutes)?fmt(p.durationMinutes,c.locale)+' min':'–')+'</b>'+right+'</button>'+(c.openPlanLog?'<button type="button" class="ghost cp-log" data-cp-action="log" data-cp-id="'+esc(p.id)+'">'+T(c,'Logga','Log')+'</button>':'')+'</article>';
  }
  function list(c,s){
    const rows=[...plans(c)].sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(a.id).localeCompare(String(b.id)));
    const count=Math.max(1,Math.ceil(rows.length/PAGE));s.page=Math.min(count-1,Math.max(0,s.page||0));
    return header(c)+'<p class="cp-help">'+T(c,'Planera återkommande cardio för fristående veckodagar och/eller passmallar med egna dagar. En plan är inte ett loggat pass.','Plan recurring cardio for standalone weekdays and/or workout templates with their own days. A plan is not a logged session.')+'</p>'+
      (s.undo?'<div role="status" class="cp-undo">'+T(c,'Planen raderades.','Plan deleted.')+'<button type="button" class="ghost" data-cp-action="undo">'+T(c,'Ångra','Undo')+'</button></div>':'')+
      '<p class="cp-message" role="status">'+esc(s.message||'')+'</p>'+
      (rows.length?'<div class="cp-list">'+rows.slice(s.page*PAGE,(s.page+1)*PAGE).map(p=>row(c,p)).join('')+'</div>':'<p class="cp-empty">'+T(c,'Inga cardioplaner ännu.','No cardio plans yet.')+'</p>')+
      (count>1?'<div class="cp-pager"><button type="button" class="ghost" data-cp-action="prev"'+(s.page===0?' disabled':'')+'>'+T(c,'Föregående','Previous')+'</button><span>'+(s.page+1)+' / '+count+'</span><button type="button" class="ghost" data-cp-action="next"'+(s.page===count-1?' disabled':'')+'>'+T(c,'Nästa','Next')+'</button></div>':'');
  }
  function templateDaysControl(c,id,days=null){
    const specific=Array.isArray(days);
    return '<div class="cp-template-days" data-cp-template-days="'+esc(id)+'"><label class="cp-template-mode">'+T(c,'När passmallen används','When using this template')+'<select data-cp-template-mode><option value="all"'+(!specific?' selected':'')+'>'+T(c,'Alla dagar','All days')+'</option><option value="specific"'+(specific?' selected':'')+'>'+T(c,'Valda veckodagar','Selected weekdays')+'</option></select></label><div class="cp-days cp-template-weekdays"'+(specific?'':' hidden')+' role="group" aria-label="'+T(c,'Veckodagar för passmallen','Weekdays for this template')+'">'+dayLabels.map(([sv,en],i)=>'<label class="cp-day"><input type="checkbox" data-cp-template-day value="'+i+'"'+(specific&&days.includes(i)?' checked':'')+'><span>'+T(c,sv,en)+'</span></label>').join('')+'</div></div>';
  }
  function templateChoice(c,p,id,name,missing,selected){
    return '<div class="cp-template-item"><label class="cp-template'+(missing?' cp-missing':'')+'"><input type="checkbox" name="templateId" value="'+esc(id)+'"'+(selected?' checked':'')+'><span>'+esc(name)+(missing?'<small>'+T(c,'Kopplingen behålls om du inte avmarkerar den.','Link retained unless unchecked.')+'</small>':'')+'</span></label>'+(selected?templateDaysControl(c,id,templateRestriction(p,id)):'')+'</div>';
  }
  function form(c,p){
    const opts=Object.entries(activities).map(([v,[sv,en]])=>'<option value="'+v+'"'+(p.activity===v?' selected':'')+'>'+T(c,sv,en)+'</option>').join('');
    const known=templates(c),knownIds=new Set(known.map(t=>t.id)),selected=new Set(p.templateIds||[]),missing=[...selected].filter(id=>!knownIds.has(id));
    const dayChoices=dayLabels.map(([sv,en],i)=>'<label class="cp-day"><input type="checkbox" name="weekday" value="'+i+'"'+((p.weekdays||[]).includes(i)?' checked':'')+'><span>'+T(c,sv,en)+'</span></label>').join('');
    const templateChoices=known.map(x=>templateChoice(c,p,x.id,x.name,false,selected.has(x.id))).concat(missing.map(id=>templateChoice(c,p,id,c.t('Borttagen passmall','Deleted workout template'),true,true))).join('');
    return '<div class="cp-heading cp-edit-heading"><h2 id="cardioPlansHeading" tabindex="-1">'+T(c,p.id?'Ändra cardioplan':'Ny cardioplan',p.id?'Edit cardio plan':'New cardio plan')+'</h2></div><form class="cp-form" data-cp-form novalidate><label>'+T(c,'Aktivitet','Activity')+'<select name="activity" required><option value="">'+T(c,'Välj aktivitet','Choose activity')+'</option>'+opts+'</select></label><label data-cp-custom'+(p.activity==='other'?'':' hidden')+'>'+T(c,'Eget namn (valfritt)','Custom name (optional)')+'<input name="customName" maxlength="80" autocomplete="off" value="'+esc(p.customName||'')+'"></label><label>'+T(c,'Planerad tid (min, valfritt)','Planned time (min, optional)')+'<input type="number" inputmode="numeric" name="durationMinutes" min="1" max="1440" step="1" placeholder="'+T(c,'Valfritt','Optional')+'" value="'+esc(p.durationMinutes)+'"></label>'+
      '<details class="cp-settings"><summary><span>'+T(c,'Inställningar (valfritt)','Settings (optional)')+'</span>'+down+'</summary><div class="cp-grid">'+Object.entries(optional).map(([key,[sv,en,min,max]])=>'<label data-cp-option="'+key+'"'+((activities[p.activity]?.[2]||[]).includes(key)?'':' hidden')+'>'+T(c,sv,en)+'<input type="number" inputmode="decimal" step="any" name="'+key+'" min="'+min+'" max="'+max+'" value="'+esc(p[key])+'" placeholder="'+T(c,'Valfritt','Optional')+'"></label>').join('')+'</div></details>'+
      '<fieldset><legend>'+T(c,'Fristående veckodagar','Standalone weekdays')+'</legend><p class="cp-help cp-field-help">'+T(c,'Föreslå även utan ett visst träningspass.','Suggest even without a specific workout.')+'</p><div class="cp-days">'+dayChoices+'</div></fieldset>'+
      '<fieldset><legend>'+T(c,'Passmallar','Workout templates')+'</legend><div class="cp-templates">'+(templateChoices||'<p class="cp-help">'+T(c,'Inga passmallar ännu.','No workout templates yet.')+'</p>')+'</div></fieldset>'+
      '<p class="cp-help">'+T(c,'Passmallar kan ha egna veckodagar. Fristående dagar matchar oberoende av passmall. Om båda matchar visas planen bara en gång. Utan val är planen fristående utan schema.','Each template can have its own weekdays. Standalone days match independently of templates. If both match, the plan is shown only once. With neither selected, the plan is standalone without a schedule.')+'</p><p class="cp-error" role="alert"></p><div class="cp-actions"><button type="button" class="ghost" data-cp-action="cancel">'+T(c,'Avbryt','Cancel')+'</button><button type="submit" class="primary">'+T(c,'Spara plan','Save plan')+'</button></div>'+
      (p.id?'<button type="button" class="ghost cp-danger" data-cp-action="delete">'+T(c,'Radera cardioplan','Delete cardio plan')+'</button>':'')+'</form>';
  }
  function repaint(host,s){host.innerHTML='<div class="cp-screen">'+(s.edit?form(s.ctx,s.edit.row):list(s.ctx,s))+'</div>';}
  function setBusy(host,s,v){s.busy=v;host.setAttribute('aria-busy',String(v));host.querySelectorAll('button').forEach(b=>b.disabled=v);}
  function error(host,s,sv,en){const text=s.ctx.t(sv,en),el=host.querySelector('.cp-error');if(el)el.textContent=text;else {s.message=text;repaint(host,s);}}
  function fields(host){const a=host.querySelector('[name=activity]')?.value;if(a===undefined)return;host.querySelector('[data-cp-custom]').hidden=a!=='other';for(const el of host.querySelectorAll('[data-cp-option]'))el.hidden=!(activities[a]?.[2]||[]).includes(el.dataset.cpOption);}
  async function persist(s,next){
    const c=s.ctx,model=c.getData(),before=model.cardioPlans;model.cardioPlans=next;let ok=false;
    try{ok=await c.saveData()===true;}catch(_){}
    if(!ok&&c.getData()===model&&model.cardioPlans===next){if(before===undefined)delete model.cardioPlans;else model.cardioPlans=before;}
    return ok;
  }
  function resetUndo(s){clearTimeout(s.undoTimer);s.undo=null;}
  function done(host,s,sv,en){
    s.edit=null;s.message=s.ctx.t(sv,en);repaint(host,s);s.ctx.refresh?.();
  }
  function readNumber(input,min,max,integer=false){if(!input||input.validity.badInput||input.value==='')return undefined;const value=input.valueAsNumber;return Number.isFinite(value)&&value>=min&&value<=max&&(!integer||Number.isInteger(value))?value:null;}
  function open(s,p){resetUndo(s);s.message='';s.edit={row:p?{...p}:{activity:'',weekdays:[],templateIds:[]},original:p?JSON.stringify(p):null,profile:s.ctx.profile};}
  function render(host,c){
    if(!host||c.locked?.())return;let s=states.get(host);if(!s){
      s={ctx:c,profile:c.profile,page:0,edit:null,busy:false,undo:null,message:''};states.set(host,s);
      host.addEventListener('input',ev=>{if(ev.target.closest('[data-cp-form]')){const error=host.querySelector('.cp-error');if(error)error.textContent='';}});
      host.addEventListener('change',ev=>{
        const el=ev.target;
        if(el.matches('[name=activity]')){fields(host);for(const input of host.querySelectorAll('[data-cp-option][hidden] input'))input.value='';if(host.querySelector('[data-cp-custom]').hidden)host.querySelector('[name=customName]').value='';}
        if(el.matches('[name=templateId]')){
          const item=el.closest('.cp-template-item'),old=item?.querySelector('[data-cp-template-days]');
          if(el.checked&&!old)item?.insertAdjacentHTML('beforeend',templateDaysControl(s.ctx,el.value));
          if(!el.checked&&old)old.remove();
        }
        if(el.matches('[data-cp-template-mode]')){
          const group=el.closest('[data-cp-template-days]')?.querySelector('.cp-template-weekdays');
          if(group)group.hidden=el.value!=='specific';
        }
      });
      host.addEventListener('click',async ev=>{
        const el=ev.target.closest?.('[data-cp-action]');if(!el||s.busy||s.ctx.locked?.())return;const a=el.dataset.cpAction,c=s.ctx,items=plans(c);
        if(a==='new'){if(items.length>=MAX_PLANS){error(host,s,'Gränsen för cardioplaner är nådd.','Cardio plan limit reached.');return;}open(s,null);repaint(host,s);return;}
        if(a==='log'){const row=items.find(p=>p.id===el.dataset.cpId);if(row)c.openPlanLog?.(row);return;}
        if(a==='edit'){const row=items.find(p=>p.id===el.dataset.cpId);if(row){open(s,row);repaint(host,s);}return;}
        if(a==='cancel'){s.edit=null;repaint(host,s);return;}
        if(a==='prev'||a==='next'){s.page+=a==='next'?1:-1;repaint(host,s);return;}
        if(a==='delete'){
          if(!scope(s)||!s.edit.row.id)return;
          const state=s.edit,row=items.find(p=>p.id===state.row.id);
          if(!row||JSON.stringify(row)!==state.original){error(host,s,'Planen ändrades. Stäng och öppna igen.','Plan changed. Close and reopen.');return;}
          if(!(c.confirm||root.confirm)(c.t('Radera cardioplanen? Dina loggade cardiopass behålls.','Delete this cardio plan? Logged cardio sessions are kept.')))return;
          const model=c.getData();setBusy(host,s,true);const ok=await persist(s,items.filter(p=>p.id!==row.id));setBusy(host,s,false);
          if(!ok){error(host,s,'Kunde inte radera. Försök igen.','Could not delete. Try again.');return;}
          if(!scope(s,state)||c.getData()!==model)return;
          s.undo={row,profile:c.profile,model};clearTimeout(s.undoTimer);s.undoTimer=setTimeout(()=>{if(s.undo){s.undo=null;if(!s.edit)repaint(host,s);}},10000);
          done(host,s,'','');return;
        }
        if(a==='undo'){
          const u=s.undo;if(!u||!scope(s,u)||c.getData()!==u.model||items.some(x=>x.id===u.row.id)||items.length>=MAX_PLANS)return;
          setBusy(host,s,true);const ok=await persist(s,[...items,u.row]);setBusy(host,s,false);
          if(!ok){error(host,s,'Kunde inte återställa planen.','Could not restore the plan.');return;}
          resetUndo(s);done(host,s,'Planen återställdes.','Plan restored.');
        }
      });
      host.addEventListener('submit',async ev=>{
        if(!ev.target.matches('[data-cp-form]'))return;ev.preventDefault();if(s.busy||!scope(s))return;const c=s.ctx,state=s.edit,items=plans(c),current=state.row.id?items.find(p=>p.id===state.row.id):null;
        if(state.row.id&&(!current||JSON.stringify(current)!==state.original)){error(host,s,'Planen ändrades. Stäng och öppna igen.','Plan changed. Close and reopen.');return;}
        if(!current&&items.length>=MAX_PLANS){error(host,s,'Gränsen för cardioplaner är nådd.','Cardio plan limit reached.');return;}
        const fd=new FormData(ev.target),activity=String(fd.get('activity')||''),weekdays=[...new Set(fd.getAll('weekday').map(Number))].filter(x=>Number.isInteger(x)&&x>=0&&x<=6).sort((a,b)=>a-b);
        const allowedIds=new Set([...templates(c).map(x=>x.id),...(current?.templateIds||[])]),templateIds=[...new Set(fd.getAll('templateId').map(String))].filter(id=>allowedIds.has(id)&&id.length>0&&id.length<=128);
        if(!activities[activity]||templateIds.length>MAX_TEMPLATES){error(host,s,'Välj en aktivitet. Högst 500 passmallar kan väljas.','Choose an activity. At most 500 workout templates can be selected.');return;}
        const templateDays=[];
        for(const group of ev.target.querySelectorAll('[data-cp-template-days]')){
          const templateId=group.dataset.cpTemplateDays;
          if(!templateIds.includes(templateId)||group.querySelector('[data-cp-template-mode]').value!=='specific')continue;
          const days=[...new Set([...group.querySelectorAll('[data-cp-template-day]:checked')].map(input=>Number(input.value)))].filter(d=>Number.isInteger(d)&&d>=0&&d<=6).sort((a,b)=>a-b);
          if(!days.length){error(host,s,'Välj minst en veckodag för passmallen eller välj Alla dagar.','Choose at least one weekday for the template or select All days.');return;}
          templateDays.push({templateId,weekdays:days});
        }
        const stamp=new Date().toISOString(),row={id:current?.id||c.uid(),activity,weekdays,templateIds,...(templateDays.length?{templateDays}:{}),createdAt:current?.createdAt||stamp,updatedAt:stamp};
        const duration=readNumber(ev.target.elements.durationMinutes,1,1440,true);
        if(duration===null||ev.target.elements.durationMinutes.validity.badInput){error(host,s,'Planerad tid måste vara 1–1440 minuter.','Planned time must be 1–1440 minutes.');return;}
        if(duration!==undefined)row.durationMinutes=duration;
        if(activity==='other'){const name=String(fd.get('customName')||'').trim();if(name.length>80){error(host,s,'Namnet får innehålla högst 80 tecken.','Name must contain at most 80 characters.');return;}if(name)row.customName=name;}
        for(const [key,[sv,en,min,max]] of Object.entries(optional)){
          if(!activities[activity][2].includes(key))continue;
          const input=ev.target.elements[key],value=readNumber(input,min,max);
          if(value===null||input.validity.badInput){error(host,s,sv+': '+min+'–'+max,en+': '+min+'–'+max);return;}
          if(value!==undefined)row[key]=value;
        }
        const model=c.getData();setBusy(host,s,true);const ok=await persist(s,current?items.map(p=>p.id===row.id?row:p):[...items,row]);setBusy(host,s,false);
        if(!ok){error(host,s,'Kunde inte spara planen. Försök igen.','Could not save the plan. Try again.');return;}
        if(scope(s,state)&&c.getData()===model){s.page=0;done(host,s,'Cardioplan sparad.','Cardio plan saved.');}
      });
    }
    if(s.profile!==c.profile){s.profile=c.profile;s.edit=null;s.page=0;s.message='';resetUndo(s);}
    s.ctx=c;if(!s.edit&&!s.busy)repaint(host,s);
  }
  function leave(host){const s=states.get(host);if(!s)return;resetUndo(s);s.edit=null;s.page=0;s.message='';if(!s.busy)host.replaceChildren();}
  root.GymloggCardioPlans=Object.freeze({render,leave,matches,matchingPlans,matchingTemplateIds,activityName,formatSettings});
})(globalThis);
