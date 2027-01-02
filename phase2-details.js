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
    const times=arr.map(p=>Date.parse(p.date)), ta=times[0],tb=times.at(-1), x=(p,i)=>pad+(W-pad*2)*(tb>ta?(Date.parse(p.date)-ta)/(tb-ta):visible.length===1?.5:i/Math.max(1,visible.length-1)), y=p=>H-pad-(H-pad*2)*(hi>lo?(p.value-lo)/(hi-lo):.5);
    const line=visible.map((p,i)=>x(p,i).toFixed(2)+','+y(p).toFixed(2)).join(' ');
    return '<svg class="p2d-chart '+(mini?'p2d-mini':'')+'" viewBox="0 0 '+W+' '+H+'" '+(mini?'aria-hidden="true"':'role="img" aria-label="'+label(c,'Registrerade värden över tid','Recorded values over time')+'"')+'><polyline fill="none" stroke="currentColor" stroke-width="'+(mini?1.7:2)+'" vector-effect="non-scaling-stroke" points="'+line+'"/>'+visible.map((p,i)=>'<circle cx="'+x(p,i).toFixed(2)+'" cy="'+y(p).toFixed(2)+'" r="'+(mini?1.7:3)+'" fill="currentColor" '+(!mini?'data-p2-point="'+inds[i]+'"':'')+'/>').join('')+'</svg>';
  }
  const rawChartLabel=c=>c.t('Loggad vikt (rådata)','Logged weight (raw data)');
  function rawChart(c,display){
    const series=(display?.series||[]).map(line=>({...line,points:line.points.filter(p=>finite(p.value)&&p.date)})).filter(line=>line.points.length);
    if(!series.length)return '';
    // One shared unit/scale, but never a line between different recorded
    // templates, load types or executions. Keep the compact sparkline bounded
    // even for many years of historical contexts; the full analysis shows
    // the complete source data.
    const W=92,H=30,pad=3;
    let lo=Infinity,hi=-Infinity,ta=Infinity,tb=-Infinity;
    for(const line of series)for(const p of line.points){
      lo=Math.min(lo,p.value);hi=Math.max(hi,p.value);
      const time=Date.parse(p.date);ta=Math.min(ta,time);tb=Math.max(tb,time);
    }
    const selected=series.slice().sort((a,b)=>a.points.at(-1).date.localeCompare(b.points.at(-1).date)).slice(-18);
    const budget=Math.max(2,Math.floor(36/selected.length));
    const visible=selected.map(line=>({...line,points:[...new Set(Array.from({length:Math.min(line.points.length,budget)},(_,i)=>Math.round(i*(line.points.length-1)/Math.max(1,Math.min(line.points.length,budget)-1))))].map(i=>line.points[i])}));
    const total=visible.reduce((n,line)=>n+line.points.length,0);
    const truncated=visible.length<series.length||total<display.totalPoints;
    let ordinal=0;
    const x=(p,i)=>pad+(W-pad*2)*(tb>ta?(Date.parse(p.date)-ta)/(tb-ta):total===1?.5:i/Math.max(1,total-1));
    const y=p=>H-pad-(H-pad*2)*(hi>lo?(p.value-lo)/(hi-lo):.5);
    const title=rawChartLabel(c)+(truncated?' · '+c.t('Minigrafen visar ett urval','Mini chart shows a sample'):'');
    return '<svg class="p2d-chart p2d-mini p2d-raw-chart" data-p2-raw-chart viewBox="0 0 '+W+' '+H+'" aria-hidden="true"><title>'+esc(title)+'</title>'+visible.map(line=>{
      const coords=line.points.map(p=>[x(p,ordinal++).toFixed(2),y(p).toFixed(2)]);
      return '<g data-p2-raw-series data-load-type="'+esc(line.loadType)+'" data-template-id="'+esc(line.templateId||'')+'" data-execution-segment="'+esc(line.executionSegment||'')+'">'+
        (coords.length>1?'<polyline fill="none" stroke="#a3a99b" stroke-dasharray="3 3" stroke-width="1.7" vector-effect="non-scaling-stroke" points="'+coords.map(xy=>xy.join(',')).join(' ')+'"/>':'')+
        coords.map(([x,y])=>'<circle cx="'+x+'" cy="'+y+'" r="1.7" fill="#a3a99b"/>').join('')+'</g>';
    }).join('')+'</svg>';
  }
  const progressArrow='<svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg>';
  const shortRaw=(c,p)=>!p?'–':p.loadType==='bodyweight'&&p.weight===0?num(c,p.reps,0)+' reps · '+c.t('KV','BW'):raw(c,p).replace(/ reps$/,'');
  const signed=(c,n)=> (n>0?'+':n<0?'−':'')+num(c,Math.abs(n),2);
  function progressDelta(c,r,compact=false){
    if(!r.previous)return {text:c.t('Ingen jämförelse','No comparison'),tone:''};
    const w=Number((r.latest.weight-r.previous.weight).toFixed(6)),reps=r.latest.reps-r.previous.reps;
    const repText=signed(c,reps)+' '+c.t(Math.abs(reps)===1?'rep':'reps',Math.abs(reps)===1?'rep':'reps');
    let text=w&&reps?signed(c,w)+' kg / '+repText:w?signed(c,w)+' kg'+(compact?'':c.t(' · samma reps',' · same reps')):reps?repText+(compact?'':c.t(' · samma belastning',' · same load')):c.t('Oförändrat','Unchanged');
    const sameRir=finite(r.latest.rir)&&finite(r.previous.rir)&&r.latest.rir===r.previous.rir;
    const tone=sameRir&&w>=0&&reps>=0&&(w>0||reps>0)?'positive':sameRir&&w<=0&&reps<=0&&(w<0||reps<0)?'negative':'';
    return {text,tone};
  }
  function progressTemplate(c,p){
    if(!p?.templateId)return c.t('Utan mall','No template');
    return p.templateName||c.data.templates?.find(x=>x.id===p.templateId)?.name||c.t('Tidigare passmall','Historical template');
  }
  function comparisonReason(c,reason) {
    return ({
      'unknown-load-type':c.t('belastningstyp saknas','load type missing'),
      'different-exercise':c.t('annan övning','different exercise'),
      'different-load-type':c.t('annan belastningstyp','different load type'),
      'different-template':c.t('annan passmall','different template'),
      'different-execution':c.t('utförandet har ändrats','execution changed'),
      'different-set':c.t('setnumret saknas','set number missing'),
      'different-load':c.t('annan belastning','different load')
    })[reason]||c.t('ingen säker match','no safe match');
  }
  function progressDetail(c,r){
    const l=r.latest,p=r.previous,rawPrior=r.previousRaw;
    const fullLink='<button type="button" class="ghost p2d-full-analysis" data-p2-ex="'+esc(r.exerciseId)+'">'+label(c,'Öppna övningsanalys','Open exercise analysis')+'<svg class="phase2-chevron-svg" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M9 6 15 12 9 18"/></svg></button>';
    if(!l)return empty(c,r.loggedCount?'Inget loggat set matchar urvalet.':'Ingen loggning i vald period.',r.loggedCount?'No logged set matches the selection.':'No logs in selected period.')+fullLink;
    const count=r.observationCount;
    const field=(title,x)=>'<div class="p2d-compare-cell"><small class="p2d-compare-label">'+esc(title)+'</small><strong>'+esc(shortRaw(c,x))+'</strong>'+(x?'<small>'+esc(short(c,x.date))+'</small><small>'+esc('Set '+x.setIndex+(finite(x.rir)?' · RIR '+num(c,x.rir):''))+'</small>':'<small>'+label(c,'Ingen säker match','No safe match')+'</small>')+'</div>';
    const d=progressDelta(c,r),rirDiff=p&&finite(l.rir)&&finite(p.rir)&&l.rir!==p.rir;
    const periodTrend=count>1?'<div class="p2d-trend-detail"><div class="p2d-trend-heading"><strong>'+label(c,'Trend i perioden','Trend in period')+'</strong><span>'+num(c,count,0)+' '+label(c,'jämförbara loggningar','comparable logs')+'</span></div><div class="p2d-trend-content"><div><strong>'+esc(shortRaw(c,r.first))+' → '+esc(shortRaw(c,l))+'</strong><small>'+esc(short(c,r.first.date))+' – '+esc(short(c,l.date))+' · '+esc(pct(c,r.changePct))+' '+label(c,['bodyweight','assisted'].includes(r.loadType)?'reps':'index',['bodyweight','assisted'].includes(r.loadType)?'reps':'index')+'</small></div>'+chart(c,r.trend,true)+'</div></div>':empty(c,r.loadType==='unknown'?'Belastningstyp saknas. Ingen jämförbar trend.':'Endast en jämförbar loggning i perioden. Ingen periodtrend.',r.loadType==='unknown'?'Load type unspecified. No comparable trend.':'Only one comparable log in the period. No period trend.');
    const fallbackPlot=r.rawDisplay?'<div class="p2d-trend-detail p2d-raw-detail"><div class="p2d-trend-heading"><strong>'+esc(rawChartLabel(c))+'</strong><span>'+num(c,r.rawDisplay.workoutCount,0)+' '+label(c,'loggningar','logs')+'</span></div><div class="p2d-trend-content"><small>'+label(c,'Faktiskt loggade värden, ingen jämförbar trend.','Actually logged values, no comparable trend.')+'</small>'+rawChart(c,r.rawDisplay)+'</div></div>':count===1?'<div class="p2d-trend-detail"><div class="p2d-trend-content"><small>'+label(c,'Endast en jämförbar loggning i perioden. Ingen periodtrend.','Only one comparable log in the period. No period trend.')+'</small>'+chart(c,r.trend,true)+'</div></div>':'';
    const skipped=!p&&rawPrior&&r.previousRawReason&&r.previousRawReason!=='missing'
      ? '<p class="p2d-context-note p2d-raw-prior">'+esc(short(c,rawPrior.date)+': '+shortRaw(c,rawPrior)+' · '+comparisonReason(c,r.previousRawReason)+'. '+c.t('Historiken finns kvar men jämförs inte automatiskt.','The log remains in History but is not automatically compared.'))+'</p>':'';
    return '<p class="p2d-comparison-context">'+esc(progressTemplate(c,l))+' · '+esc(typeLabel(c,r.loadType))+'</p>'+
      (l.executionSegment?'<p class="p2d-context-note">'+esc(c.t('Samma utförande sedan ','Same execution since ')+date(c,l.executionSegment))+'</p>':'')+
      '<div class="p2d-compare-grid">'+field(c.t('Senast','Latest'),l)+field(c.t('Förra jämförbara','Previous comparable'),p)+'</div>'+
      (p?'<div class="p2d-delta '+d.tone+'">'+esc(d.text)+'</div>'+(!r.previousInRange?'<small class="p2d-context-note">'+label(c,'Föregående loggning ligger utanför vald period.','Previous log is outside the selected period.')+'</small>':'')+(rirDiff?'<small class="p2d-context-note">'+label(c,'Olika RIR:','Different RIR:')+' '+num(c,p.rir)+' → '+num(c,l.rir)+'</small>':''):r.executionPending?'<small class="p2d-context-note">'+label(c,'Ingen loggning sedan utförandet ändrades.','No log since execution changed.')+'</small>':skipped?'':'<small class="p2d-context-note">'+label(c,'Ingen tidigare jämförbar loggning.','No earlier comparable log.')+'</small>')+skipped+(fallbackPlot||(p?periodTrend:''))+fullLink;
  }
  function progressionRow(c,s,r){
    const open=s.expandedProgress===r.exerciseId,d=progressDelta(c,r,true);
    const latest=r.latest;
    const plot=r.rawDisplay?'<small class="p2d-raw-label">'+esc(rawChartLabel(c))+'</small>'+rawChart(c,r.rawDisplay):chart(c,r.trend,true);
    return '<article class="p2d-progress-entry"><button type="button" class="p2d-progress-toggle" data-p2-progress-row="'+esc(r.exerciseId)+'" aria-expanded="'+open+'"><span class="p2d-progress-main"><strong>'+esc(r.name)+'</strong><span>'+esc(latest?shortRaw(c,latest):r.loggedCount?c.t('Inget matchande set','No matching set'):c.t('Inga loggningar','No logs'))+'</span></span><span class="p2d-progress-change '+d.tone+'"><strong>'+esc(latest?d.text:'')+'</strong>'+plot+'</span><span class="p2d-progress-chevron" aria-hidden="true">'+progressArrow+'</span></button><div class="p2d-progress-detail"'+(open?'':' hidden')+'>'+(open?progressDetail(c,r):'')+'</div></article>';
  }
  const NO_LOGS='__no_matching_logs__';
  function progressionGroup(c,s,key,rows){
    const title=key===NO_LOGS?c.t('Utan data i urvalet','Without data in selection'):key?(c.muscleLabel?.(key)||key):c.t('Utan muskelgrupp','No muscle group');
    const expanded=s.openGroups.has(key);
    const pages=Math.max(1,Math.ceil(rows.length/PAGE));
    const page=Math.min(pages-1,Math.max(0,s.groupPages.get(key)||0));
    s.groupPages.set(key,page);
    const nav=pages>1?'<div class="p2d-pager"><button type="button" data-p2-group-page="'+esc(key)+'" data-p2-direction="prev"'+(page===0?' disabled':'')+'>'+label(c,'Föregående','Previous')+'</button><span>'+num(c,page+1,0)+' / '+num(c,pages,0)+'</span><button type="button" data-p2-group-page="'+esc(key)+'" data-p2-direction="next"'+(page>=pages-1?' disabled':'')+'>'+label(c,'Nästa','Next')+'</button></div>':'';
    return '<section class="p2d-group"><button type="button" class="p2d-group-toggle" data-p2-group="'+esc(key)+'" aria-expanded="'+expanded+'"><strong>'+esc(title)+'</strong><span class="p2d-group-count">'+num(c,rows.length,0)+' '+label(c,rows.length===1?'övning':'övningar',rows.length===1?'exercise':'exercises')+'</span><span class="p2d-group-chevron" aria-hidden="true">'+progressArrow+'</span></button>'+(expanded?'<div class="p2d-group-content"><div class="p2d-list">'+rows.slice(page*PAGE,(page+1)*PAGE).map(r=>progressionRow(c,s,r)).join('')+'</div>'+nav+'</div>':'')+'</section>';
  }
  function progress(c,s){
    const collator=new Intl.Collator(c.locale||'sv-SE',{sensitivity:'base'});
    const caption=g=>c.muscleLabel?.(g)||g;
    const groupOrder=['Bröst','Rygg','Ben','Axlar','Biceps','Triceps','Mage','Övrigt',NO_LOGS];
    const order=g=>g===NO_LOGS?100:groupOrder.includes(g)?groupOrder.indexOf(g):groupOrder.length;
    const compareGroup=(a,b)=>order(a)-order(b)||collator.compare(caption(a),caption(b));
    const signature=JSON.stringify([s.template,s.query,s.progressSet,c.range?.from,c.range?.to,c.locale]);
    if(!s.progressCache||s.progressCache.signature!==signature){
      const rows=engine().progressionRows({...rangeArgs(c),templateId:s.template,group:'all',query:s.query,sort:'progress',set:s.progressSet||'best',sameTemplate:true});
      const byGroup=new Map();
      for(const row of rows){const key=row.latest?(row.muscle||''):NO_LOGS;if(!byGroup.has(key))byGroup.set(key,[]);byGroup.get(key).push(row);}
      const maxSet=(c.data.workouts||[]).reduce((n,w)=>Math.min(100,Math.max(n,(w.sets||[]).length)),1);
      s.progressCache={signature,rows,byGroup,maxSet,rowById:new Map(rows.map(r=>[r.exerciseId,r]))};
    }
    const {rows,byGroup,maxSet}=s.progressCache;
    if(!s.openGroups)s.openGroups=new Set();
    if(!s.groupPages)s.groupPages=new Map();
    const autoSignature=s.query.trim()?signature:'';
    if(s.autoSignature!==autoSignature){
      s.autoSignature=autoSignature;
      s.openGroups.clear();
      if(s.query.trim())for(const key of byGroup.keys())s.openGroups.add(key);
      s.groupPages.clear();s.expandedProgress=null;
    }
    const groupKeys=[...byGroup.keys()].sort(compareGroup);
    const available=rows.filter(r=>r.latest).length;
    const periodOptions=[['week',c.t('Denna vecka','This week')],['1',c.t('1 mån','1 mo')],['3',c.t('3 mån','3 mo')],['6',c.t('6 mån','6 mo')],['12',c.t('12 mån','12 mo')],['all',c.t('Alla','All')]];
    if(c.progressPeriod==='custom')periodOptions.push(['custom',c.t('Anpassad','Custom')]);
    const period=c.changeProgressPeriod?select(c,'progressPeriod',c.t('Period','Period'),periodOptions,c.progressPeriod):'';
    const setOptions=[['best',c.t('Bästa set','Best set')],...Array.from({length:Math.max(maxSet,Number(s.progressSet)||1)},(_,i)=>[i+1,'Set '+(i+1)])];
    return '<div class="p2d-progress-filters">'+period+
      select(c,'progressSet',c.t('Seturval','Set selection'),setOptions,s.progressSet||'best')+
      '<label class="p2d-field"><span>'+label(c,'Sök övning','Search exercise')+'</span><input type="search" data-p2-field="query" value="'+esc(s.query)+'" placeholder="'+label(c,'Sök…','Search…')+'"></label>'+
      select(c,'template',c.t('Passmall','Workout template'),templates(c),s.template)+'</div>'+
      '<div class="p2d-progress-count"><span>'+num(c,available,0)+' / '+num(c,rows.length,0)+' '+label(c,'övningar med data','exercises with data')+'</span><button type="button" class="ghost p2d-progress-info" data-p2-progress-info aria-expanded="'+!!s.progressInfo+'">'+label(c,'Så jämförs set','How sets are compared')+'</button></div>'+
      '<p class="p2d-help p2d-progress-help"'+(s.progressInfo?'':' hidden')+'>'+label(c,'Raderna visar ändring mot förra jämförbara loggningen; den kan ligga utanför vald period. Trendens start och slut ligger i perioden. Samma passmall (eller utan mall), registrerad belastningstyp och valt seturval jämförs. Historik utan belastningstyp jämförs inte automatiskt. En grå rådatagraf visar loggad vikt när en jämförbar trend saknas. För kroppsvikt/assistans jämförs reps vid samma belastning. Procent för extern vikt är prestationsindex, inte uppmätt styrka. RIR visas när det loggats och justerar inte värdet.','Rows compare with the previous comparable log, which may be outside the selected period. Trend endpoints lie in the period. Comparisons use the same template (or no template), recorded load type and set selection. Logs without a load type are not compared automatically. A gray raw-data chart shows logged weight when no comparable trend is available. For bodyweight/assistance, reps are compared at the same recorded load. External-load percentages refer to the performance index, not measured strength. RIR is shown when recorded and does not adjust the value.')+'</p>'+
      (rows.length?'<div class="p2d-groups">'+groupKeys.map(key=>progressionGroup(c,s,key,byGroup.get(key))).join('')+'</div>':empty(c));
  }
  function ensureExercise(c,s){const e=exercises(c);if(!e.some(([id])=>id===s.exerciseId))s.exerciseId=e[0]?.[0]||'';return e;}
  function weightOptions(c,s){
    const vals=new Set();for(const w of c.data.workouts||[])if(w.exerciseId===s.exerciseId&&(s.template==='all'||(s.template==='none'?!w.templateId:w.templateId===s.template)))if(finite(w.sets?.[0]?.weight))vals.add(w.sets[0].weight);
    if(s.weight!==''&&!vals.has(Number(s.weight)))s.weight='';
    return [['',c.t('Auto – senaste vikten','Auto – latest weight')],...[...vals].sort((a,b)=>a-b).map(w=>[w,kg(c,w)])];
  }
  // Set comparison uses actual repetition differences, not estimates of strength.
  const setDelta=(c,n)=>signed(c,n)+' '+c.t(Math.abs(n)===1?'rep':'reps',Math.abs(n)===1?'rep':'reps');
  const setArrow=(back=false)=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="'+(back?'M15 6 9 12 15 18':'M9 6 15 12 9 18')+'"/></svg>';
  function setContext(c,p){
    const bits=[];
    if(finite(p?.rir))bits.push('RIR '+num(c,p.rir));
    if(finite(p?.restSeconds))bits.push(c.t('Vila','Rest')+' '+Math.floor(p.restSeconds/60)+':'+String(p.restSeconds%60).padStart(2,'0'));
    return bits.join(' · ');
  }
  function setChart(c,points,index){
    const W=300,H=126,L=31,R=12,T=9,B=18;
    let min=0,max=0;for(const p of points){const n=p.reps-p.firstReps;min=Math.min(min,n);max=Math.max(max,n);}
    const lo=min===max?-1:min,hi=min===max?1:max;
    const first=Date.parse(points[0].date),last=Date.parse(points.at(-1).date);
    const x=(p,i)=>L+(W-L-R)*(last>first?(Date.parse(p.date)-first)/(last-first):points.length===1?.5:i/(points.length-1));
    const y=n=>T+(H-T-B)*(hi-n)/(hi-lo);
    // Keep extremes, endpoints and the selected real log when drawing long histories.
    const sampled=new Set([0,points.length-1,index]);
    if(points.length<=48){for(let i=0;i<points.length;i++)sampled.add(i);}
    else for(let bucket=0;bucket<22;bucket++){
      const start=1+Math.floor(bucket*(points.length-2)/22),end=1+Math.floor((bucket+1)*(points.length-2)/22);
      let low=start,high=start;
      for(let i=start+1;i<end;i++){const n=points[i].reps-points[i].firstReps;if(n<points[low].reps-points[low].firstReps)low=i;if(n>points[high].reps-points[high].firstReps)high=i;}
      sampled.add(low);sampled.add(high);
    }
    const inds=[...sampled].sort((a,b)=>a-b);
    const coords=i=>[x(points[i],i),y(points[i].reps-points[i].firstReps)];
    const ticks=[...new Set([lo,0,hi])].sort((a,b)=>b-a);
    const selected=coords(index);
    return '<svg class="p2d-set-chart" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+label(c,'Repskillnad över tid, noll är samma antal reps som set 1.','Rep difference over time; zero means the same reps as set 1.')+'">'+
      ticks.map(n=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(n)+'" y2="'+y(n)+'" class="'+(n===0?'p2d-set-zero':'p2d-set-grid')+'"/><text x="'+(L-6)+'" y="'+(y(n)+3.5)+'" text-anchor="end">'+esc(signed(c,n))+'</text>').join('')+
      '<polyline class="p2d-set-trace" points="'+inds.map(i=>coords(i).join(',')).join(' ')+'"/>'+
      '<line class="p2d-set-marker" x1="'+selected[0]+'" x2="'+selected[0]+'" y1="'+T+'" y2="'+(H-B)+'"/>'+
      inds.map(i=>'<circle data-p2-set-point="'+i+'" cx="'+coords(i)[0]+'" cy="'+coords(i)[1]+'" r="'+(i===index?5:3)+'" class="'+(i===index?'is-selected':'')+'"/>').join('')+
      '</svg>';
  }
  function setPoint(c,s){
    const p=s.chartPoints[s.point], w=s.setWorkouts.get(p.workoutId),context=setContext(c,p);
    const firstContext=w&&setContext(c,w.sets?.[0]);
    const safeTemplate=w?progressTemplate(c,w):c.t('Mall ej tillgänglig','Template unavailable');
    return '<div class="p2d-set-date"><small>'+esc(date(c,p.date))+' · '+esc(safeTemplate)+'</small><small>'+num(c,s.point+1,0)+' / '+num(c,s.chartPoints.length,0)+'</small></div>'+
      '<div class="p2d-set-point-values"><strong>'+esc(num(c,p.firstReps,0)+' → '+num(c,p.reps,0)+' reps')+'</strong><strong>'+esc(setDelta(c,p.reps-p.firstReps))+' <small>('+esc(pct(c,p.value))+')</small></strong></div>'+
      '<small>'+esc(kg(c,p.weight)+(p.loadType==='assisted'?' '+c.t('assistans','assistance'):p.loadType==='bodyweight'?' '+c.t('extra','added'):''))+'</small>'+
      ((firstContext||context)?'<small>'+esc([firstContext?'Set 1: '+firstContext:'',context?'Set '+p.setIndex+': '+context:''].filter(Boolean).join(' · '))+'</small>':'');
  }
  function updateSetPoint(host,s,index){
    s.point=Math.max(0,Math.min(s.chartPoints.length-1,index));
    host.querySelector('.p2d-set-plot').innerHTML=setChart(s.ctx,s.chartPoints,s.point);
    host.querySelector('.p2d-set-point').innerHTML=setPoint(s.ctx,s);
    host.querySelector('[data-p2-set-nav="prev"]').disabled=s.point===0;
    host.querySelector('[data-p2-set-nav="next"]').disabled=s.point===s.chartPoints.length-1;
  }
  function setDetail(c,s){
    const e=ensureExercise(c,s),weights=weightOptions(c,s);if(!e.length)return empty(c,'Lägg till en övning för att analysera set.','Add an exercise to analyse sets.');
    const result=engine().setAnalysis({...rangeArgs(c),exerciseId:s.exerciseId,templateId:s.template,weight:s.weight===''?null:Number(s.weight),setIndex:Number(s.setIndex)});
    const sets=result.sets||[], hist=result.history||{},w=result.workout, base=sets.find(r=>r.setIndex===1);
    s.chartPoints=hist.points||[];s.point=Math.max(0,Math.min(s.chartPoints.length-1,s.point??s.chartPoints.length-1));
    s.setWorkouts=new Map((c.data.workouts||[]).filter(w=>w.exerciseId===s.exerciseId&&w.id).map(w=>[w.id,w]));
    const maxSet=(c.data.workouts||[]).reduce((n,w)=>w.exerciseId===s.exerciseId?Math.min(100,Math.max(n,(w.sets||[]).length)):n,2);
    const templateOptions=templates(c),filterSummary=(templateOptions.find(([v])=>v===s.template)?.[1]||c.t('Alla mallar','All templates'))+' · '+(weights.find(([v])=>String(v)===String(s.weight))?.[1]||'');
    const historyWeight=finite(hist.weight)?kg(c,hist.weight)+' · '+typeLabel(c,hist.loadType):'';
    const avg=s.chartPoints.length?s.chartPoints.reduce((sum,p)=>sum+p.reps-p.firstReps,0)/s.chartPoints.length:null;
    const avgText=avg===null?'–':(avg<0?'−':avg>0?'+':'')+num(c,Math.abs(avg),1)+' reps';
    const info='<button type="button" class="ghost p2d-set-info" data-p2-set-info aria-label="'+label(c,'Så jämförs set','How sets are compared')+'" aria-expanded="'+!!s.setInfo+'">i</button>';
    return '<div class="p2d-set-filters">'+select(c,'exerciseId',c.t('Övning','Exercise'),e,s.exerciseId)+
      '<button type="button" class="ghost p2d-set-filter-toggle" data-p2-set-filters aria-expanded="'+!!s.setFilters+'"><span><strong>'+label(c,'Filter','Filters')+'</strong><small>'+esc(filterSummary)+'</small></span>'+progressArrow+'</button>'+
      '<div class="p2d-set-filter-body"'+(s.setFilters?'':' hidden')+'>'+select(c,'template',c.t('Passmall','Workout template'),templateOptions,s.template)+select(c,'weight',c.t('Exakt vikt i set 1','Exact weight in set 1'),weights,s.weight)+'</div></div>'+
      '<section class="p2d-set-panel"><div class="p2d-set-heading"><h4>'+label(c,'Senaste loggning','Latest log')+'</h4>'+info+'</div>'+
      '<p class="p2d-help p2d-set-method"'+(s.setInfo?'':' hidden')+'>'+label(c,'Repskillnad mot set 1 vid exakt samma registrerade vikt. Historiken matchar även utförande, belastningstyp och valt setnummer. RIR och vilotid är kontext, inte justeringar. Olika passmallar kan innebära olika träningsupplägg.','Rep difference from set 1 at the exact same recorded weight. History also matches execution, load type and selected set number. RIR and rest are context, not adjustments. Different templates may have different training protocols.')+'</p>'+
      (w?'<p class="p2d-set-meta">'+esc(date(c,w.date)+' · '+progressTemplate(c,w)+' · '+typeLabel(c,w.loadType))+'</p>'+
      '<table class="p2d-set-table"><thead><tr><th>Set</th><th>'+label(c,'Vikt × reps','Weight × reps')+'</th><th>'+label(c,'Mot set 1','Vs set 1')+'</th></tr></thead><tbody>'+
      sets.map(r=>{const context=setContext(c,r),delta=r.setIndex===1?c.t('Utgångspunkt','Baseline'):finite(r.changePct)&&base?setDelta(c,r.reps-base.reps):c.t('Annan vikt','Different weight');return '<tr><th scope="row">Set '+num(c,r.setIndex,0)+'</th><td><strong>'+esc(shortRaw(c,{...r,loadType:w.loadType}))+'</strong>'+(context?'<small>'+esc(context)+'</small>':'')+'</td><td>'+esc(delta)+'</td></tr>';}).join('')+'</tbody></table>':empty(c))+'</section>'+
      '<section class="p2d-set-panel"><h4>'+label(c,'Historisk jämförelse','Historical comparison')+'</h4>'+
      select(c,'setIndex',c.t('Jämför set','Compare sets'),Array.from({length:maxSet-1},(_,i)=>[i+2,'Set '+(i+2)+c.t(' mot set 1',' vs set 1')]),s.setIndex)+
      (historyWeight?'<p class="p2d-set-meta">'+esc(historyWeight+' · '+(templateOptions.find(([v])=>v===s.template)?.[1]||''))+'</p>':'')+
      (hist.executionSegment?'<p class="p2d-set-meta">'+esc(c.t('Samma utförande sedan ','Same execution since ')+date(c,hist.executionSegment))+'</p>':'')+
      '<div class="p2d-set-summary"><div><small>'+label(c,'Snitt mot set 1','Average vs set 1')+'</small><strong>'+esc(avgText)+'</strong><small>'+esc(pct(c,hist.avgChangePct))+'</small></div><div><small>'+label(c,'Jämförbara loggningar','Comparable logs')+'</small><strong>'+num(c,hist.comparisonCount,0)+' / '+num(c,hist.totalWorkouts,0)+'</strong><small>'+label(c,'Vid vald vikt och typ','At selected load and type')+'</small></div></div>'+
      (s.chartPoints.length?'<div class="p2d-set-plot">'+setChart(c,s.chartPoints,s.point)+'</div><div class="p2d-set-chart-labels"><span>'+esc(date(c,s.chartPoints[0].date))+'</span><span>'+esc(date(c,s.chartPoints.at(-1).date))+'</span></div>'+
      '<div class="p2d-set-inspector"><div class="p2d-set-point" aria-live="polite">'+setPoint(c,s)+'</div><div class="p2d-set-nav"><button type="button" class="ghost" data-p2-set-nav="prev" aria-label="'+label(c,'Föregående loggning','Previous log')+'"'+(s.point===0?' disabled':'')+'>'+setArrow(true)+'</button><button type="button" class="ghost" data-p2-set-nav="next" aria-label="'+label(c,'Nästa loggning','Next log')+'"'+(s.point===s.chartPoints.length-1?' disabled':'')+'>'+setArrow()+'</button></div></div>':empty(c,'Inga jämförbara set än.','No comparable sets yet.'))+'</section>';
  }
  function pointText(c,p){return p?esc(date(c,p.date)+' · '+kg(c,p.weight)+' · '+num(c,p.firstReps,0)+' → '+num(c,p.reps,0)+' reps · '+pct(c,p.value)):'–';}
  function prDetail(c,s){
    const r=engine().records(rangeArgs(c));const all=r.events||[],items=all.filter(x=>s.prType==='all'||(s.prType==='estimated'?x.estimated:!x.estimated));const p=pager(c,s,items.length);
    return '<p class="p2d-help">'+label(c,'Personliga rekord är förbättringar mot tidigare loggningar med samma utförande. Uppskattat 1RM är en beräkning, inte ett utfört maxlyft.','Personal records are improvements over earlier logs with the same execution. Estimated 1RM is calculated, not an actual max lift.')+'</p><div class="p2d-metrics">'+metric(c,c.t('Faktiska rekord','Actual records'),num(c,r.actualCount,0))+metric(c,c.t('Uppskattade rekord','Estimated records'),num(c,r.estimatedCount,0))+'</div>'+
      select(c,'prType',c.t('Visa rekord','Show records'),[['all',c.t('Alla','All')],['actual',c.t('Faktiska','Actual')],['estimated',c.t('Uppskattade','Estimated')]],s.prType)+
      (items.length?'<div class="p2d-list">'+items.slice(s.page*PAGE,(s.page+1)*PAGE).map(x=>'<button type="button" class="p2d-exercise" data-p2-ex="'+esc(x.exerciseId)+'"><span class="p2d-line"><strong>'+esc(x.exerciseName)+'</strong><small>'+esc(short(c,x.date))+'</small></span><span class="p2d-line"><span>'+esc(x.label||x.category)+'</span><strong>'+esc(prValue(c,x))+'</strong></span><small>'+esc((x.estimated?c.t('Uppskattat','Estimated'):c.t('Faktiskt loggat','Actually logged'))+(x.executionSegment?' · '+c.t('Utförande sedan ','Execution since ')+date(c,x.executionSegment):''))+'</small><span class="p2d-row-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg></span></button>').join('')+'</div>':empty(c,'Inga nya rekord under perioden.','No new records in this period.'))+p;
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
      '<p class="p2d-help">'+label(c,'Förändringen avser A → B. Saknas jämförbart utförande, belastning eller loggning visas inget procenttal.','Change is A → B. If comparable execution, load or logs are missing, no percentage is shown.')+'</p>';
  }
  const builders={progress,sets:setDetail,pr:prDetail,compare};
  function render(key,host,ctx){
    if(key==='compare'&&host&&root.GymloggPeriodCompare){root.GymloggPeriodCompare.render(host,ctx);return;}
    if(!host||!builders[key])return;
    let s=states.get(host);if(!s||s.key!==key){s={key,page:0,template:'all',group:'all',query:'',sort:'progress',exerciseId:'',weight:'',setIndex:'2',prType:'all',compareSet:'best',point:null};states.set(host,s);}
    if(key==='progress'&&ctx.progressFilters){
      if(s.progressFilterOwner!==ctx.progressFilterOwner){
        s.query='';s.openGroups?.clear();s.groupPages?.clear();s.expandedProgress=null;s.autoSignature=undefined;
      }
      s.progressFilterOwner=ctx.progressFilterOwner;
      s.template=ctx.progressFilters.templateId;s.progressSet=ctx.progressFilters.set;
    }
    if(key==='sets'&&s.ctx&&(s.ctx.range?.from!==ctx.range?.from||s.ctx.range?.to!==ctx.range?.to))s.point=null;
    s.ctx=ctx;
    if(key==='progress')s.progressCache=null;
    const rerender=()=>{
      if(!engine()){host.innerHTML=empty(s.ctx,'Analysen kunde inte laddas.','Analysis could not be loaded.');return;}
      const active=host.contains(document.activeElement)?document.activeElement:null,field=active?.dataset?.p2Field,ss=active?.selectionStart,se=active?.selectionEnd;
      host.innerHTML='<div class="p2d">'+builders[s.key](s.ctx,s)+'</div>';
      if(field){const fresh=[...host.querySelectorAll('[data-p2-field]')].find(x=>x.dataset.p2Field===field);if(fresh&&active?.type==='search'){fresh.focus({preventScroll:true});try{fresh.setSelectionRange(ss,se);}catch(_){}}}
    };
    if(!s.bound){s.bound=true;
      host.addEventListener('change',ev=>{const state=states.get(host),el=ev.target,f=el.dataset?.p2Field;if(!f||f==='query'||f==='point')return;if(f==='progressPeriod'){state.expandedProgress=null;state.groupPages?.clear();state.ctx.changeProgressPeriod?.(el.value);return;}state[f]=el.value;state.page=0;if(state.key==='progress'){state.groupPages?.clear();state.expandedProgress=null;
        if(f==='template'||f==='progressSet'){
          const prefs=state.ctx.rememberProgressFilters?.({templateId:state.template,set:state.progressSet==='best'?'best':Number(state.progressSet)});
          if(prefs){state.template=prefs.templateId;state.progressSet=prefs.set;}
        }
      }if(f==='exerciseId'){state.weight='';state.setIndex='2';state.compareSet='best';}state.point=null;state.rerender();});
      host.addEventListener('input',ev=>{const state=states.get(host),el=ev.target,f=el.dataset?.p2Field;if(f==='query'){state.query=el.value;state.page=0;clearTimeout(state.timer);state.timer=setTimeout(()=>{if(host.isConnected&&host.getClientRects().length)state.rerender();},150);}if(f==='point'){state.point=Number(el.value);const p=host.querySelector('.p2d-point');if(p)p.innerHTML=pointText(state.ctx,state.chartPoints[state.point]);}});
      host.addEventListener('click',ev=>{const state=states.get(host),group=ev.target.closest?.('[data-p2-group]'),groupPage=ev.target.closest?.('[data-p2-group-page]');
        if(state.key==='sets'){
          const filter=ev.target.closest?.('[data-p2-set-filters]'),info=ev.target.closest?.('[data-p2-set-info]'),nav=ev.target.closest?.('[data-p2-set-nav]'),point=ev.target.closest?.('[data-p2-set-point]');
          if(filter){state.setFilters=!state.setFilters;filter.setAttribute('aria-expanded',String(state.setFilters));host.querySelector('.p2d-set-filter-body').hidden=!state.setFilters;return;}
          if(info){state.setInfo=!state.setInfo;info.setAttribute('aria-expanded',String(state.setInfo));host.querySelector('.p2d-set-method').hidden=!state.setInfo;return;}
          if(nav){updateSetPoint(host,state,state.point+(nav.dataset.p2SetNav==='prev'?-1:1));return;}
          if(point){updateSetPoint(host,state,Number(point.dataset.p2SetPoint));return;}
          const plot=ev.target.closest?.('.p2d-set-chart');
          if(plot){
            // The whole chart is tappable, not just its small visual markers.
            let closest=null,distance=Infinity;
            for(const dot of plot.querySelectorAll('[data-p2-set-point]')){
              const r=dot.getBoundingClientRect(),d=Math.hypot(ev.clientX-r.left-r.width/2,ev.clientY-r.top-r.height/2);
              if(d<distance){distance=d;closest=dot;}
            }
            if(closest)updateSetPoint(host,state,Number(closest.dataset.p2SetPoint));
            return;
          }
        }
        if(state.key==='progress'){
          const info=ev.target.closest?.('[data-p2-progress-info]');
          if(info){state.progressInfo=!state.progressInfo;info.setAttribute('aria-expanded',String(state.progressInfo));host.querySelector('.p2d-progress-help').hidden=!state.progressInfo;return;}
          const row=ev.target.closest?.('[data-p2-progress-row]');
          if(row){
            const id=row.dataset.p2ProgressRow,expanded=state.expandedProgress===id;
            for(const other of host.querySelectorAll('[data-p2-progress-row][aria-expanded="true"]')){
              other.setAttribute('aria-expanded','false');
              const panel=other.nextElementSibling;panel.hidden=true;panel.replaceChildren();
            }
            state.expandedProgress=expanded?null:id;
            if(!expanded){
              const data=state.progressCache?.rowById.get(id);
              if(data){
                row.setAttribute('aria-expanded','true');
                const panel=row.nextElementSibling;panel.innerHTML=progressDetail(state.ctx,data);panel.hidden=false;
                const rect=row.getBoundingClientRect();if(rect.top<0||rect.bottom>window.innerHeight-80)row.scrollIntoView({block:'nearest'});
              }
            }
            return;
          }
        }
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
