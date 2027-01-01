/* Gymlogg period comparison — read-only, deterministic and independent of UI/storage. */
(function(root,factory){
  'use strict';
  const phase1=root.GymloggAnalysis||(typeof module==='object'&&module.exports?require('./analysis-engine.js'):null);
  if(!phase1)throw new Error('GymloggAnalysis must load before GymloggTrainingPeriods');
  const api=factory(phase1,root.GymloggI18n);
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.GymloggTrainingPeriods=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(A,I18n){
  'use strict';
  const t=I18n?.t||((sv,en)=>sv),locale=I18n?.locale||'sv-SE';
  const collator=new Intl.Collator(locale,{numeric:true,sensitivity:'base'});
  const array=x=>Array.isArray(x)?x:[],num=x=>typeof x==='number'&&Number.isFinite(x);
  const average=x=>x.length?x.reduce((n,v)=>n+v,0)/x.length:null;
  const unique=x=>[...new Set(x)],typeIsReps=x=>x==='bodyweight'||x==='assisted';
  const TYPES=['external','bodyweight','assisted','unknown'];
  const MUSCLES=['Bröst','Rygg','Ben','Axlar','Biceps','Triceps','Mage','Övrigt'];
  const ACTIVITIES=['treadmill_walk','treadmill_run','bike','stair_climber','elliptical','rower','outdoor_walk','outdoor_run','other'];
  const CARDIO_FIELDS={speedKmh:[0,100],inclinePercent:[-30,100],level:[0,1000],distanceKm:[0,1000]};
  const RECOVERY_FIELDS=['sleepMinutes','sleepScore','hrv','restingHr','bodyBattery','stress','steps'];
  const validSet=s=>!!s&&num(s.weight)&&s.weight>=0&&Number.isInteger(s.reps)&&s.reps>0;
  const validRir=n=>num(n)&&n>=0&&n<=10?n:null;
  function validDate(date){
    if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return false;
    const stamp=Date.parse(date+'T00:00:00Z');return Number.isFinite(stamp)&&new Date(stamp).toISOString().slice(0,10)===date;
  }
  function localToday(){const n=new Date();return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,'0')}-${String(n.getDate()).padStart(2,'0')}`;}
  function inclusiveDays(from,to){return validDate(from)&&validDate(to)&&from<=to?Math.round((Date.parse(to)-Date.parse(from))/86400000)+1:0;}
  function effectiveSpan(phase,now){
    const start=phase?.startDate??phase?.from??null, end=phase?.endDate??phase?.to??null;
    const valid=validDate(start)&&(end==null||(validDate(end)&&end>=start));
    const plannedEndDate=validDate(end)?end:null;
    const to=valid?(plannedEndDate&&plannedEndDate<now?plannedEndDate:now):null;
    const from=valid?start:null,days=valid?inclusiveDays(from,to):0;
    return {from,to,days,weeks:days/7,valid,future:valid&&from>now,ongoing:valid&&!end,plannedEndDate,startDate:from,endDate:plannedEndDate};
  }
  function inSpan(date,span){return span.days>0&&validDate(date)&&date>=span.from&&date<=span.to;}
  function resolvePhase(value,byId){
    if(typeof value==='string')return byId.get(value)||null;
    return value&&typeof value==='object'?value:null;
  }
  function emptyMetric(){return {avg:null,total:null,count:0};}
  function metric(values){return values.length?{avg:average(values),total:values.reduce((n,x)=>n+x,0),count:values.length}:emptyMetric();}
  function dateSummary(values){
    const dates=new Map();for(const item of values)if(item&&validDate(item.date)&&num(item.weight)&&item.weight>0)dates.set(item.date,item.weight);
    const points=[...dates].sort((a,b)=>a[0].localeCompare(b[0])).map(([date,weight])=>({date,weight,value:weight}));
    const first=points[0]||null,last=points.at(-1)||null;
    return {count:points.length,avg:average(points.map(x=>x.weight)),first,last,change:first&&last&&points.length>=2?last.weight-first.weight:null,points};
  }
  function cardioSummary(rows,span){
    const groups=new Map(),seen=new Set();let minutes=0,count=0;
    for(const entry of rows){
      if(!entry||!inSpan(entry.date,span)||!ACTIVITIES.includes(entry.activity)||!Number.isInteger(entry.durationMinutes)||entry.durationMinutes<1||entry.durationMinutes>1440)continue;
      if(entry.id!=null){if(seen.has(entry.id))continue;seen.add(entry.id);}
      const customName=entry.activity==='other'&&typeof entry.customName==='string'&&entry.customName.trim()?entry.customName.trim():null;
      const key=customName?`other:${customName}`:entry.activity;
      if(!groups.has(key))groups.set(key,{key,activity:entry.activity,customName,count:0,minutes:0,fields:Object.fromEntries(Object.keys(CARDIO_FIELDS).map(k=>[k,[]]))});
      const g=groups.get(key);g.count++;g.minutes+=entry.durationMinutes;minutes+=entry.durationMinutes;count++;
      for(const [k,[min,max]] of Object.entries(CARDIO_FIELDS))if(num(entry[k])&&entry[k]>=min&&entry[k]<=max)g.fields[k].push(entry[k]);
    }
    const activities=[...groups.values()].sort((a,b)=>ACTIVITIES.indexOf(a.activity)-ACTIVITIES.indexOf(b.activity)||collator.compare(a.customName||'',b.customName||''));
    return {count,minutes,minutesPerWeek:span.weeks>0?minutes/span.weeks:null,activities:activities.map(g=>({key:g.key,activity:g.activity,customName:g.customName,count:g.count,minutes:g.minutes,minutesPerWeek:span.weeks>0?g.minutes/span.weeks:null,...Object.fromEntries(Object.entries(g.fields).map(([k,values])=>[k,metric(values)]))}))};
  }
  function recoverySummary(history,span){
    // Merge real measurements by calendar date, independently per metric. Missing values never replace an existing value.
    const byDate=new Map();for(const row of array(history))if(row&&inSpan(row.date,span)){
      const previous=byDate.get(row.date)||{};
      for(const key of RECOVERY_FIELDS)if(num(row[key])&&row[key]>=0)previous[key]=row[key];
      if(Object.keys(previous).length)byDate.set(row.date,previous);
    }
    const metrics={};
    for(const key of RECOVERY_FIELDS){const values=[...byDate.values()].map(row=>row[key]).filter(num);metrics[key]={avg:average(values),count:values.length,coverage:span.days?values.length/span.days:null};}
    return {source:'local',dateCount:byDate.size,metrics};
  }
  function phaseSummary({data,phase,span,exerciseById,recoveryHistory}){
    const workoutDays=new Set(),muscleMap=new Map(MUSCLES.map(group=>[group,{group,sets:0,rate:null,legacySets:0}]));
    let sets=0,rirCount=0,rirSum=0,unknownMuscleSets=0;const comments=[];
    for(const workout of array(data.workouts)){
      if(!workout||!inSpan(workout.date,span))continue;
      const valid=array(workout.sets).filter(validSet);if(!valid.length)continue;
      workoutDays.add(workout.date);sets+=valid.length;
      for(const set of valid){const rir=validRir(set.rir);if(rir!==null){rirCount++;rirSum+=rir;}}
      const exercise=exerciseById.get(workout.exerciseId),snapshot=MUSCLES.includes(workout.primaryMuscle);
      const group=snapshot?workout.primaryMuscle:MUSCLES.includes(exercise?.muscle)?exercise.muscle:null;
      if(group){const bucket=muscleMap.get(group);bucket.sets+=valid.length;if(!snapshot)bucket.legacySets+=valid.length;}
      else unknownMuscleSets+=valid.length;
      if(typeof workout.note==='string'&&workout.note.trim())comments.push({date:workout.date,workoutId:workout.id||null,exerciseId:workout.exerciseId||null,exerciseName:exercise?.name||null,templateId:workout.templateId||null,templateName:workout.templateName||null,note:workout.note});
    }
    comments.sort((a,b)=>b.date.localeCompare(a.date)||collator.compare(a.exerciseName||'',b.exerciseName||'')||collator.compare(a.workoutId||'',b.workoutId||''));
    const muscle=Array.from(muscleMap.values());for(const bucket of muscle){bucket.rate=span.weeks>0?bucket.sets/span.weeks:null;if(!span.days){bucket.sets=null;bucket.legacySets=null;}}
    const phaseCopy=phase?{id:phase.id||null,name:phase.name||null,startDate:span.startDate,endDate:span.plannedEndDate,description:typeof phase.description==='string'?phase.description:null}:null;
    const cardio=cardioSummary(array(data.cardioEntries),span);if(!span.days){cardio.minutes=null;cardio.count=null;}
    return {phase:phaseCopy,id:phaseCopy?.id||null,name:phaseCopy?.name||null,...span,workouts:span.days?workoutDays.size:null,workoutRate:span.weeks>0?workoutDays.size/span.weeks:null,sets:span.days?sets:null,setRate:span.weeks>0?sets/span.weeks:null,
      muscles:muscle,unknownMuscleSets:span.days?unknownMuscleSets:null,avgRir:rirCount?rirSum/rirCount:null,rirCount,rirCoverage:sets?rirCount/sets:null,
      bodyweight:dateSummary(array(data.bodyWeights).filter(row=>row&&inSpan(row.date,span))),cardio,recovery:recoverySummary(recoveryHistory,span),comments};
  }
  function numericChoice(value,min,integer=false){
    if(value===null||value===undefined||value===''||typeof value==='boolean')return null;
    const n=Number(value);return num(n)&&n>=min&&(!integer||Number.isInteger(n))?n:null;
  }
  function pointOf(workout,set,index,exercise){
    const loadType=A.effectiveLoadType(workout,exercise);
    return {date:workout.date,exerciseId:workout.exerciseId,weight:set.weight,reps:set.reps,rir:validRir(set.rir),restSeconds:Number.isInteger(set.restSeconds)&&set.restSeconds>=0&&set.restSeconds<=86400?set.restSeconds:null,setIndex:index+1,exerciseIndex:Number.isInteger(workout.exerciseIndex)&&workout.exerciseIndex>=0?workout.exerciseIndex:null,workoutId:workout.id||null,templateId:workout.templateId||null,templateName:workout.templateName||null,loadType,executionSegment:A.executionSegment(exercise,workout.date),value:A.rawPerformance(set,loadType)};
  }
  function validPoints(workouts,exercise,ordinal){
    const out=[];for(const workout of workouts){
      const entries=ordinal==='best'?array(workout.sets).map((set,index)=>({set,index})): [{set:array(workout.sets)[ordinal-1],index:ordinal-1}];
      const points=entries.filter(item=>validSet(item.set)).map(item=>pointOf(workout,item.set,item.index,exercise));
      if(points.length)out.push({workout,points});
    }return out;
  }
  function allPoints(series){return series.flatMap(entry=>entry.points);}
  function latestCommon(a,b,property){
    // Prefer a value genuinely present in both periods. If none is shared, use the most recently recorded value and show absence in the other period.
    const aa=new Set(a.map(point=>point[property])),bb=new Set(b.map(point=>point[property]));
    const sorted=[...a,...b].sort((x,y)=>y.date.localeCompare(x.date)||x.setIndex-y.setIndex);
    return sorted.find(point=>aa.has(point[property])&&bb.has(point[property]))?.[property]??sorted[0]?.[property]??null;
  }
  function simplify(points,max=160){
    if(points.length<=max)return points.slice();
    if(max<3)return [points[0],points.at(-1)];
    const output=[points[0]],mid=points.slice(1,-1),groups=Math.floor((max-2)/2);
    for(let i=0;i<groups;i++){
      const start=Math.floor(i*mid.length/groups),end=Math.floor((i+1)*mid.length/groups);if(start>=end)continue;
      let low=start,high=start;for(let j=start+1;j<end;j++){if(mid[j].value<mid[low].value)low=j;if(mid[j].value>mid[high].value)high=j;}
      if(low===high)output.push(mid[low]);else output.push(mid[Math.min(low,high)],mid[Math.max(low,high)]);
    }output.push(points.at(-1));return output;
  }
  function trendPoints(points,window){
    if(![3,5,10].includes(window)||points.length<window)return [];
    let sum=0;const result=[];for(let i=0;i<points.length;i++){sum+=points[i].value;if(i>=window)sum-=points[i-window].value;if(i>=window-1)result.push({date:points[i].date,relativeDay:points[i].relativeDay,value:sum/window});}return result;
  }
  function performanceSummary({data,exercise,spanA,spanB,loadType,weight,set,reps,metric:requestedMetric,trend,templateId}){
    const validWorkouts=exercise?array(data.workouts).filter(w=>w?.exerciseId===exercise.id&&validDate(w.date)&&array(w.sets).some(validSet)):[];
    const rawA=validWorkouts.filter(w=>inSpan(w.date,spanA)),rawB=validWorkouts.filter(w=>inSpan(w.date,spanB));
    const ordinal=set==='best'?'best':numericChoice(set,1,true)||'best';
    const candidatesA=validPoints(rawA,exercise,ordinal),candidatesB=validPoints(rawB,exercise,ordinal);
    // Compare using the stable template ID, including genuinely unlinked logs.
    // All/Auto never join different template IDs within one trend. Choose
    // the most recently logged genuinely shared known context, or a single
    // known context if no common observation is available.
    const templateKey=p=>p.templateId||'none';
    const allCandidatesA=allPoints(candidatesA),allCandidatesB=allPoints(candidatesB);
    const templatePoints=[...allCandidatesA,...allCandidatesB];
    const templateMap=new Map();
    for(const point of templatePoints.slice().sort((a,b)=>a.date.localeCompare(b.date))){
      if(point.templateId)templateMap.set(point.templateId,point.templateName||templateMap.get(point.templateId)||point.templateId);
      else templateMap.set('none',null);
    }
    const explicitTemplate=templateId&&templateId!=='all'&&templateId!=='auto';
    const loadFiltered=points=>TYPES.includes(loadType)?points.filter(p=>p.loadType===loadType):points;
    const aForTemplate=loadFiltered(allCandidatesA),bForTemplate=loadFiltered(allCandidatesB);
    const pair=p=>JSON.stringify([templateKey(p),p.loadType]);
    const pairsA=new Set(aForTemplate.map(pair)),pairsB=new Set(bForTemplate.map(pair));
    const ordered=[...aForTemplate,...bForTemplate].sort((a,b)=>b.date.localeCompare(a.date)||a.setIndex-b.setIndex);
    const common=ordered.find(p=>p.loadType!=='unknown'&&pairsA.has(pair(p))&&pairsB.has(pair(p)));
    const knownLatest=ordered.find(p=>p.loadType!=='unknown');
    const chosenTemplate=explicitTemplate?templateId:common?templateKey(common):knownLatest?templateKey(knownLatest):ordered.length?templateKey(ordered[0]):null;
    const match=entry=>!chosenTemplate||templateKey(entry.points[0])===chosenTemplate;
    const allA=candidatesA.filter(match),allB=candidatesB.filter(match);
    const flatA=allPoints(allA),flatB=allPoints(allB),flat=[...flatA,...flatB];
    const availableTypes=TYPES.filter(type=>flat.some(p=>p.loadType===type));
    const knownA=flatA.filter(p=>p.loadType!=='unknown'),knownB=flatB.filter(p=>p.loadType!=='unknown');
    const type=TYPES.includes(loadType)?loadType:(common&&chosenTemplate===templateKey(common)?common.loadType:latestCommon(knownA,knownB,'loadType'))||'unknown';
    const typeA=flatA.filter(p=>p.loadType===type),typeB=flatB.filter(p=>p.loadType===type);
    const requestedWeight=numericChoice(weight,0),requestedReps=numericChoice(reps,1,true);
    let fixedWeight=requestedWeight,fixedReps=requestedReps;
    const mode=typeIsReps(type)?'reps':['performance','weight','reps'].includes(requestedMetric)?requestedMetric:requestedReps!==null?'weight':requestedWeight!==null?'reps':'performance';
    const leftCandidates=typeA.filter(p=>fixedReps===null||p.reps===fixedReps),rightCandidates=typeB.filter(p=>fixedReps===null||p.reps===fixedReps);
    if(mode==='reps'&&fixedWeight===null)fixedWeight=latestCommon(leftCandidates,rightCandidates,'weight');
    if(mode==='weight'&&fixedReps===null)fixedReps=latestCommon(typeA.filter(p=>fixedWeight===null||p.weight===fixedWeight),typeB.filter(p=>fixedWeight===null||p.weight===fixedWeight),'reps');
    const label=type==='unknown'?t('Belastningstyp saknas','Load type not specified'):mode==='weight'?t('Loggad vikt vid samma repsantal','Recorded weight at the same rep count'):mode==='reps'?t('Reps vid samma loggade belastning','Reps at the same recorded load'):t('Prestationsindex (vikt + reps)','Performance index (weight + reps)');
    const axisLabel=mode==='weight'?'kg':mode==='reps'?t('reps','reps'):t('index','index');
    const window=[3,5,10].includes(Number(trend))?Number(trend):0;
    const val=p=>mode==='weight'?p.weight:mode==='reps'?p.reps:p.value;
    function summarize(all,span){
      const typeRows=type==='unknown'?[]:all.filter(entry=>entry.points.some(p=>p.loadType===type));let candidateSetCount=0;
      const points=[];
      for(const entry of typeRows){
        const candidates=entry.points.filter(p=>p.loadType===type&&(fixedWeight===null||p.weight===fixedWeight)&&(fixedReps===null||p.reps===fixedReps));
        if(!candidates.length)continue;candidateSetCount+=candidates.length;
        let best=null;for(const p of candidates)if(num(val(p))&&(!best||val(p)>val(best)))best=p;
        if(best)points.push({...best,value:val(best),relativeDay:inclusiveDays(span.from,best.date)});
      }
      points.sort((a,b)=>a.date.localeCompare(b.date)||a.setIndex-b.setIndex);
      const first=points[0]||null,last=points.at(-1)||null;
      const segments=new Map();
      for(const point of points){if(!segments.has(point.executionSegment))segments.set(point.executionSegment,[]);segments.get(point.executionSegment).push(point);}
      const groups=[...segments.values()],segmentCount=groups.length,plotBudget=Math.max(2,Math.floor(160/Math.max(1,segmentCount)));
      const plotPoints=groups.flatMap(group=>simplify(group,plotBudget));
      const trend=groups.flatMap(group=>trendPoints(group,window).map(point=>({...point,executionSegment:group[0].executionSegment})));
      const plotTrend=groups.flatMap(group=>simplify(trend.filter(p=>p.executionSegment===group[0].executionSegment),plotBudget));
      const activeSegment=A.executionSegment(exercise,span.to);
      return {first,last,representative:last,count:points.length,points,plotPoints,trend,plotTrend,segmentCount,activeSegment,avgValue:segmentCount<=1?average(points.map(p=>p.value)):null,eligibleCount:typeRows.length,filteredWorkouts:all.length,unknownCount:all.filter(entry=>entry.points.some(p=>p.loadType==='unknown')).length,candidateSetCount,coverage:typeRows.length?points.length/typeRows.length:null};
    }
    const a=summarize(allA,spanA),b=summarize(allB,spanB),l=a.representative,r=b.representative;
    let reasonCode=null,reason=null,changePct=null;
    const contextReason=A.comparisonReason(l,r,{sameOrdinal:ordinal!=='best',sameLoad:mode==='reps',exercise});
    const comparable=contextReason===null&&(mode!=='weight'||l.reps===r.reps);
    if(type==='unknown'&&(flat.length>0)){reasonCode='unknown-load-type';reason=t('Belastningstyp saknas. Ingen jämförbar prestation kan visas.','Load type not specified. No comparable performance can be shown.');}
    else if(!l||!r){reasonCode='missing';reason=t('Saknar jämförbara observationer i en period.','Comparable observations are missing from one period.');}
    else if(!comparable){reasonCode=contextReason||'incomparable';reason=reasonCode==='different-execution'?t('Utförandet har ändrats. Prestationerna jämförs separat.','Execution changed. Performances are compared separately.'):t('Olika belastning eller repsantal kan inte jämföras direkt.','Different loads or rep counts cannot be compared directly.');}
    else if(!num(l.value)||l.value<=0){reasonCode='invalid-baseline';reason=t('Procentuell förändring saknar giltigt utgångsvärde.','Percentage change has no valid baseline.');}
    else changePct=(r.value-l.value)/l.value*100;
    const values=[...a.points,...b.points].map(p=>p.value),rawMin=values.length?values.reduce((min,x)=>Math.min(min,x),Infinity):null,rawMax=values.length?values.reduce((max,x)=>Math.max(max,x),-Infinity):null;
    const pad=rawMin!==null&&rawMax===rawMin?Math.max(1,Math.abs(rawMin)*.05):0;
    const options={templates:[...templateMap].map(([id,name])=>({id,name})),loadTypes:availableTypes,weights:unique([...typeA,...typeB].map(p=>p.weight)).sort((a,b)=>a-b),reps:unique([...typeA,...typeB].map(p=>p.reps)).sort((a,b)=>a-b),setIndexes:unique([...rawA,...rawB].flatMap(w=>array(w.sets).map((entry,index)=>validSet(entry)&&A.effectiveLoadType(w,exercise)===type?index+1:null)).filter(num)).sort((a,b)=>a-b)};
    return {performance:{exerciseId:exercise?.id||null,exerciseName:exercise?.name||null,loadType:type,templateId:chosenTemplate,weight:fixedWeight,set:ordinal,reps:fixedReps,metric:mode,metricLabel:label,axisLabel,trendWindow:window,a,b,
      comparison:{changePct,comparable,reason,reasonCode,absoluteChange:comparable?r.value-l.value:null},domain:{min:rawMin===null?null:Math.max(0,rawMin-pad),max:rawMax===null?null:rawMax+pad,rawMin,rawMax,xMin:1,xMax:Math.max(1,spanA.days,spanB.days)}},options};
  }
  function compare({data={},phaseAId,phaseBId,a,b,exerciseId,loadType=null,weight=null,set='best',reps=null,metric='auto',trend=0,templateId='all',recoveryHistory=[],now=localToday()}={}){
    now=validDate(now)?now:localToday();
    const byId=new Map(array(data.trainingPhases).filter(p=>p?.id).map(p=>[p.id,p]));
    const exerciseById=new Map(array(data.exercises).filter(e=>e?.id).map(e=>[e.id,e]));
    const phaseA=resolvePhase(a??phaseAId,byId),phaseB=resolvePhase(b??phaseBId,byId),spanA=effectiveSpan(phaseA,now),spanB=effectiveSpan(phaseB,now);
    const left=phaseSummary({data,phase:phaseA,span:spanA,exerciseById,recoveryHistory}),right=phaseSummary({data,phase:phaseB,span:spanB,exerciseById,recoveryHistory});
    const {performance,options}=performanceSummary({data,exercise:exerciseById.get(exerciseId),spanA,spanB,loadType,weight,set,reps,metric,trend,templateId});
    const volumeRows=left.muscles.map((row,index)=>({group:row.group,a:{...row},b:{...right.muscles[index]},aSets:row.sets,bSets:right.muscles[index].sets,aRate:row.rate,bRate:right.muscles[index].rate,changeRate:num(row.rate)&&num(right.muscles[index].rate)?right.muscles[index].rate-row.rate:null}));
    return {a:left,b:right,performance,volumeRows,options};
  }
  return Object.freeze({compare,comparePhases:compare,effectiveSpan,inclusiveDays,CARDIO_ACTIVITY_IDS:Object.freeze(ACTIVITIES.slice()),RECOVERY_FIELDS:Object.freeze(RECOVERY_FIELDS.slice())});
});
