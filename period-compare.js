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
  function table(c,rows){return '<table class="pc-table"><thead><tr><th scope="col">'+title(c,'Mått','Metric')+'</th><th scope="col"><span class="pc-a">A</span></th><th scope="col"><span class="pc-b">B</span></th></tr></thead><tbody>'+rows.join('')+'</tbody></table>';}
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
    return {id:'custom-'+p,name:t(c,'Anpassad period','Custom period'),startDate:from,endDate:to,from,to};
  }
  function periodFields(c,s,p,phase,effectivePeriod){
    const saved=phaseList(c),caption=p==='a'?t(c,'Period A','Period A'):t(c,'Period B','Period B');
    const chosen=s[p+'Id']||'';
    const from=effectivePeriod?.from||phase?.startDate||phase?.from,to=effectivePeriod?.to||phase?.endDate||phase?.to||c.now;
    const effective=effectivePeriod?.future?t(c,'Ingen genomförd period ännu','No elapsed phase yet'):from&&to?date(c,from)+' – '+date(c,to):'–';
    const phaseStatus=phase?.startDate>c.now?t(c,'Kommande','Upcoming'):phase&&!phase.endDate&&!phase.to?t(c,'Pågående','Ongoing'):'';
    return '<fieldset class="pc-period"><legend class="pc-'+p+'">'+esc(caption)+'</legend>'+
      select(c,p+'Id',t(c,'Träningsperiod','Training phase'),[['',t(c,'Anpassade datum','Custom dates')],...saved.map(x=>[x.id,x.name])],chosen)+
      (!chosen?'<div class="pc-fields">'+['From','To'].map(key=>'<label class="pc-field"><span>'+title(c,key==='From'?'Från':'Till',key)+'</span><input type="date" data-pc-field="'+p+key+'" value="'+esc(s[p+key])+'"></label>').join('')+'</div>':'')+
      '<p class="pc-effective">'+esc(effective)+(phaseStatus?' · '+esc(phaseStatus):'')+'</p>'+
      (chosen&&phase?.description?'<p class="pc-phase-description">'+esc(phase.description)+'</p>':'')+'</fieldset>';
  }
  const loadLabel=(c,load)=>({external:t(c,'Extern vikt','External weight'),bodyweight:t(c,'Kroppsvikt / extra vikt','Bodyweight / added weight'),assisted:t(c,'Assistans','Assistance'),unknown:t(c,'Ej angiven belastningstyp','Unspecified load type')})[load]||'–';
  function raw(c,p){
    if(!p||!finite(p.weight)||!finite(p.reps))return '–';
    return value(c,p.weight,' kg',2)+' × '+num(c,p.reps,0)+' '+t(c,p.reps===1?'rep':'reps',p.reps===1?'rep':'reps')+
      (p.loadType==='assisted'?' '+t(c,'assistans','assistance'):p.loadType==='bodyweight'?' '+t(c,'extra','added'):'');
  }
  function performanceCard(c,p,key){
    const r=p?.representative||p?.last;
    return '<div class="pc-perf-card"><span class="pc-'+key+'">'+title(c,key==='a'?'Period A':'Period B',key==='a'?'Period A':'Period B')+'</span><strong>'+esc(raw(c,r))+'</strong><small>'+esc(r?.date?date(c,r.date):t(c,'Ingen loggning','No logs'))+'</small><small>'+esc(num(c,p?.count||0,0)+(finite(p?.eligibleCount)?'/'+num(c,p.eligibleCount,0):'')+' '+t(c,p?.count===1?'loggning':'loggningar',p?.count===1?'log':'logs'))+'</small></div>';
  }
  function seriesGraph(c,r){
    const p=r.performance||{},a=(p.a?.plotPoints||p.a?.points||[]).filter(x=>finite(x.value)),b=(p.b?.plotPoints||p.b?.points||[]).filter(x=>finite(x.value));
    if(!a.length&&!b.length)return '';
    // A and B share both axes. Days are relative to each phase's start; no points are imputed.
    const all=[...a,...b],W=320,H=152,L=43,R=9,T=10,B=25;
    let min=finite(p.domain?.min)?p.domain.min:Math.min(...all.map(x=>x.value)),max=finite(p.domain?.max)?p.domain.max:Math.max(...all.map(x=>x.value));
    if(min===max){min-=Math.max(1,Math.abs(min)*.05);max+=Math.max(1,Math.abs(max)*.05);}
    const span=Math.max(1,(r.a?.days||1)-1,(r.b?.days||1)-1);
    const rel=(point,phase,i)=>finite(point.relativeDay)?point.relativeDay-1:Math.max(0,Math.round((Date.parse(point.date)-Date.parse(phase?.from))/DAY)||i);
    const xy=(point,phase,i)=>[L+Math.min(1,Math.max(0,rel(point,phase,i)/span))*(W-L-R),T+(max-point.value)/(max-min)*(H-T-B)];
    const sample=rows=>rows; // the engine already preserves extrema while bounding plot points
    function line(rows,phase,key){
      const ps=sample(rows).map((point,i)=>xy(point,phase,i));
      return '<g class="pc-line-'+key+'">'+(ps.length>1?'<polyline points="'+ps.map(([x,y])=>x.toFixed(2)+','+y.toFixed(2)).join(' ')+'" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"'+(key==='a'?' stroke-dasharray="4 3"':'')+'/>':'')+ps.map(([x,y])=>'<circle cx="'+x.toFixed(2)+'" cy="'+y.toFixed(2)+'" r="2.8" fill="currentColor"/>').join('')+'</g>';
    }
    const grid=[max,(min+max)/2,min].map(n=>{const y=T+(max-n)/(max-min)*(H-T-B);return '<path d="M'+L+' '+y+'H'+(W-R)+'" stroke="#343a2e" stroke-dasharray="3 4"/><text x="'+(L-5)+'" y="'+y+'" text-anchor="end" dominant-baseline="middle">'+esc(num(c,n,1))+'</text>';}).join('');
    return '<div class="pc-chart"><p class="pc-chart-title">'+esc(p.axisLabel||p.metricLabel||t(c,'Registrerad prestation','Recorded performance'))+'</p><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+title(c,'Registrerade set i båda perioderna på gemensam skala','Recorded sets in both periods on a shared scale')+'">'+grid+line(a,r.a,'a')+line(b,r.b,'b')+'<text x="'+L+'" y="'+(H-5)+'" text-anchor="start">'+title(c,'Start','Start')+'</text><text x="'+(W-R)+'" y="'+(H-5)+'" text-anchor="end">'+esc(num(c,span+1,0)+' '+t(c,'dagar','days'))+'</text></svg><p class="pc-legend"><span class="pc-a"><i></i> A</span><span class="pc-b"><i></i> B</span><span>'+title(c,'Dagar sedan periodstart','Days since phase start')+'</span></p></div>';
  }
  function performance(c,s,r){
    const exercises=[...(c.data.exercises||[])].sort((a,b)=>a.name.localeCompare(b.name,c.locale));
    const query=s.query.trim().toLocaleLowerCase(c.locale);
    const matches=exercises.filter(x=>!query||x.name.toLocaleLowerCase(c.locale).includes(query));
    const shown=matches.slice(0,100);
    const selected=exercises.find(x=>x.id===s.exerciseId);
    if(selected&&!shown.some(x=>x.id===selected.id))shown.unshift(selected);
    let controls='<label class="pc-field"><span>'+title(c,'Sök övning','Search exercise')+'</span><input type="search" data-pc-field="query" value="'+esc(s.query)+'" placeholder="'+title(c,'Sök…','Search…')+'"></label>'+
      select(c,'exerciseId',t(c,'Övning','Exercise'),[['',t(c,'Välj övning','Choose exercise')],...shown.map(x=>[x.id,x.name])],s.exerciseId);
    if(matches.length>100)controls+=empty(c,'Visar de första 100 övningarna. Sök för fler.','Showing the first 100 exercises. Search to find more.');
    if(query&&!matches.length)controls+=empty(c,'Ingen övning matchar sökningen.','No exercise matches your search.');
    const options=r?.options||{},loadTypes=options.loadTypes||[],weights=options.weights||[],reps=options.reps||[],p=r?.performance||{};
    const effectiveLoad=s.loadType||p.loadType;
    const loadOptions=loadTypes.map(x=>typeof x==='string'?x:x.value??x.loadType).filter(Boolean);
    const numericOptions=arr=>[...new Set(arr.map(x=>typeof x==='number'?x:x.value??x.weight??x.reps).filter(finite))].sort((a,b)=>a-b);
    controls+='<div class="pc-fields">'+select(c,'set',t(c,'Seturval','Set selection'),[['1',t(c,'Första setet','First set')],['best',t(c,'Bästa set','Best set')]],s.set)+
      select(c,'reps',t(c,'Repsantal','Rep count'),[['',t(c,'Alla repsantal','Any rep count')],...numericOptions(reps).map(x=>[x,num(c,x,0)+' reps'])],s.reps)+'</div>';
    let advanced='';
    if(loadOptions.length>1||loadOptions.length===1)advanced+=select(c,'loadType',t(c,'Belastningstyp','Load type'),[['',t(c,'Automatiskt','Automatic')],...loadOptions.map(x=>[x,loadLabel(c,x)])],s.loadType);
    if(['bodyweight','assisted'].includes(effectiveLoad)||numericOptions(weights).length)advanced+=select(c,'weight',t(c,'Specifik vikt','Specific weight'),[['',t(c,'Automatiskt','Automatic')],...numericOptions(weights).map(x=>[x,value(c,x,' kg',2)])],s.weight);
    advanced+=select(c,'metric',t(c,'Mätvärde','Metric'),[['auto',t(c,'Automatiskt','Automatic')],['performance',t(c,'Prestationsindex','Performance index')],['weight',t(c,'Vikt vid samma reps','Weight at same reps')],['reps',t(c,'Reps vid samma vikt','Reps at same load')]],s.metric);
    controls+=detail(c,s,'advanced',t(c,'Fler filter','More filters'),[s.loadType?loadLabel(c,s.loadType):'',s.weight!==''?value(c,Number(s.weight),' kg',2):'',s.metric!=='auto'?t(c,'Eget mätvärde','Custom metric'):''].filter(Boolean).join(' · '),()=>advanced);
    if(!r||!selected)return controls+empty(c,'Välj en övning för att jämföra prestation.','Choose an exercise to compare performance.');
    const comp=p.comparison||{},change=comp.comparable?signed(c,comp.changePct,' %'):'–';
    const effectiveFilters=[p.loadType?loadLabel(c,p.loadType):'',finite(p.weight)?value(c,p.weight,' kg',2):'',finite(p.reps)?num(c,p.reps,0)+' reps':''].filter(Boolean).join(' · ');
    return controls+(effectiveFilters?'<p class="pc-muted">'+title(c,'Jämförbart urval','Comparable selection')+': '+esc(effectiveFilters)+'</p>':'')+'<div class="pc-perf-grid">'+performanceCard(c,p.a,'a')+performanceCard(c,p.b,'b')+'</div>'+
      '<div class="pc-change"><strong>'+esc(change)+'</strong><span>'+title(c,'Förändring A → B','Change A → B')+(p.metricLabel?' · '+esc(p.metricLabel):'')+'</span></div>'+
      (comp.reason?'<p class="pc-muted">'+esc(comp.reason)+'</p>':'')+
      seriesGraph(c,r)+empty(c,'Värdena visar loggade set, inte uppmätt styrka. A → B jämför periodernas senaste jämförbara set.','Values are logged sets, not measured strength. A → B compares the last comparable set in each period.');
  }
  const noData=(c,n,test)=>test?num(c,n):'–';
  function volume(c,r){
    const a=r.a,b=r.b;
    const muscles=(r.volumeRows||[]).filter(row=>row.aSets||row.bSets);
    const muscleTable=muscles.length?'<h4>'+title(c,'Arbetsset / vecka per muskelgrupp','Working sets / week per muscle group')+'</h4>'+table(c,muscles.map(row=>metricRow(c,c.muscleLabel?.(row.group)||row.group,num(c,row.aRate),num(c,row.bRate)))):'';
    const oldData=muscles.some(row=>row.a?.legacySets||row.b?.legacySets);
    return table(c,[metricRow(c,t(c,'Arbetsset','Working sets'),num(c,a.sets,0),num(c,b.sets,0)),metricRow(c,t(c,'Set / vecka','Sets / week'),num(c,a.setRate),num(c,b.setRate)),metricRow(c,t(c,'Pass','Workouts'),num(c,a.workouts,0),num(c,b.workouts,0)),metricRow(c,t(c,'Pass / vecka','Workouts / week'),num(c,a.workoutRate),num(c,b.workoutRate))])+muscleTable+empty(c,'Veckosnitt tar hänsyn till periodernas olika längd.','Weekly averages account for differences in phase length.')+(oldData?empty(c,'Äldre loggar utan sparad muskelgrupp använder övningens nuvarande primära grupp.','Older logs without a saved muscle group use the exercise’s current primary group.'):'');
  }
  function weight(c,r){
    const a=r.a.bodyweight||{},b=r.b.bodyweight||{};
    const row=(name,av,bv,digits=2)=>metricRow(c,name,value(c,av,' kg',digits),value(c,bv,' kg',digits));
    const delta=n=>finite(n)?(n>0?'+':'')+num(c,n,2)+' kg':'–';
    return table(c,[row(t(c,'Snitt','Average'),a.avg,b.avg),row(t(c,'Första','First'),a.first?.weight??a.first,b.first?.weight??b.first,20),row(t(c,'Senaste','Latest'),a.last?.weight??a.last,b.last?.weight??b.last,20),metricRow(c,t(c,'Förändring','Change'),delta(a.change),delta(b.change)),metricRow(c,t(c,'Mätningar','Measurements'),num(c,a.count||0,0),num(c,b.count||0,0))]);
  }
  const activityLabel=(c,a)=>a?.customName||({treadmill_walk:t(c,'Gång på löpband','Treadmill walk'),treadmill_run:t(c,'Löpning på löpband','Treadmill run'),bike:t(c,'Cykel','Bike'),stair_climber:t(c,'Trappmaskin','Stair climber'),elliptical:t(c,'Crosstrainer','Elliptical'),rower:t(c,'Roddmaskin','Rower'),outdoor_walk:t(c,'Promenad utomhus','Outdoor walk'),outdoor_run:t(c,'Löpning utomhus','Outdoor run'),other:t(c,'Annat','Other')})[a?.activity]||a?.activity||'–';
  function cardio(c,r){
    const a=r.a.cardio||{},b=r.b.cardio||{};
    let rows=[metricRow(c,t(c,'Minuter','Minutes'),a.count?num(c,a.minutes):'–',b.count?num(c,b.minutes):'–'),metricRow(c,t(c,'Min / vecka','Min / week'),a.count?num(c,a.minutesPerWeek):'–',b.count?num(c,b.minutesPerWeek):'–'),metricRow(c,t(c,'Loggningar','Logs'),num(c,a.count||0,0),num(c,b.count||0,0))];
    let html=table(c,rows);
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
      html+='<h4>'+esc(activityLabel(c,aa||bb))+'</h4>'+table(c,stats);
    }
    return html+empty(c,'Endast manuellt loggade konditionspass. Inställningar jämförs för samma aktivitet; parentes visar antal registrerade värden.','Manually logged cardio only. Settings are compared for the same activity; parentheses show recorded value counts.');
  }
  const recoveryLabels={sleepMinutes:['Sömn','Sleep',' min'],sleepScore:['Sömnpoäng','Sleep score',''],restingHeartRate:['Vilopuls','Resting HR',' bpm'],restingHr:['Vilopuls','Resting HR',' bpm'],hrv:['HRV','HRV',' ms'],hrvMs:['HRV','HRV',' ms'],stress:['Stress','Stress',''],steps:['Steg','Steps',''],bodyBattery:['Body Battery','Body Battery','']};
  function recovery(c,r){
    const a=r.a.recovery?.metrics||{},b=r.b.recovery?.metrics||{},rows=[];
    for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
      const info=recoveryLabels[key];if(!info)continue;
      const show=(m,phase)=>m?.count?value(c,m.avg,info[2])+' ('+num(c,m.count,0)+'/'+num(c,phase.days,0)+' '+t(c,'dagar','days')+')':'–';
      rows.push(metricRow(c,t(c,info[0],info[1]),show(a[key],r.a),show(b[key],r.b)));
    }
    const lack=side=>!Object.values(side.recovery?.metrics||{}).some(m=>m?.count);
    return (rows.length?table(c,rows):'')+
      (lack(r.a)?empty(c,'Period A: Ingen lokal återhämtningshistorik.','Period A: No local recovery history.'):'')+
      (lack(r.b)?empty(c,'Period B: Ingen lokal återhämtningshistorik.','Period B: No local recovery history.'):'')+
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
    return '<div class="pc-comments">'+onPage.slice(s.commentEntryPage*PAGE,(s.commentEntryPage+1)*PAGE).map(x=>'<article><small class="pc-'+x.period+'">'+esc(t(c,'Period','Period')+' '+x.period.toUpperCase()+' · '+date(c,x.date))+'</small><strong>'+esc(x.exerciseName||t(c,'Övning','Exercise'))+'</strong>'+(x.templateName?'<small>'+esc(x.templateName)+'</small>':'')+'<p>'+esc(x.note)+'</p></article>').join('')+'</div>'+
      pagination(subPages,s.commentEntryPage,'entry')+pagination(pages,s.commentPage,'date');
  }
  function compute(c,s,a,b){
    const engine=root.GymloggTrainingPeriods;
    if(!engine?.compare||!a||!b)return null;
    return engine.compare({data:c.data,a,b,phaseAId:s.aId||undefined,phaseBId:s.bId||undefined,exerciseId:s.exerciseId,loadType:s.loadType||null,weight:s.weight===''?null:Number(s.weight),set:s.set==='best'?'best':Number(s.set),reps:s.reps===''?null:Number(s.reps),metric:s.metric,recoveryHistory:c.recoveryHistory||[],now:c.now});
  }
  function build(c,s){
    defaults(c,s);
    const a=resolvePeriod(c,s,'a'),b=resolvePeriod(c,s,'b');
    const fields=(r)=>'<div class="pc-periods">'+periodFields(c,s,'a',a,r?.a)+periodFields(c,s,'b',b,r?.b)+'</div>';
    if(!a||!b)return fields()+empty(c,'Välj giltiga datumintervall.','Choose valid date ranges.');
    const validExercise=(c.data.exercises||[]).some(e=>e.id===s.exerciseId);
    if(!validExercise)s.exerciseId=(c.data.exercises||[])[0]?.id||'';
    const r=compute(c,s,a,b);
    if(!r||!r.a||!r.b)return fields()+empty(c,'Periodjämförelsen kunde inte laddas.','Period comparison could not be loaded.');
    const sum=(x,y)=>'A: '+x+' · B: '+y;
    const rate=(side,field)=>num(c,side[field]);
    const avg=(side)=>value(c,side.bodyweight?.avg,' kg',2);
    const minutes=(side)=>side.cardio?.count?value(c,side.cardio.minutesPerWeek,' '+t(c,'min/vecka','min/week')):'–';
    const countRecovery=side=>side.recovery?.dateCount??0;
    const n=(r.a.comments||[]).length+(r.b.comments||[]).length;
    return fields(r)+
      detail(c,s,'performance',t(c,'Prestanda','Performance'),'',()=>performance(c,s,r),true)+
      detail(c,s,'volume',t(c,'Träningsvolym','Training volume'),sum(rate(r.a,'setRate'),rate(r.b,'setRate'))+' '+t(c,'set/vecka','sets/week'),()=>volume(c,r))+
      detail(c,s,'weight',t(c,'Kroppsvikt','Body weight'),sum(avg(r.a),avg(r.b)),()=>weight(c,r))+
      detail(c,s,'cardio','Cardio',sum(minutes(r.a),minutes(r.b)),()=>cardio(c,r))+
      detail(c,s,'recovery',t(c,'Återhämtning','Recovery'),sum(countRecovery(r.a)+'/'+r.a.days,countRecovery(r.b)+'/'+r.b.days)+' '+t(c,'dagar med data','days with data'),()=>recovery(c,r))+
      (n?detail(c,s,'comments',t(c,'Kommentarer','Comments'),num(c,n,0)+' '+t(c,n===1?'kommentar':'kommentarer',n===1?'comment':'comments'),()=>comments(c,s,r)):'');
  }
  function render(host,ctx){
    if(!host)return;
    let s=states.get(host);
    if(!s){s={aId:'',bId:'',aFrom:'',aTo:'',bFrom:'',bTo:'',exerciseId:'',query:'',set:'best',reps:'',metric:'auto',loadType:'',weight:'',open:new Set(),closed:new Set(),commentPage:0,commentEntryPage:0};states.set(host,s);}
    s.ctx=ctx;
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
        if(f==='exerciseId'){s.loadType='';s.weight='';s.reps='';}
        if(f==='loadType'){s.weight='';s.reps='';}
        if(/^[ab](Id|From|To)$/.test(f)){s.commentPage=0;s.commentEntryPage=0;s.loadType='';s.weight='';s.reps='';}
        s.redraw();
      });
      host.addEventListener('input',ev=>{
        const el=ev.target;if(el.dataset?.pcField!=='query')return;
        s.query=el.value;clearTimeout(s.timer);s.timer=setTimeout(()=>{if(host.isConnected&&host.getClientRects().length)s.redraw(true);},120);
      });
      host.addEventListener('click',ev=>{
        const page=ev.target.closest?.('[data-pc-comment]');if(!page)return;
        const [dimension,delta]=page.dataset.pcComment.split(':');
        if(dimension==='date'){s.commentPage+=Number(delta);s.commentEntryPage=0;}else{s.commentEntryPage+=Number(delta);}s.redraw();
        [...host.querySelectorAll('[data-pc-comment]')].find(x=>x.dataset.pcComment===page.dataset.pcComment&&!x.disabled)?.focus({preventScroll:true});
      });
      // Native details toggle fires asynchronously; avoid rerender loops triggered by
      // freshly inserted open panels, and keep heavy nested sections lazy.
      host.addEventListener('toggle',ev=>{
        const panel=ev.target,key=panel.dataset?.pcPanel;if(!key||!host.contains(panel))return;
        const known=s.open.has(key)||(key==='performance'&&!s.closed.has(key));
        if(panel.open===known)return;
        if(panel.open){s.open.add(key);s.closed.delete(key);}else{s.open.delete(key);s.closed.add(key);}
        s.redraw();
      },true);
    }
    redraw();
  }
  root.GymloggPeriodCompare={render};
})(globalThis);
