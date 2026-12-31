/* Gymlogg training phases: date-based labels only, never modify workout logs. */
(function(root){
  'use strict';
  const states=new WeakMap(), HOME_ROUTE='#/training-phases', PAGE=15;
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const chevron='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg>';
  const T=(c,sv,en)=>esc(c.t(sv,en));
  function dateValid(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=Date.parse(v+'T00:00:00Z');return Number.isFinite(d)&&new Date(d).toISOString().slice(0,10)===v;}
  const phaseList=c=>Array.isArray(c.getData().trainingPhases)?c.getData().trainingPhases:[];
  const formatDate=(c,v)=>v?(c.formatDate?.(v)||v):'';
  function classify(phases,today){
    const active=[],planned=[],previous=[];
    for(const p of phases){if(!p||!dateValid(p.startDate)||p.endDate&&!dateValid(p.endDate))continue;
      if(p.startDate>today)planned.push(p);else if(p.endDate&&p.endDate<today)previous.push(p);else active.push(p);
    }
    const newest=(a,b)=>b.startDate.localeCompare(a.startDate)||String(b.createdAt||'').localeCompare(String(a.createdAt||''))||String(a.id).localeCompare(String(b.id));
    return {active:active.sort(newest),planned:planned.sort((a,b)=>a.startDate.localeCompare(b.startDate)||newest(a,b)),previous:previous.sort((a,b)=>(b.endDate||'').localeCompare(a.endDate||'')||newest(a,b))};
  }
  function dates(c,p){return esc(formatDate(c,p.startDate))+' · '+(p.endDate?esc(formatDate(c,p.endDate)):T(c,'Inget slutdatum','No end date'));}
  const dayDiff=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/86400000);
  function timeBar(c,p,today){
    if(!p.endDate)return '';
    const n=dayDiff(p.startDate,p.endDate)+1;if(n<1)return '';
    const elapsed=Math.max(0,Math.min(n,dayDiff(p.startDate,today)+1));
    return '<div class="tp-time"><span>'+T(c,'Tid i fasen','Time in phase')+'</span><span>'+esc(new Intl.NumberFormat(c.locale||'sv-SE').format(elapsed))+' / '+esc(new Intl.NumberFormat(c.locale||'sv-SE').format(n))+' '+T(c,'dagar','days')+'</span><progress max="'+n+'" value="'+elapsed+'" aria-label="'+T(c,'Förfluten tid i fasen','Elapsed time in phase')+'"></progress></div>';
  }
  function renderHome(host,c){
    if(!host)return;const groups=classify(phaseList(c),c.today());
    const p=groups.active[0],planned=groups.planned[0];
    const heading=T(c,'Träningsfas','Training phase');
    const title=p?esc(p.name):planned?esc(planned.name):T(c,'Ingen aktiv fas','No active phase');
    const meta=p?dates(c,p):planned?T(c,'Planerad','Planned')+' · '+esc(formatDate(c,planned.startDate)):T(c,'Skapa eller se dina faser','Create or view your phases');
    host.innerHTML='<a class="tp-home-card" href="'+HOME_ROUTE+'"><span class="tp-home-content"><small>'+heading+'</small><strong>'+title+'</strong><span class="tp-meta">'+meta+'</span>'+(groups.active.length>1?'<span class="tp-overlap">'+T(c,'Flera aktiva faser','Multiple active phases')+' ('+groups.active.length+')</span>':'')+(p?timeBar(c,p,c.today()):'')+'</span><span class="tp-chevron">'+chevron+'</span></a>';
  }
  function phaseCard(c,p,kind){
    const active=kind==='active';
    return '<article class="tp-card '+(active?'tp-active':'')+'"><div class="tp-card-top"><div class="tp-card-title"><small class="tp-status">'+(active?T(c,'Aktiv','Active'):kind==='planned'?T(c,'Planerad','Planned'):T(c,'Avslutad','Completed'))+'</small><h3>'+esc(p.name)+'</h3><span class="tp-meta">'+dates(c,p)+'</span></div><button type="button" class="ghost tp-edit" data-tp-action="edit" data-tp-id="'+esc(p.id)+'">'+T(c,'Ändra','Edit')+'</button></div>'+(p.description?'<p class="tp-description">'+esc(p.description)+'</p>':'')+(active?timeBar(c,p,c.today()):'')+(active&&p.endDate!==c.today()?'<button type="button" class="ghost tp-end" data-tp-action="end" data-tp-id="'+esc(p.id)+'">'+T(c,'Avsluta idag','End today')+'</button>':active?'<p class="tp-meta">'+T(c,'Sista dagen idag','Last day today')+'</p>':'')+'</article>';
  }
  function listSection(c,s,key,heading,rows,empty){
    const max=Math.min(rows.length,(s.pages[key]||1)*PAGE);
    return '<section class="tp-section"><h3 class="tp-heading">'+heading+' <span>'+rows.length+'</span></h3>'+(rows.length?rows.slice(0,max).map(p=>phaseCard(c,p,key)).join(''):'<p class="tp-empty">'+empty+'</p>')+(max<rows.length?'<button type="button" class="ghost tp-more" data-tp-action="more" data-tp-kind="'+key+'">'+T(c,'Visa fler','Show more')+'</button>':'')+'</section>';
  }
  function list(c,s){
    const g=classify(phaseList(c),c.today());
    return '<div class="tp-header"><p>'+T(c,'Samla träningen i perioder du själv namnger. Dina loggade pass påverkas inte.','Organise training into phases you name yourself. Logged workouts are not affected.')+'</p><button type="button" class="primary tp-new" data-tp-action="new">+ '+T(c,'Ny fas','New phase')+'</button></div>'+(g.active.length>1?'<p class="tp-overlap" role="status">'+T(c,'Flera faser är aktiva samtidigt. På Hem visas den som startat senast.','Multiple phases are active at once. Home shows the one that started most recently.')+'</p>':'')+listSection(c,s,'active',T(c,'Aktiv fas','Active phase'),g.active,T(c,'Ingen aktiv fas.','No active phase.'))+listSection(c,s,'planned',T(c,'Planerade faser','Planned phases'),g.planned,T(c,'Inga planerade faser.','No planned phases.'))+listSection(c,s,'previous',T(c,'Tidigare faser','Previous phases'),g.previous,T(c,'Inga tidigare faser.','No previous phases.'));
  }
  function form(c,p){
    return '<form class="tp-form" data-tp-form><h3>'+T(c,p.id?'Ändra träningsfas':'Ny träningsfas',p.id?'Edit training phase':'New training phase')+'</h3><label>'+T(c,'Namn','Name')+'<input name="name" type="text" required maxlength="80" autocomplete="off" value="'+esc(p.name)+'" placeholder="'+T(c,'T.ex. Volymblock','E.g. Volume block')+'"></label><label>'+T(c,'Startdatum','Start date')+'<input name="startDate" type="date" required value="'+esc(p.startDate)+'"></label><label>'+T(c,'Slutdatum (valfritt)','End date (optional)')+'<input name="endDate" type="date" value="'+esc(p.endDate||'')+'"></label><label>'+T(c,'Beskrivning (valfri)','Description (optional)')+'<textarea name="description" rows="3" maxlength="500" placeholder="'+T(c,'Vad vill du fokusera på?','What do you want to focus on?')+'">'+esc(p.description||'')+'</textarea></label><p class="tp-error" role="alert"></p><div class="tp-actions"><button type="button" class="ghost" data-tp-action="cancel">'+T(c,'Avbryt','Cancel')+'</button><button type="submit" class="primary">'+T(c,'Spara fas','Save phase')+'</button></div>'+(p.id?'<button type="button" class="ghost tp-delete" data-tp-action="delete" data-tp-id="'+esc(p.id)+'">'+T(c,'Radera träningsfas','Delete training phase')+'</button>':'')+'</form>';
  }
  function repaint(host,s){
    host.innerHTML='<div class="tp-page">'+(s.edit?form(s.ctx,s.edit):list(s.ctx,s))+'</div>';
  }
  function notify(c,sv,en,action=null){c.toast?.(c.t(sv,en),action);}
  function error(host,c,sv,en){const el=host.querySelector('.tp-error');if(el)el.textContent=c.t(sv,en);else notify(c,sv,en);}
  function busy(host,s,v){s.busy=v;for(const btn of host.querySelectorAll('button'))btn.disabled=v;host.setAttribute('aria-busy',String(v));}
  async function persist(s,newList){
    const c=s.ctx,target=c.getData(),before=target.trainingPhases;
    target.trainingPhases=newList;
    let ok=false;
    try{ok=await c.saveData()!==false;}catch(_){}
    if(!ok&&c.getData()===target&&target.trainingPhases===newList){if(before===undefined)delete target.trainingPhases;else target.trainingPhases=before;}
    return ok;
  }
  function after(host,s){s.edit=null;repaint(host,s);s.ctx.refresh?.();}
  function makeDraft(c,p){return p?{...p}:{name:'',description:'',startDate:c.today(),endDate:''};}
  function renderPage(host,c){
    if(!host)return;let s=states.get(host);if(!s){s={ctx:c,edit:null,busy:false,pages:{}};states.set(host,s);
      host.addEventListener('click',async ev=>{
        const el=ev.target.closest?.('[data-tp-action]');if(!el||s.busy)return;const ctx=s.ctx,a=el.dataset.tpAction,id=el.dataset.tpId,rows=phaseList(ctx),p=rows.find(x=>x.id===id);
        if(a==='new'){s.edit=makeDraft(ctx);repaint(host,s);return;}
        if(a==='edit'&&p){s.edit=makeDraft(ctx,p);repaint(host,s);return;}
        if(a==='cancel'){s.edit=null;repaint(host,s);return;}
        if(a==='more'){const k=el.dataset.tpKind;s.pages[k]=(s.pages[k]||1)+1;repaint(host,s);return;}
        if((a!=='delete'&&a!=='end')||!p)return;
        if(a==='end'&&(p.startDate>ctx.today()||p.endDate&&p.endDate<ctx.today()))return;
        if(a==='delete'&&(!s.edit||s.edit.id!==id))return;
        const prompt=a==='delete'?ctx.t('Radera träningsfasen? Loggade träningspass behålls.','Delete this training phase? Logged workouts will be kept.'):ctx.t('Sätt slutdatum till idag? Fasen räknas som aktiv till och med idag.','Set the end date to today? The phase remains active through today.');
        if(!(ctx.confirm||root.confirm)(prompt))return;
        busy(host,s,true);
        const next=a==='delete'?rows.filter(x=>x.id!==id):rows.map(x=>x.id===id?{...x,endDate:ctx.today(),updatedAt:new Date().toISOString()}:x);
        const undoTarget=ctx.getData();const ok=await persist(s,next);busy(host,s,false);
        if(!ok){error(host,ctx,'Kunde inte spara fasen. Försök igen.','Could not save the phase. Try again.');return;}
        after(host,s);
        if(a==='delete')notify(ctx,'Träningsfasen raderades.','Training phase deleted.',{label:ctx.t('Ångra','Undo'),onClick:async()=>{if(s.busy||s.edit||ctx.getData()!==undoTarget||phaseList(ctx).some(x=>x.id===id))return;busy(host,s,true);const restored=await persist(s,[...phaseList(ctx),p]);busy(host,s,false);if(restored){after(host,s);notify(ctx,'Träningsfasen återställdes.','Training phase restored.');}else error(host,ctx,'Kunde inte återställa fasen.','Could not restore the phase.');}});
        else notify(ctx,'Slutdatum sparat.','End date saved.');
      });
      host.addEventListener('submit',async ev=>{
        if(!ev.target.matches('[data-tp-form]'))return;ev.preventDefault();if(s.busy||!s.edit)return;const ctx=s.ctx,fd=new FormData(ev.target),name=String(fd.get('name')||'').trim(),description=String(fd.get('description')||'').trim(),startDate=String(fd.get('startDate')||''),endDate=String(fd.get('endDate')||'');
        if(!name||name.length>80||description.length>500||!dateValid(startDate)||endDate&&(!dateValid(endDate)||endDate<startDate)){error(host,ctx,'Ange namn och giltiga datum. Slutdatum får inte vara före startdatum.','Enter a name and valid dates. End date must not be before start date.');return;}
        const rows=phaseList(ctx),existing=s.edit.id?rows.find(x=>x.id===s.edit.id):null;
        if(!existing&&rows.length>=500){error(host,ctx,'Gränsen på 500 träningsfaser är nådd.','The 500 training phase limit has been reached.');return;}
        if(s.edit.id&&!existing){error(host,ctx,'Fasen finns inte längre.','This phase no longer exists.');return;}
        const stamp=new Date().toISOString(),record={id:existing?.id||ctx.uid(),name,startDate,createdAt:existing?.createdAt||stamp,updatedAt:stamp,...(endDate?{endDate}:{}),...(description?{description}:{})};
        const next=existing?rows.map(x=>x.id===existing.id?record:x):[...rows,record];
        busy(host,s,true);const ok=await persist(s,next);busy(host,s,false);
        if(!ok){error(host,ctx,'Kunde inte spara fasen. Försök igen.','Could not save the phase. Try again.');return;}
        after(host,s);notify(ctx,'Träningsfas sparad.','Training phase saved.');
      });
    }
    s.ctx=c;if(!s.busy&&!s.edit)repaint(host,s);
  }
  function leave(host){const s=states.get(host);if(s&&!s.busy){s.edit=null;s.pages={};host.replaceChildren();}}
  root.GymloggTrainingPhases=Object.freeze({renderHome,renderPage,leave,classify});
})(globalThis);
