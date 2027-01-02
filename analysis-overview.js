/* Gymlogg analysis dashboard: compact factual summaries. Pure, read-only and dependency-free beyond existing analysis modules. */
(function(root,factory){
  'use strict';
  const node=typeof module==='object'&&module.exports;
  const phase1=root.GymloggAnalysis||(node?require('./analysis-engine.js'):null);
  const phase2=root.GymloggPhase2||(node?require('./analysis-phase2-engine.js'):null);
  const volume=root.GymloggPhase2Volume||(node?require('./phase2-volume.js'):null);
  if(!phase1||!phase2||!volume)throw new Error('Gymlogg analysis engines must load before GymloggAnalysisOverview');
  const api=factory(phase1,phase2,volume,root.GymloggI18n);
  if(node)module.exports=api;
  root.GymloggAnalysisOverview=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(A,P,V,I18n){
  'use strict';
  const DAY=86400000,t=I18n?.t||((sv,en)=>sv);
  const array=x=>Array.isArray(x)?x:[],num=x=>typeof x==='number'&&Number.isFinite(x);
  const avg=x=>x.length?x.reduce((n,v)=>n+v,0)/x.length:null;
  const validSet=s=>!!s&&num(s.weight)&&s.weight>=0&&Number.isInteger(s.reps)&&s.reps>0;
  const validRir=n=>num(n)&&n>=0&&n<=10?n:null;
  const validRest=n=>Number.isInteger(n)&&n>=0&&n<=86400?n:null;
  const RECOVERY_FIELDS={sleepMinutes:[1,1440],sleepScore:[0,100],hrv:[1,300],restingHr:[1,250],bodyBattery:[0,100],stress:[0,100],steps:[0,200000]};
  function dayNumber(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
    const stamp=Date.parse(date+'T00:00:00Z');return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date?stamp/DAY:null;
  }
  const dayKey=n=>new Date(n*DAY).toISOString().slice(0,10);
  const dateValid=date=>dayNumber(date)!==null;
  function localToday(){const now=new Date();return `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;}
  function weekOf(today){const d=dayNumber(today),mon=d-((d+3)%7+7)%7;return {from:dayKey(mon),to:dayKey(mon+6),actualThrough:today,days:d-mon+1};}
  function inRange(date,scope){return scope.days>0&&dateValid(date)&&date>=scope.from&&date<=(scope.actualThrough||scope.to);}
  function scopeOf(data,range,week,today,recoveryHistory){
    const mode=range.mode??range.period??range.kind;
    const explicitWeek=range.currentWeek===true||['week','thisWeek','this-week','denna vecka','currentWeek'].includes(mode);
    const inferredWeek=mode==null&&range.from===week.from&&(range.to===week.to||range.to===week.actualThrough);
    const currentWeek=explicitWeek||inferredWeek;
    let from=currentWeek?week.from:dateValid(range.from)?range.from:null;
    const requestedTo=currentWeek?week.to:dateValid(range.to)?range.to:today;
    const to=requestedTo>today?today:requestedTo;
    if(!from){
      for(const rows of [data.workouts,data.bodyWeights,data.cardioEntries,recoveryHistory])for(const entry of array(rows))if(entry&&dateValid(entry.date)&&entry.date<=to&&(!from||entry.date<from))from=entry.date;
      if(!from)from=to;
    }
    const days=from<=to?dayNumber(to)-dayNumber(from)+1:0;
    return {from,to,requestedTo,displayTo:currentWeek?week.to:requestedTo,days,weeks:days/7,currentWeek};
  }
  function rawPoint(workout,set,index,exercise){
    return {exerciseId:workout.exerciseId,date:workout.date,workoutId:workout.id||null,templateId:workout.templateId||null,templateName:workout.templateName||null,
      setIndex:index+1,weight:set.weight,reps:set.reps,rir:validRir(set.rir),restSeconds:validRest(set.restSeconds),loadType:A.effectiveLoadType(workout,exercise),executionSegment:A.executionSegment(exercise,workout.date)};
  }
  function selectedWorkoutIndex(data,today,scope){
    const exercises=new Map(array(data.exercises).filter(e=>e?.id).map(e=>[e.id,e])),history=new Map(),selected=[];
    let i=0;
    for(const workout of array(data.workouts)){
      const order=i++;
      if(!workout||!exercises.has(workout.exerciseId)||!dateValid(workout.date)||workout.date>today||!array(workout.sets).some(validSet))continue;
      const row={workout,order};if(!history.has(workout.exerciseId))history.set(workout.exerciseId,[]);
      history.get(workout.exerciseId).push(row);if(inRange(workout.date,scope))selected.push(row);
    }
    const desc=(a,b)=>b.workout.date.localeCompare(a.workout.date)||b.order-a.order;
    selected.sort(desc);for(const rows of history.values())rows.sort(desc);
    return {exercises,history,selected};
  }
  function nearestComparison(latest,history,exercise,scope){
    if(A.executionSegment(exercise,scope.to)!==latest.executionSegment)return {previous:null,previousInRange:false,changeWeight:null,changeReps:null,change:null,unit:null,changePct:null,metricLabel:null,executionPending:true};
    for(const row of history){
      const w=row.workout;if(w.date>=latest.date||latest.loadType==='unknown'||A.effectiveLoadType(w,exercise)!==latest.loadType||(w.templateId||null)!==latest.templateId)continue;
      const sets=array(w.sets).map((set,index)=>({set,index})).filter(item=>validSet(item.set));
      // Compare same repetitions with the heaviest prior *actual* external set; otherwise same logged load with the highest prior repetitions.
      let choice=null,unit=null;
      if(latest.loadType==='external'){
        choice=sets.filter(x=>x.set.reps===latest.reps).reduce((a,b)=>!a||b.set.weight>a.set.weight?b:a,null);
        if(choice)unit='kg';
      }
      if(!choice){choice=sets.filter(x=>x.set.weight===latest.weight).reduce((a,b)=>!a||b.set.reps>a.set.reps?b:a,null);if(choice)unit='reps';}
      if(!choice)continue;
      const previous=rawPoint(w,choice.set,choice.index,exercise);
      if(!A.areComparable(latest,previous,{sameTemplate:true,exercise}))continue;
      const changeWeight=unit==='kg'?latest.weight-previous.weight:null,changeReps=unit==='reps'?latest.reps-previous.reps:null;
      const baseline=unit==='kg'?previous.weight:previous.reps,change=unit==='kg'?changeWeight:changeReps;
      return {previous,previousInRange:inRange(previous.date,scope),changeWeight,changeReps,change,unit,changePct:baseline>0?change/baseline*100:null,
        metricLabel:unit==='kg'?t('Vikt vid samma repsantal','Weight at the same rep count'):t('Reps vid samma loggade belastning','Reps at the same recorded load')};
    }
    return {previous:null,previousInRange:false,changeWeight:null,changeReps:null,change:null,unit:null,changePct:null,metricLabel:null};
  }
  function progression(index,scope){
    const limit=3,items=[];
    const favorites=[...index.exercises.values()].filter(exercise=>exercise.favorite===true);
    const favoriteCount=favorites.length,mode=favoriteCount?'favorites':'recent';
    function makeItem(exercise,workout){
      const head={exerciseId:exercise.id,exerciseName:exercise.name,muscle:exercise.muscle,favorite:exercise.favorite===true};
      if(!workout)return {...head,latest:null,previous:null,previousInRange:false,changeWeight:null,changeReps:null,change:null,unit:null,changePct:null,metricLabel:null};
      const best=A.bestSetForWorkout(workout,exercise);
      const actualIndex=best?best.setIndex-1:workout.sets.findIndex(validSet);
      if(actualIndex<0)return null;
      const latest=rawPoint(workout,workout.sets[actualIndex],actualIndex,exercise);
      return {...head,latest,...nearestComparison(latest,index.history.get(exercise.id)||[],exercise,scope)};
    }
    if(favoriteCount){
      // Reuse the date-sorted selected index. A favorite's latest log must
      // be in the actual dashboard range, not a future or out-of-period log.
      // Do not calculate comparisons for favorites that will not be shown.
      const latest=new Map();
      for(const {workout} of index.selected){
        if(index.exercises.get(workout.exerciseId).favorite!==true||latest.has(workout.exerciseId))continue;
        latest.set(workout.exerciseId,workout);
        if(latest.size===favoriteCount)break;
      }
      const compareText=(a,b)=>a<b?-1:a>b?1:0;
      favorites.sort((a,b)=>compareText(latest.get(b.id)?.date||'',latest.get(a.id)?.date||'')
        ||compareText(String(a.name||''),String(b.name||''))||compareText(String(a.id),String(b.id)));
      for(const exercise of favorites.slice(0,limit)){
        const item=makeItem(exercise,latest.get(exercise.id));if(item)items.push(item);
      }
    }else{
      // With no favorites, retain the previous recency and uniqueness rules.
      const seen=new Set();
      for(const {workout} of index.selected){
        if(seen.has(workout.exerciseId))continue;seen.add(workout.exerciseId);
        const item=makeItem(index.exercises.get(workout.exerciseId),workout);if(item)items.push(item);
        if(items.length>=limit)break;
      }
    }
    return {items,mode,favoriteCount};
  }
  function setAnalysis(index){
    for(const {workout} of index.selected){
      const one=workout.sets[0],two=workout.sets[1];
      if(!validSet(one)||!validSet(two)||one.weight!==two.weight)continue;
      const exercise=index.exercises.get(workout.exerciseId),first=rawPoint(workout,one,0,exercise),second=rawPoint(workout,two,1,exercise);
      if(first.loadType==='unknown')continue;
      const changeReps=second.reps-first.reps;
      return {latest:{exerciseId:exercise.id,exerciseName:exercise.name,date:workout.date,loadType:first.loadType,first,second,changeReps,changePct:changeReps/first.reps*100}};
    }
    return {latest:null};
  }
  function recordGroup(category){return category==='weight'?'weight':category==='volume'?'volume':category==='e1rm'?'e1rm':category==='repsAtWeight'||category?.startsWith('repsWeight:')?'repsAtWeight':category?.startsWith('rep:')?'repCount':null;}
  function latestRecord(index,today){
    // Calculate exact PR history only for exercises encountered while seeking the newest actual PR.
    // Each relevant exercise is computed at most once; no aggregate records list or historical chart is built.
    const cache=new Map(),priority={weight:0,repsAtWeight:1,repCount:2,volume:3};
    for(const {workout} of index.selected){
      const exercise=index.exercises.get(workout.exerciseId);
      if(!cache.has(exercise.id))cache.set(exercise.id,A.recordEventsByWorkout({exercise,workouts:array(index.history.get(exercise.id)).map(row=>row.workout),now:today}));
      const actual=(cache.get(exercise.id).get(workout.id)||[]).map(event=>({...event,groupKey:recordGroup(event.category||event.key)})).filter(event=>event.date===workout.date&&event.groupKey&&event.groupKey!=='e1rm');
      actual.sort((a,b)=>priority[a.groupKey]-priority[b.groupKey]||String(a.category||a.key).localeCompare(String(b.category||b.key)));
      if(actual.length)return {latest:{...actual[0],exerciseId:exercise.id,exerciseName:exercise.name,muscle:exercise.muscle,estimated:false}};
    }
    return {latest:null};
  }
  function weightSummary(data,scope){
    const byDate=new Map();for(const row of array(data.bodyWeights))if(row&&inRange(row.date,scope)&&num(row.weight)&&row.weight>0)byDate.set(row.date,row.weight);
    const points=[...byDate].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,weight])=>({date,weight,value:weight}));
    const first=points[0]||null,latest=points.at(-1)||null;
    return {count:points.length,first,latest,last:latest,change:points.length>=2?latest.weight-first.weight:null,avg:avg(points.map(p=>p.weight))};
  }
  function cardioSummary(data,scope,week){
    const seen=new Set();let minutes=0,count=0,weekMinutes=0,weekCount=0;
    for(const entry of array(data.cardioEntries)){
      // Only saved actual entries, never a planned session or an estimate.
      if(!entry||!dateValid(entry.date)||!Number.isInteger(entry.durationMinutes)||entry.durationMinutes<1||entry.durationMinutes>1440)continue;
      if(entry.id!=null){if(seen.has(entry.id))continue;seen.add(entry.id);}
      if(inRange(entry.date,scope)){minutes+=entry.durationMinutes;count++;}
      if(inRange(entry.date,week)){weekMinutes+=entry.durationMinutes;weekCount++;}
    }
    const normalized=scope.weeks>0?minutes/scope.weeks:null;
    return {count:scope.days?count:null,minutes:scope.days?minutes:null,minutesPerWeek:scope.currentWeek?minutes:normalized,normalizedMinutesPerWeek:normalized,currentWeek:{...week,minutes:weekMinutes,count:weekCount}};
  }
  function recoverySummary(history,scope){
    const rows=new Map();
    for(const row of array(history))if(row&&inRange(row.date,scope)){
      const values=rows.get(row.date)||{};
      for(const [key,[min,max]] of Object.entries(RECOVERY_FIELDS))if(num(row[key])&&row[key]>=min&&row[key]<=max&&(key!=='steps'||Number.isInteger(row[key])))values[key]=row[key];
      if(Object.keys(values).length)rows.set(row.date,values);
    }
    const latestByMetric={},dates=[...rows].sort((a,b)=>a[0].localeCompare(b[0]));
    for(const key of Object.keys(RECOVERY_FIELDS))latestByMetric[key]=null;
    for(const [date,values] of dates)for(const [key,value] of Object.entries(values))latestByMetric[key]={date,value};
    const latest=dates.length?{date:dates.at(-1)[0],metrics:{...dates.at(-1)[1]}}:null;
    return {latest,metrics:latestByMetric,hrv:latestByMetric.hrv,sleepMinutes:latestByMetric.sleepMinutes,sleepScore:latestByMetric.sleepScore,restingHr:latestByMetric.restingHr,count:dates.length,source:'local'};
  }
  function calculate({data={},range={},now=localToday(),trainingDays,plannedSets,recoveryHistory=[]}={}){
    const today=dateValid(now)?now:localToday(),week=weekOf(today),scope=scopeOf(data,range||{},week,today,recoveryHistory);
    // Existing overview engine performs exact counts/RIR; future requested dates are capped to today's actual observations.
    const base=P.overview({data,from:scope.from,to:scope.to,now:today});
    const overview={...base,...scope,workouts:scope.days?base.workouts:null,sets:scope.days?base.sets:null,
      normalizedWorkoutsPerWeek:scope.days?base.workoutsPerWeek:null,normalizedSetsPerWeek:scope.days?base.setsPerWeek:null,
      workoutsPerWeek:scope.days?(scope.currentWeek?base.workouts:base.workoutsPerWeek):null,
      setsPerWeek:scope.days?(scope.currentWeek?base.sets:base.setsPerWeek):null};
    // Compute only this week's volume buckets. The existing volume engine is the authoritative current schedule/plan; no historic or projected target is generated.
    const current=V.calculate({data,from:week.from,to:week.actualThrough,now:today,trainingDays,plannedSets}).currentWeek;
    const volume={periodSets:overview.sets,setsPerWeek:overview.setsPerWeek,normalizedSetsPerWeek:overview.normalizedSetsPerWeek,currentWeek:{...week,...current}};
    const index=selectedWorkoutIndex(data,today,scope);
    return {range:scope,week,overview,progression:progression(index,scope),volume,setAnalysis:setAnalysis(index),pr:latestRecord(index,today),weight:weightSummary(data,scope),cardio:cardioSummary(data,scope,week),recovery:recoverySummary(recoveryHistory,scope)};
  }
  return Object.freeze({calculate,weekOf});
});
