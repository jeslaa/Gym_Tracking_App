/* Gymlogg phase 2 — pure analysis calculations. No DOM, storage or mutation. */
(function(root,factory){
  'use strict';
  const phase1 = root.GymloggAnalysis || (typeof module==='object'&&module.exports ? require('./analysis-engine.js') : null);
  if (!phase1) throw new Error('GymloggAnalysis must load before GymloggPhase2');
  const api=factory(phase1,root.GymloggI18n);
  if (typeof module==='object'&&module.exports) module.exports=api;
  root.GymloggPhase2=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(A,I18n){
  'use strict';
  const t=I18n?.t || ((sv,en)=>sv), locale=I18n?.locale || 'sv-SE';
  const muscleLabel=I18n?.muscleLabel || (s=>s), regionLabel=I18n?.regionLabel || (s=>s);
  const finite=n=>typeof n==='number'&&Number.isFinite(n);
  const average=values=>values.length?values.reduce((sum,n)=>sum+n,0)/values.length:null;
  const array=value=>Array.isArray(value)?value:[];
  const collator=new Intl.Collator(locale,{numeric:true,sensitivity:'base'});
  const TYPES = new Set(['external','bodyweight','assisted','unknown']);
  const isRepType=type=>type==='bodyweight'||type==='assisted';
  const validRir=rir=>finite(rir)&&rir>=0&&rir<=10?rir:null;
  const validRest=seconds=>Number.isInteger(seconds)&&seconds>=0&&seconds<=86400?seconds:null;
  const validSet=set=>!!set&&finite(set.weight)&&set.weight>=0&&Number.isInteger(set.reps)&&set.reps>0;
  const matchesTemplate=(workout,templateId='all')=>templateId==='all'||(templateId==='none'?!workout.templateId:workout.templateId===templateId);
  function validDate(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
    const stamp=Date.parse(date+'T00:00:00Z');
    return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date;
  }
  function localToday(){
    const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
  }
  function dateIn(date,from,to){return validDate(date)&&(!from||date>=from)&&(!to||date<=to);}
  function inclusiveDays(from,to){return validDate(from)&&validDate(to)&&from<=to?Math.round((Date.parse(to)-Date.parse(from))/86400000)+1:null;}
  function dataArrays(data={}){
    return {exercises:array(data?.exercises),workouts:array(data?.workouts),bodyWeights:array(data?.bodyWeights),templates:array(data?.templates)};
  }
  function ordered(workouts){return workouts.map((w,index)=>({w,index})).sort((a,b)=>a.w.date.localeCompare(b.w.date)||a.index-b.index).map(x=>x.w);}
  function indexed(data){
    const byId=new Map(), byExercise=new Map();
    for(const exercise of data.exercises) if(exercise?.id)byId.set(exercise.id,exercise);
    for(const workout of data.workouts){
      if(!workout||!byId.has(workout.exerciseId)||!validDate(workout.date)||!array(workout.sets).some(validSet))continue;
      if(!byExercise.has(workout.exerciseId))byExercise.set(workout.exerciseId,[]);
      byExercise.get(workout.exerciseId).push(workout);
    }
    for(const [id,workouts] of byExercise)byExercise.set(id,ordered(workouts));
    return {byId,byExercise};
  }
  function range(data,from,to,now){
    now=validDate(now)?now:localToday();
    const end=validDate(to)?to:now;
    let start=validDate(from)?from:null;
    if(!start){
      for(const row of [...data.workouts,...data.bodyWeights])if(validDate(row?.date)&&row.date<=end&&(!start||row.date<start))start=row.date;
      if(!start)start=end;
    }
    const days=inclusiveDays(start,end);
    return {from:start,to:end,days,weeks:days===null?null:days/7};
  }
  function overview({data={},from,to,now,templateId='all'}={}){
    const d=dataArrays(data), span=range(d,from,to,now);
    const days=new Set();let sets=0,rirCount=0,rirSum=0;
    for(const workout of d.workouts){
      if(!workout||!dateIn(workout.date,span.from,span.to)||!matchesTemplate(workout,templateId))continue;
      const valid=array(workout.sets).filter(validSet);
      if(!valid.length)continue;
      days.add(workout.date);sets+=valid.length;
      for(const set of valid){const rir=validRir(set.rir);if(rir!==null){rirCount++;rirSum+=rir;}}
    }
    // One recorded measurement per date, no interpolation or fabricated zeroes.
    const bodyweightByDay=new Map();
    for(const bw of d.bodyWeights)if(bw&&finite(bw.weight)&&bw.weight>0&&dateIn(bw.date,span.from,span.to))bodyweightByDay.set(bw.date,bw.weight);
    const bodyweights=[...bodyweightByDay.values()];
    return {...span,workouts:days.size,sets,workoutsPerWeek:span.weeks>0?days.size/span.weeks:null,
      setsPerWeek:span.weeks>0?sets/span.weeks:null,avgRir:rirCount?rirSum/rirCount:null,rirCount,
      rirCoverage:sets?rirCount/sets:null,bodyweightCount:bodyweights.length,avgBodyweight:average(bodyweights)};
  }
  function normalizeText(value){return String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase(locale).trim();}
  function matchesGroup(exercise,group){
    if(!group||group==='all')return true;
    const wanted=normalizeText(group);
    return wanted===normalizeText(exercise.muscle)||wanted===normalizeText(muscleLabel(exercise.muscle));
  }
  function matchesQuery(exercise,query){
    const wanted=normalizeText(query);if(!wanted)return true;
    const searchable=[exercise.name,exercise.muscle,muscleLabel(exercise.muscle),exercise.muscleRegion,regionLabel(exercise.muscleRegion)].map(normalizeText).join(' ');
    return wanted.split(/\s+/).every(token=>searchable.includes(token));
  }
  function comparable(a,b){
    return A.areComparable(a,b);
  }
  function metricLabel(type){
    if(isRepType(type))return t('Reps vid samma belastning','Reps at the same recorded load');
    return type==='unknown'?t('Belastningstyp saknas','Load type not specified'):t('Prestationsindex (vikt + reps)','Performance index (weight + reps)');
  }
  function pctChange(first,last){
    return comparable(first,last)&&finite(first.value)&&first.value>0&&finite(last.value)?(last.value-first.value)/first.value*100:null;
  }
  // Min/max buckets preserve extremes and endpoints without changing the underlying exact statistics.
  function downsample(points,max=30){
    if(points.length<=max)return points.map(p=>({date:p.date,value:p.value}));
    if(max<3)return points.length?[{date:points[0].date,value:points[0].value}]:[];
    const middle=points.slice(1,-1),n=Math.floor((max-2)/2),out=[points[0]];
    for(let i=0;i<n;i++){
      const start=Math.floor(i*middle.length/n),end=Math.floor((i+1)*middle.length/n);
      if(start>=end)continue;
      let min=start,maxIndex=start;
      for(let j=start+1;j<end;j++){
        if(middle[j].value<middle[min].value)min=j;
        if(middle[j].value>middle[maxIndex].value)maxIndex=j;
      }
      if(min===maxIndex)out.push(middle[min]);
      else out.push(middle[Math.min(min,maxIndex)],middle[Math.max(min,maxIndex)]);
    }
    out.push(points[points.length-1]);return out.map(p=>({date:p.date,value:p.value}));
  }
  function selectedPoint(workout,exercise,set='best',weight=null){
    if(set==='best'||!Number.isInteger(Number(set))||Number(set)<1)return A.bestSetForWorkout(workout,exercise,{weight});
    const index=Number(set),raw=array(workout.sets)[index-1];
    if(!validSet(raw)||(weight!==null&&raw.weight!==weight))return null;
    const loadType=A.effectiveLoadType(workout,exercise),value=A.rawPerformance(raw,loadType);
    return {date:workout.date,exerciseId:workout.exerciseId,weight:raw.weight,reps:raw.reps,rir:validRir(raw.rir),restSeconds:validRest(raw.restSeconds),setIndex:index,exerciseIndex:Number.isInteger(workout.exerciseIndex)&&workout.exerciseIndex>=0?workout.exerciseIndex:null,workoutId:workout.id,templateId:workout.templateId||null,templateName:workout.templateName||null,loadType,executionSegment:A.executionSegment(exercise,workout.date),value,score:value};
  }
  function progressionRows({data={},from,to,now=localToday(),templateId='all',group='all',query='',sort='progress',set='best',sameTemplate=false,includeDisplayPlot=true}={}){
    const d=dataArrays(data),{byExercise}=indexed(d), rows=[];
    const inTemplate=new Set(array(d.templates.find(x=>x?.id===templateId)?.exerciseIds));
    for(const exercise of d.exercises){
      if(!exercise||!exercise.id||!matchesGroup(exercise,group)||!matchesQuery(exercise,query))continue;
      const history=byExercise.get(exercise.id)||[];
      // A template filter includes historical snapshots even if current membership changed, plus current planned exercises.
      if(templateId!=='all'&&!inTemplate.has(exercise.id)&&!history.some(w=>matchesTemplate(w,templateId)))continue;
      const scoped=history.filter(w=>matchesTemplate(w,templateId)&&dateIn(w.date,from,to));
      // Always compare within a historical exercise + template + known
      // load context, even when the visible template filter is All.
      let latest=null;
      for(let i=scoped.length-1;i>=0&&!latest;i--)latest=selectedPoint(scoped[i],exercise,set);
      const loadType=latest?.loadType||'unknown';
      const executionPending=!!latest&&A.executionSegment(exercise,to||localToday())!==latest.executionSegment;
      const ordinalSelected=set!=='best'&&Number.isInteger(Number(set))&&Number(set)>0;
      const comparisonOptions={sameTemplate:true,sameOrdinal:ordinalSelected,exercise};
      const points=[];
      let previous=null,previousRaw=null,previousRawReason=null;
      const eligible=(workout)=>{
        if(!latest||loadType==='unknown')return null;
        const point=selectedPoint(workout,exercise,set,isRepType(loadType)?latest.weight:null);
        return point&&A.areComparable(point,latest,comparisonOptions)?point:null;
      };
      if(latest){
        // A raw prior may explain a skipped comparison, without constructing
        // a result from it. Include the closest earlier log in the requested
        // template filter, even if its context was missing or differed.
        for(let i=history.length-1;i>=0&&!previousRaw;i--){
          const w=history[i];if(w.date>=latest.date||!matchesTemplate(w,templateId))continue;
          previousRaw=selectedPoint(w,exercise,set)||selectedPoint(w,exercise,'best');
          if(previousRaw)previousRawReason=A.comparisonReason(latest,previousRaw,comparisonOptions);
        }
        if(loadType!=='unknown'&&!executionPending){
          for(const workout of scoped){const point=eligible(workout);if(point)points.push(point);}
          previous=points.length>1?points[points.length-2]:null;
          if(!previous&&from){
            for(let i=history.length-1;i>=0&&!previous;i--){
              const w=history[i];if(w.date>=from)continue;
              if(!matchesTemplate(w,templateId))continue;
              previous=eligible(w);
            }
          }
        }
      }
      const previousReason=previous?null:executionPending?'different-execution':latest?.loadType==='unknown'?'unknown-load-type':previousRawReason||'missing';
      const first=points[0]||null;
      // The sparkline reflects the same visible performance chart as the
      // exercise detail, across all logs in the selected template scope.
      // Keep it independent of the strict previous/PR/statistics contract.
      // This remains per-exercise indexed work, never a full-history scan per row.
      const displayPlot=includeDisplayPlot&&latest&&typeof A.progressionChart==='function'
        ? A.progressionChart({exercise,workouts:scoped,filters:{from,to,templateId,set,metric:'performance',loadType:'all'},now})
        : null;
      const displaySeries=displayPlot?.series?.filter(line=>line.points.length).sort((a,b)=>
        a.points.at(-1).date.localeCompare(b.points.at(-1).date)||a.points.at(-1).setIndex-b.points.at(-1).setIndex).at(-1)||null;
      const displayLatest=displaySeries?.points.at(-1)||latest;
      let displayPrevious=null;
      if(displaySeries)for(let i=displaySeries.points.length-2;i>=0;i--){const point=displaySeries.points[i];if(point.date<displayLatest.date){displayPrevious=point;break;}}
      rows.push({exerciseId:exercise.id,name:exercise.name,muscle:exercise.muscle,muscleRegion:exercise.muscleRegion||null,loadType,latest,first,previous,previousRaw,previousRawReason,previousReason,executionPending,
        previousInRange:!!previous&&dateIn(previous.date,from,to),loggedCount:scoped.length,
        changePct:points.length>1?pctChange(first,latest):null,trend:downsample(points),observationCount:points.length,metricLabel:metricLabel(loadType),displayPlot,displayLatest,displayPrevious});
    }
    const byName=(a,b)=>collator.compare(a.name,b.name)||collator.compare(a.exerciseId,b.exerciseId);
    rows.sort((a,b)=>{
      if(sort==='name')return byName(a,b);
      if(sort==='latest'||sort==='date')return (b.latest?.date||'').localeCompare(a.latest?.date||'')||byName(a,b);
      const av=a.changePct,bv=b.changePct;
      if(av===null&&bv!==null)return 1;if(av!==null&&bv===null)return -1;
      return (bv??0)-(av??0)||byName(a,b);
    });
    return rows;
  }
  function setAnalysis({data={},exerciseId,from,to,templateId='all',weight=null,setIndex=2}={}){
    const d=dataArrays(data),exercise=d.exercises.find(item=>item?.id===exerciseId);
    const index=Number.isInteger(Number(setIndex))&&Number(setIndex)>=2?Number(setIndex):2;
    const filtered=exercise?ordered(d.workouts.filter(w=>w?.exerciseId===exercise.id&&dateIn(w.date,from,to)&&matchesTemplate(w,templateId)&&validSet(array(w.sets)[0]))):[];
    const chosenWeight=weight!==null&&weight!==''&&weight!==undefined&&finite(Number(weight))&&Number(weight)>=0?Number(weight):null;
    const latest=filtered.filter(w=>chosenWeight===null||w.sets[0].weight===chosenWeight).at(-1)||null;
    const loadType=latest?A.effectiveLoadType(latest,exercise):null;
    const resolvedWeight=chosenWeight??latest?.sets[0].weight??null;
    const weights=new Set(),setIndexes=new Set();
    for(const workout of filtered){weights.add(workout.sets[0].weight);for(let i=1;i<workout.sets.length;i++)if(validSet(workout.sets[i]))setIndexes.add(i+1);}
    const options={weights:[...weights].sort((a,b)=>a-b),setIndexes:[...setIndexes].sort((a,b)=>a-b)};
    const sets=latest?latest.sets.map((set,i)=>validSet(set)?{
      setIndex:i+1,weight:set.weight,reps:set.reps,rir:validRir(set.rir),restSeconds:validRest(set.restSeconds),
      changePct:i>0&&loadType!=='unknown'&&set.weight===latest.sets[0].weight?(set.reps-latest.sets[0].reps)/latest.sets[0].reps*100:null,
    }:null).filter(Boolean):[];
    // All historical comparisons use the same recorded first-set load and ordinal, never imputed rest or RIR.
    const candidates=loadType==='unknown'||!latest?[]:filtered.filter(w=>A.effectiveLoadType(w,exercise)===loadType&&(w.templateId||null)===(latest.templateId||null)&&w.sets[0].weight===resolvedWeight&&A.executionSegment(exercise,w.date)===A.executionSegment(exercise,latest.date));
    const points=[];let restCount=0,rirCount=0;
    for(const workout of candidates){
      const first=workout.sets[0],set=workout.sets[index-1];
      if(!validSet(set)||set.weight!==first.weight)continue;
      const percentage=(set.reps-first.reps)/first.reps*100, restSeconds=validRest(set.restSeconds),rir=validRir(set.rir);
      if(restSeconds!==null)restCount++;if(rir!==null)rirCount++;
      points.push({date:workout.date,value:percentage,changePct:percentage,weight:set.weight,reps:set.reps,firstReps:first.reps,rir,restSeconds,setIndex:index,loadType,executionSegment:A.executionSegment(exercise,workout.date),exerciseId:workout.exerciseId,templateId:workout.templateId||null,templateName:workout.templateName||null,workoutId:workout.id||null});
    }
    return {exerciseId:exercise?.id||null,exerciseName:exercise?.name||null,
      workout:latest?{id:latest.id,date:latest.date,templateId:latest.templateId||null,templateName:latest.templateName||null,loadType}:null,sets,options,
      history:{setIndex:index,weight:resolvedWeight,loadType,executionSegment:latest?A.executionSegment(exercise,latest.date):'',templateId:latest?.templateId||null,reason:loadType==='unknown'?'unknown-load-type':null,avgChangePct:average(points.map(point=>point.value)),comparisonCount:points.length,totalWorkouts:candidates.length,filteredWorkouts:filtered.length,
        coverage:candidates.length?points.length/candidates.length:null,points,rirCount,restCount}};
  }
  function periodCompare({data={},a={},b={},exerciseId,templateId='all',set='best',now}={}){
    const d=dataArrays(data),exercise=d.exercises.find(item=>item?.id===exerciseId), raw=exercise?ordered(d.workouts.filter(w=>w?.exerciseId===exercise.id&&validDate(w.date)&&matchesTemplate(w,templateId))):[];
    function summarize(period){
      const counts=overview({data,from:period?.from,to:period?.to,now,templateId});
      const points=raw.filter(w=>dateIn(w.date,counts.from,counts.to)).map(w=>selectedPoint(w,exercise,set)).filter(Boolean);
      const representative=points.at(-1)||null;
      return {...counts,representative,first:points[0]||null,representativeCount:points.length};
    }
    const left=summarize(a),right=summarize(b),l=left.representative,r=right.representative,reasonCode=A.comparisonReason(l,r,{sameOrdinal:set!=='best',exercise}),comp=reasonCode===null;
    let reason=null;
    if(!l||!r)reason=t('Saknar jämförbar träningsdata i en period.','Comparable training data is missing from one period.');
    else if(reasonCode==='unknown-load-type')reason=t('Belastningstyp saknas.','Load type not specified.');
    else if(reasonCode==='different-execution')reason=t('Utförandet har ändrats.','Execution changed.');
    else if(reasonCode==='different-template')reason=t('Passmallarna skiljer sig.','The workout templates differ.');
    else if(reasonCode==='different-set')reason=t('Setnumren skiljer sig.','Set ordinals differ.');
    else if(l.loadType!==r.loadType)reason=t('Belastningstyperna skiljer sig.','The load types differ.');
    else if(isRepType(l.loadType)&&l.weight!==r.weight)reason=t('Den loggade belastningen skiljer sig.','The recorded load differs.');
    else if(!finite(l.value)||l.value<=0)reason=t('En procentuell jämförelse saknar utgångsvärde.','A percentage comparison has no valid baseline.');
    return {exerciseId:exercise?.id||null,exerciseName:exercise?.name||null,a:left,b:right,comparison:{comparable:comp,changePct:comp?pctChange(l,r):null,metricLabel:r?metricLabel(r.loadType):null,reason,reasonCode}};
  }
  const categoryGroup=key=>key==='weight'?'weight':key==='volume'?'volume':key==='e1rm'?'e1rm':key?.startsWith('rep:')?'repCount':key==='repsAtWeight'||key?.startsWith('repsWeight:')?'repsAtWeight':null;
  function records({data={},from,to,now}={}){
    const d=dataArrays(data),{byId,byExercise}=indexed(d),events=[],seen=new Set();
    for(const [id,workouts] of byExercise){
      const exercise=byId.get(id);
      // Phase 1 builds record baselines using the full prior history, then this date filter selects strict events.
      const byWorkout=A.recordEventsByWorkout({exercise,workouts,now});
      for(const workoutEvents of byWorkout.values())for(const item of workoutEvents){
        if(!dateIn(item.date,from,to))continue;
        const category=item.category||item.key,groupKey=categoryGroup(category);if(!groupKey)continue;
        const dedupe=JSON.stringify([id,item.date,category,item.loadType]);
        if(seen.has(dedupe))continue;seen.add(dedupe);
        events.push({...item,category,key:category,groupKey,exerciseId:id,exerciseName:exercise.name,muscle:exercise.muscle,estimated:groupKey==='e1rm'});
      }
    }
    const labels={weight:t('Viktrekord','Weight records'),repsAtWeight:t('Reps vid samma vikt','Reps at the same load'),volume:t('Passvolym','Session volume'),e1rm:t('Uppskattat 1RM','Estimated 1RM'),repCount:t('Rekord per repsantal','Rep-count records')};
    const keys=Object.keys(labels),priority=new Map(keys.map((key,i)=>[key,i]));
    events.sort((a,b)=>b.date.localeCompare(a.date)||collator.compare(a.exerciseName,b.exerciseName)||priority.get(a.groupKey)-priority.get(b.groupKey)||collator.compare(a.category,b.category));
    const groups=new Map(keys.map(key=>[key,{key,label:labels[key],count:0,events:[]}]));
    let estimatedCount=0;
    for(const event of events){const group=groups.get(event.groupKey);group.events.push(event);group.count++;if(event.estimated)estimatedCount++;}
    return {events,categories:[...groups.values()],actualCount:events.length-estimatedCount,estimatedCount,totalCount:events.length,workoutCount:new Set(events.map(e=>e.date)).size};
  }
  return Object.freeze({overview,progressionRows,setAnalysis,periodCompare,records,downsample,inclusiveDays});
});
