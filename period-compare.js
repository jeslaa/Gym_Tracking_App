/* Gymlogg period comparison: read-only presentation of recorded training phases. */
(function(root){
  'use strict';
  const states=new WeakMap(), DAY=86400000, PAGE=15;
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  const t=(c,sv,en)=>c.t(sv,en);
  const num=(c,n,d=1)=>finite(n)?new Intl.NumberFormat(c.locale||'sv-SE',{maximumFractionDigits:d}).format(n):'–';
  const value=(c,n,suffix='',digits=1)=>finite(n)?num(c,n,digits)+suffix:'–';
  const signed=(c,n,suffix='')=>finite(n)?(n>0?'+':'')+num(c,n)+suffix:'–';
  const date=(c,d)=>d?(c.formatDate?.(d)||d):'–';
  const short=(c,d)=>d?(c.formatShortDate?.(d)||d):'–';
  const shift=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);
  const days=(a,b)=>Math.max(1,Math.round((Date.parse(b)-Date.parse(a))/DAY)+1);
  function svg(path){return '<svg class="phase2-chevron-svg pc-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="'+path+'"/></svg>';}
  const down=()=>svg('M6 9 12 15 18 9');
  const previous=()=>svg('M15 6 9 12 15 18'),next=()=>svg('M9 6 15 12 9 18');
  const title=(c,sv,en)=>esc(t(c,sv,en));
  function select(c,id,label,options,selected){
    return '<label class="pc-field"><span>'+esc(label)+'</span><select data-pc-field="'+id+'">'+options.map(([key,name])=>'<option value="'+esc(key)+'"'+(String(key)===String(selected)?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label>';
  }
  function metricRow(c,name,av,bv){return '<tr><th scope="row">'+esc(name)+'</th><td>'+esc(av)+'</td><td>'+esc(bv)+'</td></tr>';}
  function phaseName(c,r,key){
    const side=r?.[key],other=r?.[key==='a'?'b':'a'];
    const name=side?.name||t(c,'Period','Phase')+' '+(key==='a'?'1':'2');
    // Keep distinct labels even when a user has given two phases the same name.
    return side?.name&&other?.name===side.name?name+' ('+(key==='a'?'1':'2')+')':name;
  }
  function table(c,rows,r){return '<table class="pc-table"><thead><tr><th scope="col">'+title(c,'Mått','Metric')+'</th><th scope="col"><span class="pc-a">'+esc(phaseName(c,r,'a'))+'</span></th><th scope="col"><span class="pc-b">'+esc(phaseName(c,r,'b'))+'</span></th></tr></thead><tbody>'+rows.join('')+'</tbody></table>';}
  function empty(c,sv,en){return '<p class="pc-muted">'+title(c,sv,en)+'</p>';}
  function detail(c,s,key,label,summary,body,defaultOpen=false){
    const open=s.open.has(key)||(defaultOpen&&!s.closed.has(key));
    return '<details class="pc-panel" data-pc-panel="'+key+'"'+(open?' open':'')+'><summary><span><strong>'+esc(label)+'</strong>'+(summary?'<small>'+esc(summary)+'</small>':'')+'</span><span class="pc-panel-chevron">'+down()+'</span></summary><div class="pc-panel-body">'+(open?body():'')+'</div></details>';
  }
  function phaseList(c){return [...(c.data.trainingPhases||[])].filter(x=>x&&x.id&&x.startDate).sort((a,b)=>b.startDate.localeCompare(a.startDate)||a.name.localeCompare(b.name,c.locale));}
  function defaults(c,s){
    if(s.aFrom)return;
    const to=c.range?.to||c.now,from=c.range?.from||shift(to,-29),length=days(from,to);
    s.bFrom=from;s.bTo=to;s.aTo=shift(from,-1);s.aFrom=shift(from,-length);
    const phases=phaseList(c).filter(x=>x.startDate<=c.now);
    // Compare the two most recent elapsed saved phases by stable IDs when available.
    if(phases.length>=2){s.aId=phases[1].id;s.bId=phases[0].id;}
    else if(phases.length===1){s.bId=phases[0].id;}
  }
  function resolvePeriod(c,s,p){
    const saved=phaseList(c).find(x=>x.id===s[p+'Id']);
    if(saved)return saved;
    s[p+'Id']='';
    const from=s[p+'From'],to=s[p+'To'];
    if(!from||!to||from>to)return null;
    return {id:'custom-'+p,name:t(c,'Anpassad period','Custom period')+' '+(p==='a'?'1':'2'),startDate:from,endDate:to,from,to};
  }
  function periodFields(c,s,p,phase,effectivePeriod){
    const saved=phaseList(c),caption=t(c,'Period','Phase')+' '+(p==='a'?'1':'2');
    const chosen=s[p+'Id']||'';
    const from=effectivePeriod?.from||phase?.startDate||phase?.from,to=effectivePeriod?.to||phase?.endDate||phase?.to||c.now;
    const effective=effectivePeriod?.future?t(c,'Ingen genomförd period ännu','No elapsed phase yet'):from&&to?date(c,from)+' – '+date(c,to):'–';
    const phaseStatus=phase?.startDate>c.now?t(c,'Kommande','Upcoming'):effectivePeriod?.plannedEndDate>c.now||phase&&!phase.endDate&&!phase.to?t(c,'Pågående','Ongoing'):'';
    return '<fieldset class="pc-period"><legend class="pc-'+p+'">'+esc(caption)+'</legend>'+
      select(c,p+'Id',t(c,'Träningsperiod','Training phase'),[['',t(c,'Anpassade datum','Custom dates')],...saved.map(x=>[x.id,x.name])],chosen)+
      (!chosen?'<div class="pc-fields">'+['From','To'].map(key=>'<label class="pc-field"><span>'+title(c,key==='From'?'Från':'Till',key)+'</span><input type="date" data-pc-field="'+p+key+'" value="'+esc(s[p+key])+'"></label>').join('')+'</div>':'')+
      '<p class="pc-effective">'+esc(effective)+(phaseStatus?' · '+esc(phaseStatus):'')+'</p>'+
      (chosen&&phase?.description?'<p class="pc-phase-description">'+esc(phase.description)+'</p>':'')+'</fieldset>';
  }
  const loadLabel=(c,load)=>({external:t(c,'Extern vikt','External weight'),bodyweight:t(c,'Kroppsvikt / extra vikt','Bodyweight / added weight'),assisted:t(c,'Assistans','Assistance'),unknown:t(c,'Ej angiven belastningstyp','Unspecified load type')})[load]||'–';
  function raw(c,p){
    if(!p||!finite(p.weight)||!finite(p.reps))return '–';
    if(p.loadType==='bodyweight'&&p.weight===0)return num(c,p.reps,0)+' reps · '+t(c,'KV','BW');
    return value(c,p.weight,' kg',2)+(p.loadType==='assisted'?' '+t(c,'assistans','assistance'):p.loadType==='bodyweight'?' '+t(c,'extra','added'):'')+' × '+num(c,p.reps,0);
  }
  const realDelta=(c,n,metric)=>!finite(n)?'–':(n>0?'+':n<0?'−':'')+num(c,Math.abs(n),2)+(metric==='weight'?' kg':' '+t(c,Math.abs(n)===1?'rep':'reps',Math.abs(n)===1?'rep':'reps'));
  function performanceCard(c,r,p,key){
    const name=phaseName(c,r,key),first=p?.first,last=p?.last,n=p?.count||0;
    const valid=n>=2&&r.performance.loadType!=='unknown'&&first?.executionSegment===last?.executionSegment;
    const delta=valid?realDelta(c,last.value-first.value,r.performance.metric):'–';
    const actual=(caption,x)=>'<div class="pc-actual"><small>'+esc(caption)+'</small><strong>'+esc(raw(c,x))+'</strong>'+(x?'<small>'+esc(date(c,x.date)+(finite(x.rir)?' · RIR '+num(c,x.rir):''))+'</small>':'')+'</div>';
    return '<div class="pc-perf-card"><strong class="pc-phase-name pc-'+key+'">'+esc(name)+'</strong><span class="pc-delta">'+esc(delta)+'</span><small>'+(n>=2&&!valid?title(c,'Olika utföranden','Different execution'):labelPointCount(c,n))+'</small>'+
      (n?actual(n===1?t(c,'Enda matchning','Only match'):t(c,'Första matchning','First match'),first)+(n>1?actual(t(c,'Senaste matchning','Latest match'),last):''):'<p class="pc-muted">'+title(c,'Inga matchande set','No matching sets')+'</p>')+
      '<small class="pc-coverage">'+num(c,n,0)+' / '+num(c,p?.eligibleCount||0,0)+' '+title(c,'matchande loggningar','matching logs')+'</small></div>';
  }
  function labelPointCount(c,n){return n>1?title(c,'Utveckling i fasen','Change within phase'):title(c,'Otillräckligt för trend','Not enough for trend');}
  function seriesGraph(c,r){
    const p=r.performance||{},a=(p.a?.plotPoints||p.a?.points||[]).filter(x=>finite(x.value)),b=(p.b?.plotPoints||p.b?.points||[]).filter(x=>finite(x.value));
    if((!a.length&&!b.length)||p.loadType==='unknown')return empty(c,'Ingen jämförbar graf för urvalet.','No comparable chart for this selection.');
    // A and B share both axes. Days are relative to each phase's start; no points are imputed.
    const all=[...a,...b],W=320,H=152,L=43,R=9,T=10,B=25;
    let min=finite(p.domain?.min)?p.domain.min:Math.min(...all.map(x=>x.value)),max=finite(p.domain?.max)?p.domain.max:Math.max(...all.map(x=>x.value));
    if(min===max){min-=Math.max(1,Math.abs(min)*.05);max+=Math.max(1,Math.abs(max)*.05);}
    const span=Math.max(1,(r.a?.days||1)-1,(r.b?.days||1)-1);
    const rel=(point,phase,i)=>finite(point.relativeDay)?point.relativeDay-1:Math.max(0,Math.round((Date.parse(point.date)-Date.parse(phase?.from))/DAY)||i);
    const xy=(point,phase,i)=>[L+Math.min(1,Math.max(0,rel(point,phase,i)/span))*(W-L-R),T+(max-point.value)/(max-min)*(H-T-B)];
    const sample=rows=>rows; // the engine already preserves extrema while bounding plot points
    function line(rows,phase,key){
      const groups=new Map();
      for(const point of sample(rows)){const segment=point.executionSegment||'';if(!groups.has(segment))groups.set(segment,[]);groups.get(segment).push(point);}
      return '<g class="pc-line-'+key+'">'+[...groups.values()].map(group=>{
        const ps=group.map((point,i)=>xy(point,phase,i));
        return (ps.length>1?'<polyline points="'+ps.map(([x,y])=>x.toFixed(2)+','+y.toFixed(2)).join(' ')+'" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"'+(key==='a'?' stroke-dasharray="4 3"':'')+'/>':'')+ps.map(([x,y])=>'<circle cx="'+x.toFixed(2)+'" cy="'+y.toFixed(2)+'" r="2.8" fill="currentColor"/>').join('');
      }).join('')+'</g>';
    }
    const grid=[max,(min+max)/2,min].map(n=>{const y=T+(max-n)/(max-min)*(H-T-B);return '<path d="M'+L+' '+y+'H'+(W-R)+'" stroke="#343a2e" stroke-dasharray="3 4"/><text x="'+(L-5)+'" y="'+y+'" text-anchor="end" dominant-baseline="middle">'+esc(num(c,n,1))+'</text>';}).join('');
    return '<div class="pc-chart"><p class="pc-chart-title">'+esc(p.axisLabel||p.metricLabel||t(c,'Registrerad prestation','Recorded performance'))+'</p><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+title(c,'Registrerade set i båda perioderna på gemensam skala','Recorded sets in both periods on a shared scale')+'">'+grid+line(a,r.a,'a')+line(b,r.b,'b')+'<text x="'+L+'" y="'+(H-5)+'" text-anchor="start">'+title(c,'Start','Start')+'</text><text x="'+(W-R)+'" y="'+(H-5)+'" text-anchor="end">'+esc(num(c,span+1,0)+' '+t(c,'dagar','days'))+'</text></svg><p class="pc-legend"><span class="pc-a"><i></i> '+esc(phaseName(c,r,'a'))+'</span><span class="pc-b"><i></i> '+esc(phaseName(c,r,'b'))+'</span><span>'+title(c,'Dagar sedan periodstart','Days since phase start')+'</span></p></div>';
  }
  function performance(c,s,r){
    const exercises=[...(c.data.exercises||[])].sort((a,b)=>a.name.localeCompare(b.name,c.locale));
    const query=s.query.trim().toLocaleLowerCase(c.locale),matches=exercises.filter(x=>!query||x.name.toLocaleLowerCase(c.locale).includes(query));
    const selected=exercises.find(x=>x.id===s.exerciseId),p=r.performance||{},options=r.options||{};
    const shown=matches.slice(0,s.exerciseLimit||PAGE);
    const toggle='<button type="button" class="ghost pc-exercise-toggle" data-pc-action="exercise" aria-expanded="'+!!s.exercisePicker+'"><span>'+esc(selected?.name||t(c,'Välj övning','Choose exercise'))+'</span>'+down()+'</button>';
    const picker=s.exercisePicker?'<div class="pc-picker"><label class="pc-field"><span>'+title(c,'Sök övning','Search exercise')+'</span><input type="search" data-pc-field="query" value="'+esc(s.query)+'" placeholder="'+title(c,'Sök…','Search…')+'"></label>'+
      (shown.length?'<div class="pc-exercise-options">'+shown.map(e=>'<button type="button" class="ghost" data-pc-exercise="'+esc(e.id)+'" aria-pressed="'+(e.id===s.exerciseId)+'">'+esc(e.name)+'</button>').join('')+'</div>':empty(c,'Inga övningar matchar.','No matching exercises.'))+
      (matches.length>shown.length?'<button type="button" class="ghost pc-more" data-pc-action="more">'+title(c,'Visa fler','Show more')+'</button>':'')+'</div>':'';
    const nameFor=id=>id==='none'?t(c,'Utan mall','No template'):id?c.data.templates?.find(x=>x.id===id)?.name||(options.templates?.find(x=>x.id===id)?.name!==id?options.templates?.find(x=>x.id===id)?.name:null)||t(c,'Tidigare passmall','Historical template'):t(c,'Alla mallar','All templates');
    const availableTemplates=new Set((options.templates||[]).map(x=>x.id));if(!['auto','all'].includes(s.template))availableTemplates.add(s.template);
    const templateOptions=[['auto',t(c,'Auto – samma mall','Auto – same template')],['all',t(c,'Sök i alla mallar','Search all templates')],...[...availableTemplates].map(id=>[id,nameFor(id)])];
    const numericOptions=(arr,selectedValue)=>[...new Set([...(arr||[]),...(selectedValue!==''&&finite(Number(selectedValue))?[Number(selectedValue)]:[])])].sort((a,b)=>a-b);
    const loadOptions=[['',t(c,'Automatiskt','Automatic')],...['external','bodyweight','assisted','unknown'].filter(x=>options.loadTypes?.includes(x)||s.loadType===x).map(x=>[x,loadLabel(c,x)])];
    const isRepType=['bodyweight','assisted'].includes(p.loadType),mode=isRepType?'reps':s.metric;
    const setOptions=[['best',t(c,'Bästa matchande set','Best matching set')],...Array.from(new Set([1,...(options.setIndexes||[]),...(s.set==='best'?[]:[Number(s.set)])])).sort((a,b)=>a-b).map(n=>[n,'Set '+n])];
    const setLabel=s.set==='best'?t(c,'Bästa set','Best set'):'Set '+s.set;
    const effectiveTarget=p.metric==='weight'&&finite(p.reps)?num(c,p.reps,0)+' reps':p.metric==='reps'&&finite(p.weight)?value(c,p.weight,' kg',2):t(c,'Ingen matchning','No match');
    const filterSummary=[setLabel,effectiveTarget,loadLabel(c,p.loadType),nameFor(p.templateId)].join(' · ');
    const filters=()=>select(c,'metric',t(c,'Jämförelsemetod','Comparison method'),[...(isRepType?[]:[['weight',t(c,'Samma reps – jämför vikt','Same reps – compare weight')]]),['reps',t(c,'Samma vikt – jämför reps','Same load – compare reps')]],mode)+
      '<div class="pc-fields">'+(mode==='weight'?select(c,'reps',t(c,'Repsantal','Rep count'),[['',t(c,'Auto – gemensamt','Auto – shared')],...numericOptions(options.reps,s.reps).map(n=>[n,num(c,n,0)+' reps'])],s.reps):select(c,'weight',t(c,'Registrerad belastning','Recorded load'),[['',t(c,'Auto – gemensamt','Auto – shared')],...numericOptions(options.weights,s.weight).map(n=>[n,value(c,n,' kg',2)])],s.weight))+select(c,'set',t(c,'Seturval','Set selection'),setOptions,s.set)+'</div>'+
      select(c,'loadType',t(c,'Belastningstyp','Load type'),loadOptions,s.loadType)+select(c,'template',t(c,'Passmall','Workout template'),templateOptions,s.template)+
      (isRepType?empty(c,'Kroppsvikt och assistans jämför reps vid exakt samma registrerade belastning.','Bodyweight and assistance compare reps at the exact same recorded load.'):'');
    const head='<h3>'+title(c,'Prestationsutveckling','Performance development')+'</h3>'+toggle+picker+
      detail(c,s,'advanced',t(c,'Filter','Filters'),filterSummary,filters);
    if(!selected)return head+empty(c,'Välj en övning för att jämföra prestation.','Choose an exercise to compare performance.');
    const comp=p.comparison||{},valid=comp.comparable&&p.loadType!=='unknown';
    const lastDelta=valid?realDelta(c,comp.absoluteChange,p.metric):'–';
    const actual='<div class="pc-perf-grid">'+performanceCard(c,r,p.a,'a')+performanceCard(c,r,p.b,'b')+'</div>'+
      '<div class="pc-comparison"><strong>'+title(c,'Senaste matchade','Latest matched')+': '+esc(lastDelta)+'</strong><small>'+esc(phaseName(c,r,'b')+' '+t(c,'mot','vs')+' '+phaseName(c,r,'a'))+'</small></div>';
    const notes=(p.loadType==='unknown'?empty(c,'Belastningstyp saknas. Ingen direkt jämförelse.','Load type is unspecified. No direct comparison.'):comp.reasonCode==='different-execution'?empty(c,'Utförandet har ändrats. Ingen direkt jämförelse.','Execution changed. No direct comparison.'):comp.reasonCode==='missing'?empty(c,'Det saknas matchande set i en av faserna. Ändra filtret om du vill.','Matching sets are missing in one phase. Change the filter if needed.'):'')+
      ((p.a?.segmentCount>1||p.b?.segmentCount>1)?empty(c,'Grafen visar olika utföranden som separata linjer. Utveckling mellan dem beräknas inte.','The chart shows different execution segments as separate lines. Change across them is not calculated.'):'')+
      (s.template==='all'&&p.templateId?empty(c,'Jämför endast samma mall: '+nameFor(p.templateId)+'.','Comparing within one template: '+nameFor(p.templateId)+'.'):'')+
      (((p.a?.unknownCount||0)+(p.b?.unknownCount||0))?empty(c,'Äldre loggar utan belastningstyp ingår inte i prestationsjämförelsen.','Older logs without a recorded load type are excluded from performance comparison.'):'');
    return head+actual+notes+detail(c,s,'graph',t(c,'Visa graf','Show chart'),'',()=>seriesGraph(c,r))+
      detail(c,s,'method',t(c,'Så jämförs prestation','How performance is compared'),'',()=>empty(c,'Samma övning, utförande, passmall, sparad belastningstyp och valt seturval: jämför vid exakt samma reps eller registrerade vikt. Första och sista matchningen ligger i respektive fas. RIR är faktisk kontext när loggat; skillnader är inte en styrkepoäng. Täckningen avser loggningar med vald mall, belastningstyp och seturval.','Same exercise, execution, workout template, recorded load type and selected set: compare at the exact same reps or recorded load. First and last matches are within each phase. RIR is recorded context, not a strength score. Coverage is logs matching the selected template, load type and set selection.'));
  }
  const noData=(c,n,test)=>test?num(c,n):'–';
  function volume(c,r){
    const a=r.a,b=r.b;
    const muscles=(r.volumeRows||[]).filter(row=>row.aSets||row.bSets);
    const unknownA=a.unknownMuscleSets,unknownB=b.unknownMuscleSets;
    const rows=muscles.map(row=>metricRow(c,c.muscleLabel?.(row.group)||row.group,num(c,row.aRate),num(c,row.bRate)));
    if(unknownA||unknownB)rows.push(metricRow(c,t(c,'Ej angivet','Unspecified'),num(c,a.weeks?unknownA/a.weeks:null),num(c,b.weeks?unknownB/b.weeks:null)));
    const muscleTable=rows.length?'<h4>'+title(c,'Arbetsset / vecka per muskelgrupp','Working sets / week by muscle')+'</h4>'+table(c,rows,r):'';
    const oldData=muscles.some(row=>row.a?.legacySets||row.b?.legacySets);
    return table(c,[metricRow(c,t(c,'Arbetsset totalt','Total working sets'),num(c,a.sets,0),num(c,b.sets,0)),metricRow(c,t(c,'Pass','Workouts'),num(c,a.workouts,0),num(c,b.workouts,0)),metricRow(c,t(c,'Pass / vecka','Workouts / week'),num(c,a.workoutRate),num(c,b.workoutRate))],r)+muscleTable+
      empty(c,'Veckosnitt tar hänsyn till periodernas olika längd.','Weekly averages account for differences in phase length.')+(oldData?empty(c,'Äldre loggar utan sparad muskelgrupp använder övningens nuvarande primära grupp.','Older logs without a saved muscle group use the exercise’s current primary group.'):'');
  }
  function compactContext(c,r){
    const a=r.a,b=r.b;
    const weight=side=>{const x=side.bodyweight;if(!x?.count)return '–';const exact=p=>value(c,p?.weight,' kg',20);return (x.count===1?exact(x.first):num(c,x.first.weight,20)+' → '+exact(x.last))+'\n'+(finite(x.change)?realDelta(c,x.change,'weight')+' · ':'')+num(c,x.count,0)+' '+t(c,x.count===1?'mätning':'mätningar',x.count===1?'measurement':'measurements');};
    const cardio=side=>side.cardio?.count?value(c,side.cardio.minutesPerWeek,' min',0):'–';
    return table(c,[metricRow(c,t(c,'Arbetsset / vecka','Working sets / week'),num(c,a.setRate),num(c,b.setRate)),metricRow(c,t(c,'Kroppsvikt\nFörsta → sista','Body weight\nFirst → last'),weight(a),weight(b)),metricRow(c,t(c,'Cardio / vecka','Cardio / week'),cardio(a),cardio(b))],r);
  }
  const activityLabel=(c,a)=>a?.customName||({treadmill_walk:t(c,'Gång på löpband','Treadmill walk'),treadmill_run:t(c,'Löpning på löpband','Treadmill run'),bike:t(c,'Cykel','Bike'),stair_climber:t(c,'Trappmaskin','Stair climber'),elliptical:t(c,'Crosstrainer','Elliptical'),rower:t(c,'Roddmaskin','Rower'),outdoor_walk:t(c,'Promenad utomhus','Outdoor walk'),outdoor_run:t(c,'Löpning utomhus','Outdoor run'),other:t(c,'Annat','Other')})[a?.activity]||a?.activity||'–';
  function cardio(c,r){
    const a=r.a.cardio||{},b=r.b.cardio||{};
    let rows=[metricRow(c,t(c,'Minuter totalt','Total minutes'),a.count?num(c,a.minutes,0):'–',b.count?num(c,b.minutes,0):'–'),metricRow(c,t(c,'Loggningar','Logs'),num(c,a.count,0),num(c,b.count,0))];
    let html=table(c,rows,r);
    const am=new Map((a.activities||[]).map(x=>[x.key,x])),bm=new Map((b.activities||[]).map(x=>[x.key,x]));
    for(const key of new Set([...am.keys(),...bm.keys()])){
      const aa=am.get(key),bb=bm.get(key);
      const common=aa&&bb;
      const stats=[metricRow(c,t(c,'Minuter','Minutes'),value(c,aa?.minutes),value(c,bb?.minutes)),metricRow(c,t(c,'Min / vecka','Min / week'),value(c,aa?.minutesPerWeek),value(c,bb?.minutesPerWeek))];
      // Compare settings only for identical logged activities, and show recorded sample counts.
      if(common)for(const [field,sv,en,unit,kind] of [['speedKmh','Snittfart','Avg speed',' km/h','avg'],['inclinePercent','Snittlutning','Avg incline',' %','avg'],['level','Snittnivå','Avg level','','avg'],['distanceKm','Total distans','Total distance',' km','total']]){
        const ma=aa[field],mb=bb[field];if(!ma?.count&&!mb?.count)continue;
        const show=m=>m?.count?value(c,m[kind],unit)+(m.count?' ('+num(c,m.count,0)+')':''):'–';
        stats.push(metricRow(c,t(c,sv,en),show(ma),show(mb)));
      }
      html+='<h4>'+esc(activityLabel(c,aa||bb))+'</h4>'+table(c,stats,r);
    }
    return html+empty(c,'Endast manuellt loggade konditionspass. Inställningar jämförs för samma aktivitet; parentes visar antal registrerade värden.','Manually logged cardio only. Settings are compared for the same activity; parentheses show recorded value counts.');
  }
  const recoveryLabels={sleepMinutes:['Sömn','Sleep',' min'],sleepScore:['Sömnpoäng','Sleep score',''],restingHeartRate:['Vilopuls','Resting HR',' bpm'],restingHr:['Vilopuls','Resting HR',' bpm'],hrv:['HRV','HRV',' ms'],hrvMs:['HRV','HRV',' ms'],stress:['Stress','Stress',''],steps:['Steg','Steps',''],bodyBattery:['Body Battery','Body Battery','']};
  function recovery(c,r){
    const a=r.a.recovery?.metrics||{},b=r.b.recovery?.metrics||{},rows=[];
    const keys=['sleepMinutes','hrv','restingHr','sleepScore','steps','bodyBattery','stress'];
    for(const key of keys){
      const info=recoveryLabels[key];if(!info||!a[key]?.count&&!b[key]?.count)continue;
      const show=(m,phase)=>{if(!m?.count)return '–';const mins=Math.round(m.avg);
        const val=key==='sleepMinutes'?Math.floor(mins/60)+' h '+(mins%60)+' min':value(c,m.avg,info[2],1);
        return val+'\n'+num(c,m.count,0)+'/'+num(c,phase.days,0)+' '+t(c,'dagar','days');};
      rows.push(metricRow(c,t(c,info[0],info[1]),show(a[key],r.a),show(b[key],r.b)));
    }
    const lack=side=>!Object.values(side.recovery?.metrics||{}).some(m=>m?.count);
    return (rows.length?table(c,rows,r):'')+
      (lack(r.a)?'<p class="pc-muted">'+esc(phaseName(c,r,'a')+': '+t(c,'Ingen lokal återhämtningshistorik.','No local recovery history.'))+'</p>':'')+
      (lack(r.b)?'<p class="pc-muted">'+esc(phaseName(c,r,'b')+': '+t(c,'Ingen lokal återhämtningshistorik.','No local recovery history.'))+'</p>':'')+
      empty(c,'Endast lokalt sparade dagsvärden. Täckning visas som antal dagar med värde / perioddagar. HRV kan avse Garmins rullande snitt; steg och Body Battery kan avse en del av dagen. Inga slutsatser om orsak eller hälsa.','Only locally saved daily snapshots. Coverage is days with recorded values / phase days. HRV may be Garmin’s rolling average; steps and Body Battery may represent part of a day. No conclusions about causes or health.');
  }
  function comments(c,s,r){
    const rows=[...(r.a.comments||[]).map(x=>({...x,period:'a'})),...(r.b.comments||[]).map(x=>({...x,period:'b'}))].sort((a,b)=>b.date.localeCompare(a.date)||a.period.localeCompare(b.period)||String(a.workoutId).localeCompare(String(b.workoutId)));
    const dates=[...new Set(rows.map(x=>x.date))];const pages=Math.max(1,Math.ceil(dates.length/PAGE));
    s.commentPage=Math.min(pages-1,Math.max(0,s.commentPage||0));
    const pageDates=new Set(dates.slice(s.commentPage*PAGE,(s.commentPage+1)*PAGE));
    const onPage=rows.filter(x=>pageDates.has(x.date));const subPages=Math.max(1,Math.ceil(onPage.length/PAGE));
    s.commentEntryPage=Math.min(subPages-1,Math.max(0,s.commentEntryPage||0));
    const pagination=(count,index,dimension)=>count<=1?'':'<div class="pc-pager"><button type="button" class="ghost" data-pc-comment="'+dimension+':-1" aria-label="'+title(c,'Föregående','Previous')+'"'+(index===0?' disabled':'')+'>'+previous()+'</button><span>'+num(c,index+1,0)+' / '+num(c,count,0)+'</span><button type="button" class="ghost" data-pc-comment="'+dimension+':1" aria-label="'+title(c,'Nästa','Next')+'"'+(index+1===count?' disabled':'')+'>'+next()+'</button></div>';
    return '<div class="pc-comments">'+onPage.slice(s.commentEntryPage*PAGE,(s.commentEntryPage+1)*PAGE).map(x=>'<article><small class="pc-'+x.period+'">'+esc(phaseName(c,r,x.period)+' · '+date(c,x.date))+'</small><strong>'+esc(x.exerciseName||t(c,'Övning','Exercise'))+'</strong>'+(x.templateId&&x.templateName?'<small>'+esc(x.templateName)+'</small>':'')+'<p>'+esc(x.note)+'</p></article>').join('')+'</div>'+
      pagination(subPages,s.commentEntryPage,'entry')+pagination(pages,s.commentPage,'date');
  }
  function compute(c,s,a,b){
    const engine=root.GymloggTrainingPeriods;
    if(!engine?.compare||!a||!b)return null;
    const signature=JSON.stringify([a,b,s.exerciseId,s.loadType,s.template,s.weight,s.set,s.reps,s.metric,c.now]);
    if(s.cache?.signature===signature)return s.cache.result;
    const result=engine.compare({data:c.data,a,b,phaseAId:s.aId||undefined,phaseBId:s.bId||undefined,exerciseId:s.exerciseId,templateId:s.template,loadType:s.loadType||null,weight:s.weight!==''?Number(s.weight):null,set:s.set==='best'?'best':Number(s.set),reps:s.reps!==''?Number(s.reps):null,metric:s.metric,recoveryHistory:c.recoveryHistory||[],now:c.now});
    s.cache={signature,result};return result;
  }
  function phaseCard(c,r,key){
    const side=r[key],phase=side.phase||{},ongoing=side.ongoing||side.plannedEndDate>c.now;
    const span=side.future?date(c,side.from):side.days?(side.from.slice(0,4)===side.to.slice(0,4)?short(c,side.from):date(c,side.from))+' – '+date(c,side.to):'–';
    return '<div class="pc-phase-card"><strong class="pc-'+key+'">'+esc(phaseName(c,r,key))+'</strong><small>'+esc(span)+'</small><small>'+esc(side.future?t(c,'Kommande','Upcoming'):num(c,side.days,0)+' '+t(c,'dagar','days')+(ongoing?' · '+t(c,'Pågående','Ongoing'):''))+'</small></div>';
  }
  function chooseInitialExercise(c,s,a,b){
    if((c.data.exercises||[]).some(e=>e.id===s.exerciseId))return;
    const engine=root.GymloggTrainingPeriods,sa=engine.effectiveSpan(a,c.now),sb=engine.effectiveSpan(b,c.now),left=new Set(),right=new Set();
    for(const w of c.data.workouts||[]){
      if(!w.sets?.some(set=>Number.isFinite(set.weight)&&set.reps>0))continue;
      if(sa.days&&w.date>=sa.from&&w.date<=sa.to)left.add(w.exerciseId);
      if(sb.days&&w.date>=sb.from&&w.date<=sb.to)right.add(w.exerciseId);
    }
    const sorted=[...(c.data.exercises||[])].sort((x,y)=>x.name.localeCompare(y.name,c.locale));
    s.exerciseId=(sorted.find(e=>left.has(e.id)&&right.has(e.id))||sorted.find(e=>left.has(e.id)||right.has(e.id))||sorted[0])?.id||'';
  }
  function build(c,s){
    defaults(c,s);
    const a=resolvePeriod(c,s,'a'),b=resolvePeriod(c,s,'b');
    const fields=(r)=>'<div class="pc-periods">'+periodFields(c,s,'a',a,r?.a)+periodFields(c,s,'b',b,r?.b)+'</div>';
    if(!a||!b){s.open.add('periods');return '<section class="pc-surface">'+detail(c,s,'periods',t(c,'Ändra perioder','Change phases'),'',()=>fields(null))+empty(c,'Välj giltiga datumintervall.','Choose valid date ranges.')+'</section>';}
    chooseInitialExercise(c,s,a,b);
    const r=compute(c,s,a,b);
    if(!r||!r.a||!r.b)return fields()+empty(c,'Periodjämförelsen kunde inte laddas.','Period comparison could not be loaded.');
    const overlap=r.a.days&&r.b.days&&r.a.from<=r.b.to&&r.b.from<=r.a.to;
    const n=(r.a.comments||[]).length+(r.b.comments||[]).length;
    const hasRecovery=[r.a,r.b].some(side=>Object.values(side.recovery?.metrics||{}).some(m=>m.count));
    const hasCardio=r.a.cardio?.count||r.b.cardio?.count;
    return '<section class="pc-surface pc-phase-surface"><div class="pc-phase-grid">'+phaseCard(c,r,'a')+phaseCard(c,r,'b')+'</div>'+
      (overlap?'<p class="pc-warning">'+title(c,'Perioderna överlappar; samma loggningar kan ingå i båda.','Phases overlap; the same logs may be included in both.')+'</p>':'')+
      detail(c,s,'periods',t(c,'Ändra perioder','Change phases'),'',()=>fields(r))+'</section>'+
      '<section class="pc-surface pc-performance">'+performance(c,s,r)+'</section>'+
      '<section class="pc-surface pc-context"><h3>'+title(c,'Träningskontext','Training context')+'</h3>'+compactContext(c,r)+
      detail(c,s,'volume',t(c,'Träningsvolym','Training volume'),'',()=>volume(c,r))+
      detail(c,s,'cardio',t(c,'Cardio','Cardio'),hasCardio?'':t(c,'Inga loggningar','No logs'),()=>cardio(c,r))+
      detail(c,s,'recovery',t(c,'Återhämtning','Recovery'),hasRecovery?'Garmin':t(c,'Ingen lokal data','No local data'),()=>recovery(c,r))+
      (n?detail(c,s,'comments',t(c,'Passkommentarer','Workout comments')+' ('+num(c,n,0)+')','',()=>comments(c,s,r)):'')+'</section>';
  }
  function render(host,ctx){
    if(!host)return;
    let s=states.get(host);
    if(!s){s={aId:'',bId:'',aFrom:'',aTo:'',bFrom:'',bTo:'',exerciseId:'',query:'',set:'1',reps:'',metric:'weight',loadType:'',weight:'',template:'auto',exercisePicker:false,exerciseLimit:PAGE,open:new Set(),closed:new Set(),commentPage:0,commentEntryPage:0};states.set(host,s);}
    s.ctx=ctx;s.cache=null;
    const redraw=(preserveField=false)=>{
      const active=preserveField&&host.contains(document.activeElement)?document.activeElement:null;
      const field=active?.dataset?.pcField;
      const selection=active?.type==='search'?[active.selectionStart,active.selectionEnd]:null;
      host.innerHTML='<div class="pc">'+build(s.ctx,s)+'</div>';
      if(field&&selection){
        const fresh=[...host.querySelectorAll('[data-pc-field]')].find(x=>x.dataset.pcField===field);
        if(fresh){fresh.focus({preventScroll:true});try{fresh.setSelectionRange(...selection);}catch{}}
      }
    };
    s.redraw=redraw;
    if(!s.bound){
      s.bound=true;
      host.addEventListener('change',ev=>{
        const el=ev.target,f=el.dataset?.pcField;if(!f||f==='query')return;
        if(f==='aId'||f==='bId'){
          const prefix=f[0],old=resolvePeriod(s.ctx,s,prefix);
          if(!el.value&&old){s[prefix+'From']=old.startDate||old.from;s[prefix+'To']=old.endDate||old.to||s.ctx.now;}
        }
        s[f]=el.value;
        if(f==='exerciseId'){s.loadType='';s.weight='';s.reps='';s.template='auto';}
        if(f==='loadType'||f==='template'||f==='metric'||f==='set'){s.weight='';s.reps='';}
        if(f==='loadType'&&['bodyweight','assisted'].includes(el.value))s.metric='reps';
        if(/^[ab](Id|From|To)$/.test(f)){s.commentPage=0;s.commentEntryPage=0;s.loadType='';s.weight='';s.reps='';s.template='auto';}
        s.redraw();
      });
      host.addEventListener('input',ev=>{
        const el=ev.target;if(el.dataset?.pcField!=='query')return;
        s.query=el.value;s.exerciseLimit=PAGE;clearTimeout(s.timer);s.timer=setTimeout(()=>{if(host.isConnected&&host.getClientRects().length)s.redraw(true);},120);
      });
      host.addEventListener('click',ev=>{
        const ex=ev.target.closest?.('[data-pc-exercise]'),action=ev.target.closest?.('[data-pc-action]');
        if(ex){s.exerciseId=ex.dataset.pcExercise;s.exercisePicker=false;s.query='';s.exerciseLimit=PAGE;s.loadType='';s.weight='';s.reps='';s.template='auto';s.metric='weight';s.set='1';s.redraw();host.querySelector('[data-pc-action="exercise"]')?.focus({preventScroll:true});return;}
        if(action){if(action.dataset.pcAction==='exercise'){s.exercisePicker=!s.exercisePicker;s.query='';s.exerciseLimit=PAGE;}else if(action.dataset.pcAction==='more')s.exerciseLimit+=PAGE;s.redraw();return;}
        const page=ev.target.closest?.('[data-pc-comment]');if(!page)return;
        const [dimension,delta]=page.dataset.pcComment.split(':');
        if(dimension==='date'){s.commentPage+=Number(delta);s.commentEntryPage=0;}else{s.commentEntryPage+=Number(delta);}s.redraw();
        [...host.querySelectorAll('[data-pc-comment]')].find(x=>x.dataset.pcComment===page.dataset.pcComment&&!x.disabled)?.focus({preventScroll:true});
      });
      // Native details toggle fires asynchronously; avoid rerender loops triggered by
      // freshly inserted open panels, and keep heavy nested sections lazy.
      host.addEventListener('toggle',ev=>{
        const panel=ev.target,key=panel.dataset?.pcPanel;if(!key||!host.contains(panel))return;
        const known=s.open.has(key);
        if(panel.open===known)return;
        if(panel.open){s.open.add(key);s.closed.delete(key);}else{s.open.delete(key);s.closed.add(key);}
        s.redraw();
      },true);
    }
    redraw();
  }
  root.GymloggPeriodCompare={render};
})(globalThis);
