/* Gymlogg phase 2 detail panels. Rendered only when panel is visible. */
(function(root){
  'use strict';
  const states = new WeakMap(), PAGE = 15;
  const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite = n => typeof n==='number' && Number.isFinite(n);
  const engine = ()=>root.GymloggPhase2;
  const num = (c,n,d=1)=>finite(n)?new Intl.NumberFormat(c.locale||'sv-SE',{maximumFractionDigits:d}).format(n):'–';
  const pct = (c,n)=>finite(n)?(n>0?'+':'')+num(c,n)+' %':'–';
  const kg = (c,n)=>finite(n)?num(c,n,2)+' kg':'–';
  const date = (c,d)=>d?(c.formatDate?.(d)||d):'–';
  const short = (c,d)=>d?(c.formatShortDate?.(d)||d):'–';
  const typeLabel=(c,t)=>({external:c.t('Extern vikt','External weight'),bodyweight:c.t('Kroppsvikt / extra vikt','Bodyweight / added weight'),assisted:c.t('Assistans','Assistance'),unknown:c.t('Ej angiven belastningstyp','Unspecified load type')})[t]||'';
  const raw=(c,p)=>!p||!finite(p.weight)||!finite(p.reps)?'–':kg(c,p.weight)+(p.loadType==='assisted'?' '+c.t('assistans','assistance'):p.loadType==='bodyweight'?' '+c.t('extra','added'):'')+' × '+num(c,p.reps,0)+' reps';
  const label=(c,sv,en)=>esc(c.t(sv,en));
  function select(c,id,title,items,selected){
    return '<label class="p2d-field"><span>'+esc(title)+'</span><select data-p2-field="'+id+'">'+items.map(([v,l])=>'<option value="'+esc(v)+'"'+(String(v)===String(selected)?' selected':'')+'>'+esc(l)+'</option>').join('')+'</select></label>';
  }
  function templates(c){
    const map=new Map();
    for(const w of c.data.workouts||[])if(w.templateId)map.set(w.templateId,w.templateName||w.templateId);
    for(const t of c.data.templates||[])map.set(t.id,t.name);
    return [['all',c.t('Alla mallar','All templates')],['none',c.t('Utan mall','No template')],...[...map].sort((a,b)=>a[1].localeCompare(b[1],c.locale))];
  }
  function exercises(c){return [...(c.data.exercises||[])].sort((a,b)=>a.name.localeCompare(b.name,c.locale)).map(e=>[e.id,e.name]);}
  function empty(c,sv='Inga data för urvalet.',en='No data for this selection.'){return '<p class="p2d-empty">'+label(c,sv,en)+'</p>';}
  function pager(c,s,n){
    const pages=Math.max(1,Math.ceil(n/PAGE)); s.page=Math.min(pages-1,Math.max(0,s.page||0));
    if(pages===1)return '';
    return '<div class="p2d-pager"><button type="button" data-p2-action="prev"'+(s.page===0?' disabled':'')+'>'+label(c,'Föregående','Previous')+'</button><span>'+num(c,s.page+1,0)+' / '+num(c,pages,0)+'</span><button type="button" data-p2-action="next"'+(s.page>=pages-1?' disabled':'')+'>'+label(c,'Nästa','Next')+'</button></div>';
  }
  function rangeArgs(c){return {data:c.data,from:c.range?.from,to:c.range?.to,now:c.now};}
  function controls(c,s,items){return '<div class="p2d-controls">'+items.join('')+'</div>';}
  function metric(c,caption,value,desc=''){return '<div class="p2d-metric"><span>'+esc(caption)+'</span><strong>'+esc(value)+'</strong>'+(desc?'<small>'+esc(desc)+'</small>':'')+'</div>';}
  function chart(c,points,mini=false){
    const arr=(points||[]).filter(p=>finite(p.value)&&p.date);
    if(!arr.length)return '';
    // Sample bounded chronological positions. Keep real latest and first points, preserve data separately.
    const max=mini?18:48, inds=[...new Set(Array.from({length:Math.min(arr.length,max)},(_,i)=>Math.round(i*(arr.length-1)/Math.max(1,Math.min(arr.length,max)-1))))];
    const visible=inds.map(i=>arr[i]), W=mini?92:290,H=mini?30:92,pad=mini?3:12;
    let lo=Infinity,hi=-Infinity;for(const p of arr){lo=Math.min(lo,p.value);hi=Math.max(hi,p.value);}
    const times=arr.map(p=>Date.parse(p.date)), ta=times[0],tb=times.at(-1), x=(p,i)=>pad+(W-pad*2)*(tb>ta?(Date.parse(p.date)-ta)/(tb-ta):i/Math.max(1,visible.length-1)), y=p=>H-pad-(H-pad*2)*(hi>lo?(p.value-lo)/(hi-lo):.5);
    const line=visible.map((p,i)=>x(p,i).toFixed(2)+','+y(p).toFixed(2)).join(' ');
    return '<svg class="p2d-chart '+(mini?'p2d-mini':'')+'" viewBox="0 0 '+W+' '+H+'" '+(mini?'aria-hidden="true"':'role="img" aria-label="'+label(c,'Registrerade värden över tid','Recorded values over time')+'"')+'><polyline fill="none" stroke="currentColor" stroke-width="'+(mini?1.7:2)+'" vector-effect="non-scaling-stroke" points="'+line+'"/>'+visible.map((p,i)=>'<circle cx="'+x(p,i).toFixed(2)+'" cy="'+y(p).toFixed(2)+'" r="'+(mini?1.7:3)+'" fill="currentColor" '+(!mini?'data-p2-point="'+inds[i]+'"':'')+'/>').join('')+'</svg>';
  }
  function progressionRow(c,r){
    return '<button data-p2-ex="'+esc(r.exerciseId)+'" type="button" class="p2d-exercise"><span class="p2d-line"><strong>'+esc(r.name)+'</strong><span class="p2d-change '+(r.changePct>0?'positive':r.changePct<0?'negative':'')+'">'+pct(c,r.changePct)+'</span></span><span class="p2d-line"><span>'+esc(r.latest?raw(c,r.latest):c.t('Inga loggningar','No logs'))+'</span>'+chart(c,r.trend,true)+'</span><small>'+esc(r.latest?date(c,r.latest.date)+' · '+(r.metricLabel||''):c.t('Ingen data under perioden','No data in this period'))+'</small><span class="p2d-row-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg></span></button>';
  }
  function progressionGroup(c,s,key,rows){
    const title=key?(c.muscleLabel?.(key)||key):c.t('Utan muskelgrupp','No muscle group');
    const expanded=s.openGroups.has(key);
    const pages=Math.max(1,Math.ceil(rows.length/PAGE));
    const page=Math.min(pages-1,Math.max(0,s.groupPages.get(key)||0));
    s.groupPages.set(key,page);
    const nav=pages>1?'<div class="p2d-pager"><button type="button" data-p2-group-page="'+esc(key)+'" data-p2-direction="prev"'+(page===0?' disabled':'')+'>'+label(c,'Föregående','Previous')+'</button><span>'+num(c,page+1,0)+' / '+num(c,pages,0)+'</span><button type="button" data-p2-group-page="'+esc(key)+'" data-p2-direction="next"'+(page>=pages-1?' disabled':'')+'>'+label(c,'Nästa','Next')+'</button></div>':'';
    return '<section class="p2d-group"><button type="button" class="p2d-group-toggle" data-p2-group="'+esc(key)+'" aria-expanded="'+expanded+'"><strong>'+esc(title)+'</strong><span class="p2d-group-count">'+num(c,rows.length,0)+' '+label(c,rows.length===1?'övning':'övningar',rows.length===1?'exercise':'exercises')+'</span><span class="p2d-group-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg></span></button>'+(expanded?'<div class="p2d-group-content"><div class="p2d-list">'+rows.slice(page*PAGE,(page+1)*PAGE).map(r=>progressionRow(c,r)).join('')+'</div>'+nav+'</div>':'')+'</section>';
  }
  function progress(c,s){
    const collator=new Intl.Collator(c.locale||'sv-SE',{sensitivity:'base'});
    const caption=g=>c.muscleLabel?.(g)||g;
    const groupOrder=['Bröst','Rygg','Ben','Axlar','Biceps','Triceps','Mage','Övrigt'];
    const order=g=>groupOrder.includes(g)?groupOrder.indexOf(g):groupOrder.length;
    const compareGroup=(a,b)=>order(a)-order(b)||collator.compare(caption(a),caption(b));
    const groups=[['all',c.t('Alla muskelgrupper','All muscle groups')],...[...new Set((c.data.exercises||[]).map(e=>e.muscle).filter(Boolean))].map(g=>[g,caption(g)]).sort((a,b)=>compareGroup(a[0],b[0]))];
    if(!groups.some(([g])=>g===s.group))s.group='all';
    const signature=JSON.stringify([s.template,s.group,s.query,s.sort,c.range?.from,c.range?.to,c.locale]);
    // Reuse the read-only engine result for opening/closing and paging groups.
    // The public render entry point invalidates it on every app/range update.
    if(!s.progressCache||s.progressCache.signature!==signature){
      const rows=engine().progressionRows({...rangeArgs(c),templateId:s.template,group:s.group,query:s.query,sort:s.sort});
      const byGroup=new Map();
      for(const row of rows){const key=row.muscle||'';if(!byGroup.has(key))byGroup.set(key,[]);byGroup.get(key).push(row);}
      s.progressCache={signature,rows,byGroup};
    }
    const {rows,byGroup}=s.progressCache;
    if(!s.openGroups)s.openGroups=new Set();
    if(!s.groupPages)s.groupPages=new Map();
    const autoSignature=JSON.stringify([s.group,s.query.trim()]);
    if(s.autoSignature!==autoSignature){
      s.autoSignature=autoSignature;
      s.openGroups.clear();
      if(s.group!=='all'||s.query.trim())for(const key of byGroup.keys())s.openGroups.add(key);
      s.groupPages.clear();
    }
    const groupKeys=[...byGroup.keys()].sort(compareGroup);
    return '<p class="p2d-help">'+label(c,'Jämför registrerade prestationer per övning. Procenten visar förändring i prestationsindex, inte uppmätt styrka. För kroppsvikt/assistans jämförs reps vid samma belastning.','Compare recorded performance per exercise. Percentages show change in the performance index, not measured strength. For bodyweight/assistance, reps are compared at the same load.')+'</p>'+
      '<label class="p2d-field"><span>'+label(c,'Sök övning','Search exercise')+'</span><input type="search" data-p2-field="query" value="'+esc(s.query)+'" placeholder="'+label(c,'Sök…','Search…')+'"></label>'+
      controls(c,s,[select(c,'group',c.t('Muskelgrupp','Muscle group'),groups,s.group),select(c,'template',c.t('Passmall','Workout template'),templates(c),s.template),select(c,'sort',c.t('Sortera','Sort'),[['progress',c.t('Progression','Progress')],['name',c.t('Namn','Name')],['latest',c.t('Senaste datum','Latest date')]],s.sort)])+
      '<div class="p2d-count">'+num(c,rows.length,0)+' '+label(c,'övningar','exercises')+' · '+num(c,byGroup.size,0)+' '+label(c,byGroup.size===1?'muskelgrupp':'muskelgrupper',byGroup.size===1?'muscle group':'muscle groups')+'</div>'+
      (rows.length?'<div class="p2d-groups">'+groupKeys.map(key=>progressionGroup(c,s,key,byGroup.get(key))).join('')+'</div>':empty(c));
  }
  function ensureExercise(c,s){const e=exercises(c);if(!e.some(([id])=>id===s.exerciseId))s.exerciseId=e[0]?.[0]||'';return e;}
  function weightOptions(c,s){
    const vals=new Set();for(const w of c.data.workouts||[])if(w.exerciseId===s.exerciseId&&(s.template==='all'||(s.template==='none'?!w.templateId:w.templateId===s.template)))if(finite(w.sets?.[0]?.weight))vals.add(w.sets[0].weight);
    if(s.weight!==''&&!vals.has(Number(s.weight)))s.weight='';
    return [['',c.t('Alla vikter','All weights')],...[...vals].sort((a,b)=>a-b).map(w=>[w,kg(c,w)])];
  }
  function setDetail(c,s){
    const e=ensureExercise(c,s),weights=weightOptions(c,s);if(!e.length)return empty(c,'Lägg till en övning för att analysera set.','Add an exercise to analyse sets.');
    const result=engine().setAnalysis({...rangeArgs(c),exerciseId:s.exerciseId,templateId:s.template,weight:s.weight===''?null:Number(s.weight),setIndex:Number(s.setIndex)});
    const sets=result.sets||[], hist=result.history||{},w=result.workout;
    s.chartPoints=hist.points||[];s.point=Math.max(0,Math.min(s.chartPoints.length-1,s.point??s.chartPoints.length-1));
    const maxSet=(c.data.workouts||[]).reduce((n,w)=>w.exerciseId===s.exerciseId?Math.min(100,Math.max(n,(w.sets||[]).length)):n,2);
    return controls(c,s,[select(c,'exerciseId',c.t('Övning','Exercise'),e,s.exerciseId),select(c,'template',c.t('Passmall','Workout template'),templates(c),s.template),select(c,'weight',c.t('Exakt vikt','Exact weight'),weights,s.weight)])+
      '<p class="p2d-help">'+label(c,'Repsförändringen jämför med set 1 vid exakt samma registrerade vikt. RIR och vilotid visas bara om de registrerats.','Rep change is compared with set 1 at the exact same recorded weight. RIR and rest are shown only when recorded.')+'</p>'+
      '<h4>'+label(c,'Senaste loggning','Latest log')+'</h4>'+(w?'<p class="p2d-help">'+esc(date(c,w.date)+' · '+(w.templateName||c.t('Utan mall','No template'))+' · '+typeLabel(c,w.loadType))+'</p><div class="p2d-set-list">'+sets.map(r=>'<div class="p2d-set-row"><div class="p2d-line"><strong>'+label(c,'Set','Set')+' '+num(c,r.setIndex,0)+'</strong><strong>'+esc(kg(c,r.weight))+' × '+num(c,r.reps,0)+'</strong><span class="p2d-change">'+pct(c,r.changePct)+'</span></div><small>RIR '+num(c,r.rir)+' · '+label(c,'Vila före set','Rest before set')+' '+(finite(r.restSeconds)?num(c,r.restSeconds,0)+' s':'–')+'</small></div>').join('')+'</div>':empty(c))+
      '<h4>'+label(c,'Historisk jämförelse','Historical comparison')+'</h4>'+select(c,'setIndex',c.t('Jämför med set 1','Compare with set 1'),Array.from({length:maxSet-1},(_,i)=>[i+2,'Set '+(i+2)]),s.setIndex)+
      '<div class="p2d-metrics">'+metric(c,c.t('Genomsnittlig repsförändring','Average rep change'),pct(c,hist.avgChangePct))+metric(c,c.t('Jämförbara loggningar','Comparable logs'),num(c,hist.comparisonCount,0)+' / '+num(c,hist.totalWorkouts,0))+'</div>'+(finite(hist.weight)?'<p class="p2d-help">'+label(c,'Historiken jämför vid','History compares at')+' '+esc(kg(c,hist.weight))+'</p>':'')+
      (s.chartPoints.length?'<div class="p2d-chart-wrap">'+chart(c,s.chartPoints)+'<div class="p2d-chart-labels"><span>'+esc(short(c,s.chartPoints[0]?.date))+'</span><span>'+esc(short(c,s.chartPoints.at(-1)?.date))+'</span></div><label class="p2d-field"><span>'+label(c,'Välj datapunkt','Select data point')+'</span><input type="range" min="0" max="'+(s.chartPoints.length-1)+'" step="1" value="'+s.point+'" data-p2-field="point"></label><p class="p2d-point" aria-live="polite">'+pointText(c,s.chartPoints[s.point])+'</p></div>':empty(c,'Inga jämförbara set än.','No comparable sets yet.'));
  }
  function pointText(c,p){return p?esc(date(c,p.date)+' · '+kg(c,p.weight)+' · '+num(c,p.firstReps,0)+' → '+num(c,p.reps,0)+' reps · '+pct(c,p.value)):'–';}
  function prDetail(c,s){
    const r=engine().records(rangeArgs(c));const all=r.events||[],items=all.filter(x=>s.prType==='all'||(s.prType==='estimated'?x.estimated:!x.estimated));const p=pager(c,s,items.length);
    return '<p class="p2d-help">'+label(c,'Personliga rekord är förbättringar mot tidigare loggningar. Uppskattat 1RM är en beräkning, inte ett utfört maxlyft.','Personal records are improvements over earlier logs. Estimated 1RM is calculated, not an actual max lift.')+'</p><div class="p2d-metrics">'+metric(c,c.t('Faktiska rekord','Actual records'),num(c,r.actualCount,0))+metric(c,c.t('Uppskattade rekord','Estimated records'),num(c,r.estimatedCount,0))+'</div>'+
      select(c,'prType',c.t('Visa rekord','Show records'),[['all',c.t('Alla','All')],['actual',c.t('Faktiska','Actual')],['estimated',c.t('Uppskattade','Estimated')]],s.prType)+
      (items.length?'<div class="p2d-list">'+items.slice(s.page*PAGE,(s.page+1)*PAGE).map(x=>'<button type="button" class="p2d-exercise" data-p2-ex="'+esc(x.exerciseId)+'"><span class="p2d-line"><strong>'+esc(x.exerciseName)+'</strong><small>'+esc(short(c,x.date))+'</small></span><span class="p2d-line"><span>'+esc(x.label||x.category)+'</span><strong>'+esc(prValue(c,x))+'</strong></span><small>'+esc(x.estimated?c.t('Uppskattat','Estimated'):c.t('Faktiskt loggat','Actually logged'))+'</small><span class="p2d-row-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg></span></button>').join('')+'</div>':empty(c,'Inga nya rekord under perioden.','No new records in this period.'))+p;
  }
  function prValue(c,r){
    if(r.estimated||r.groupKey==='weight'||r.groupKey==='repCount'||r.key==='weight'||r.category==='weight'||String(r.category).startsWith('rep:'))return kg(c,r.value);
    if(r.groupKey==='volume'||r.key==='volume'||r.category==='volume')return num(c,r.value)+' '+c.t('kg × reps','kg × reps');
    if(r.groupKey==='repsAtWeight'||r.key==='repsAtWeight'||r.category==='repsAtWeight'||String(r.key).startsWith('reps:'))return num(c,r.value,0)+' reps';
    return finite(r.weight)&&finite(r.reps)?raw(c,r):num(c,r.value);
  }
  function shiftDay(d,n){const stamp=Date.parse(d+'T00:00:00Z');return Number.isFinite(stamp)?new Date(stamp+n*86400000).toISOString().slice(0,10):'';}
  function compare(c,s){
    const e=ensureExercise(c,s),from=c.range?.from||shiftDay(c.now,-29),to=c.range?.to||c.now;
    if(!s.aFrom){s.bFrom=from;s.bTo=to;const days=Math.max(1,Math.round((Date.parse(to)-Date.parse(from))/86400000)+1);s.aTo=shiftDay(from,-1);s.aFrom=shiftDay(from,-days);}
    const fields=(p,title)=>'<fieldset><legend>'+esc(title)+'</legend><div class="p2d-controls">'+['From','To'].map(key=>'<label class="p2d-field"><span>'+label(c,key==='From'?'Från':'Till',key)+'</span><input type="date" data-p2-field="'+p+key+'" value="'+esc(s[p+key])+'"></label>').join('')+'</div></fieldset>';
    const dates=fields('a',c.t('Period A','Period A'))+fields('b',c.t('Period B','Period B'));
    if(!s.aFrom||!s.aTo||!s.bFrom||!s.bTo||s.aFrom>s.aTo||s.bFrom>s.bTo)return dates+empty(c,'Välj giltiga datumintervall.','Choose valid date ranges.');
    const maxSet=(c.data.workouts||[]).reduce((n,w)=>w.exerciseId===s.exerciseId?Math.min(100,Math.max(n,(w.sets||[]).length)):n,1);
    const r=engine().periodCompare({data:c.data,a:{from:s.aFrom,to:s.aTo},b:{from:s.bFrom,to:s.bTo},exerciseId:s.exerciseId,templateId:s.template,set:s.compareSet==='best'?'best':Number(s.compareSet)}),a=r.a||{},b=r.b||{},comp=r.comparison||{};
    const row=(caption,av,bv)=>'<tr><th scope="row">'+esc(caption)+'</th><td>'+esc(av)+'</td><td>'+esc(bv)+'</td></tr>';
    const known=(val,count,total)=>num(c,val)+' ('+num(c,count,0)+' / '+num(c,total,0)+')';
    return dates+'<p class="p2d-help">'+label(c,'Veckosnitt gör perioder med olika längd jämförbara. RIR och kroppsvikt bygger enbart på registrerade värden. Passmallen nedan filtrerar också pass och set i tabellen.','Weekly averages make periods of different lengths comparable. RIR and bodyweight use recorded values only. The template below also filters workouts and sets in the table.')+'</p>'+
      '<table class="p2d-table"><thead><tr><th>'+label(c,'Mått','Metric')+'</th><th>A</th><th>B</th></tr></thead><tbody>'+
      row(c.t('Dagar','Days'),num(c,a.days,0),num(c,b.days,0))+row(c.t('Pass','Workouts'),num(c,a.workouts,0),num(c,b.workouts,0))+row(c.t('Set','Sets'),num(c,a.sets,0),num(c,b.sets,0))+row(c.t('Pass / vecka','Workouts / week'),num(c,a.workoutsPerWeek),num(c,b.workoutsPerWeek))+row(c.t('Set / vecka','Sets / week'),num(c,a.setsPerWeek),num(c,b.setsPerWeek))+row(c.t('Snitt-RIR (kända set)','Avg RIR (known sets)'),known(a.avgRir,a.rirCount,a.sets),known(b.avgRir,b.rirCount,b.sets))+row(c.t('Snittvikt (dagar)','Avg bodyweight (days)'),kg(c,a.avgBodyweight)+' ('+num(c,a.bodyweightCount,0)+')',kg(c,b.avgBodyweight)+' ('+num(c,b.bodyweightCount,0)+')')+'</tbody></table>'+
      '<h4>'+label(c,'Jämför en övning','Compare an exercise')+'</h4>'+controls(c,s,[select(c,'exerciseId',c.t('Övning','Exercise'),e,s.exerciseId),select(c,'template',c.t('Passmall','Workout template'),templates(c),s.template),select(c,'compareSet',c.t('Seturval','Set selection'),[['best',c.t('Bästa set','Best set')],...Array.from({length:maxSet},(_,i)=>[i+1,'Set '+(i+1)])],s.compareSet)])+
      '<div class="p2d-metrics">'+metric(c,c.t('Period A','Period A'),raw(c,a.representative),a.representative?date(c,a.representative.date):'')+metric(c,c.t('Period B','Period B'),raw(c,b.representative),b.representative?date(c,b.representative.date):'')+metric(c,comp.metricLabel||c.t('Förändring A → B','Change A → B'),comp.comparable?pct(c,comp.changePct):'–')+'</div>'+
      '<p class="p2d-help">'+label(c,'Förändringen avser A → B. Saknas jämförbar belastning eller loggning visas inget procenttal.','Change is A → B. If comparable load or logs are missing, no percentage is shown.')+'</p>';
  }
  const builders={progress,sets:setDetail,pr:prDetail,compare};
  function render(key,host,ctx){
    if(!host||!builders[key])return;
    let s=states.get(host);if(!s||s.key!==key){s={key,page:0,template:'all',group:'all',query:'',sort:'progress',exerciseId:'',weight:'',setIndex:'2',prType:'all',compareSet:'best',point:null};states.set(host,s);}
    s.ctx=ctx;
    if(key==='progress')s.progressCache=null;
    const rerender=()=>{
      if(!engine()){host.innerHTML=empty(s.ctx,'Analysen kunde inte laddas.','Analysis could not be loaded.');return;}
      const active=host.contains(document.activeElement)?document.activeElement:null,field=active?.dataset?.p2Field,ss=active?.selectionStart,se=active?.selectionEnd;
      host.innerHTML='<div class="p2d">'+builders[s.key](s.ctx,s)+'</div>';
      if(field){const fresh=[...host.querySelectorAll('[data-p2-field]')].find(x=>x.dataset.p2Field===field);if(fresh&&active?.type==='search'){fresh.focus({preventScroll:true});try{fresh.setSelectionRange(ss,se);}catch(_){}}}
    };
    if(!s.bound){s.bound=true;
      host.addEventListener('change',ev=>{const state=states.get(host),el=ev.target,f=el.dataset?.p2Field;if(!f||f==='query'||f==='point')return;state[f]=el.value;state.page=0;if(state.key==='progress')state.groupPages?.clear();if(f==='exerciseId'){state.weight='';state.setIndex='2';state.compareSet='best';}state.point=null;state.rerender();});
      host.addEventListener('input',ev=>{const state=states.get(host),el=ev.target,f=el.dataset?.p2Field;if(f==='query'){state.query=el.value;state.page=0;clearTimeout(state.timer);state.timer=setTimeout(()=>{if(host.isConnected&&host.getClientRects().length)state.rerender();},150);}if(f==='point'){state.point=Number(el.value);const p=host.querySelector('.p2d-point');if(p)p.innerHTML=pointText(state.ctx,state.chartPoints[state.point]);}});
      host.addEventListener('click',ev=>{const state=states.get(host),group=ev.target.closest?.('[data-p2-group]'),groupPage=ev.target.closest?.('[data-p2-group-page]');
        if(group&&state.key==='progress'){
          const key=group.dataset.p2Group;
          if(state.openGroups.has(key))state.openGroups.delete(key);else state.openGroups.add(key);
          state.rerender();
          [...host.querySelectorAll('[data-p2-group]')].find(el=>el.dataset.p2Group===key)?.focus({preventScroll:true});
          return;
        }
        if(groupPage&&state.key==='progress'){
          const key=groupPage.dataset.p2GroupPage;
          state.groupPages.set(key,(state.groupPages.get(key)||0)+(groupPage.dataset.p2Direction==='next'?1:-1));
          const direction=groupPage.dataset.p2Direction;
          state.rerender();
          [...host.querySelectorAll('[data-p2-group-page]')].find(el=>el.dataset.p2GroupPage===key&&el.dataset.p2Direction===direction&&!el.disabled)?.focus({preventScroll:true});
          return;
        }
        const ex=ev.target.closest?.('[data-p2-ex]'),act=ev.target.closest?.('[data-p2-action]'),point=ev.target.closest?.('[data-p2-point]');if(ex){state.ctx.openExercise?.(ex.dataset.p2Ex);return;}if(act){state.page+=act.dataset.p2Action==='next'?1:-1;state.rerender();}if(point){state.point=Number(point.dataset.p2Point);const p=host.querySelector('.p2d-point'),slider=host.querySelector('[data-p2-field="point"]');if(p)p.innerHTML=pointText(state.ctx,state.chartPoints[state.point]);if(slider)slider.value=state.point;}});
    }
    s.rerender=rerender;rerender();
  }
  root.GymloggPhase2Details={render};
})(globalThis);
