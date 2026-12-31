/* Gymlogg analysis phase 1. Pure, read-only calculations; no app/DOM/storage I/O. */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GymloggAnalysis = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const t = globalThis.GymloggI18n?.t || ((sv,en)=>sv);
  const LOCALE = globalThis.GymloggI18n?.locale || 'sv-SE';
  const TYPES = ['external', 'bodyweight', 'assisted', 'unknown'];
  const METRICS = ['performance', 'weight', 'reps', 'e1rm', 'volume', 'rir'];
  const TYPE_NAMES = {
    external: t("Extern vikt","External weight"), bodyweight: t("Kroppsvikt","Bodyweight"), assisted: t("Assisterad","Assisted"), unknown: t("Ej angiven belastningstyp","Load type not specified"),
  };
  const NUMBER_FORMAT = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 });
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj || {}, key);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const average = values => values.length ? values.reduce((a,b) => a+b, 0) / values.length : null;

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const stamp = Date.parse(value + 'T00:00:00Z');
    return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10) === value;
  }
  function dayDifference(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  function localToday() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  function normalizeRir(rir) { return finite(rir) && rir >= 0 && rir <= 10 ? rir : null; }
  function effectiveLoadType(workout, exercise) {
    // Explicit type snapshot wins, even explicitly unknown; only absent legacy fields use current type.
    if (has(workout, 'loadType') && TYPES.includes(workout.loadType)) return workout.loadType;
    return TYPES.includes(exercise?.loadType) ? exercise.loadType : 'unknown';
  }
  function performanceIndex(weight, reps, rir = null) {
    if (!finite(weight) || weight < 0 || !finite(reps) || reps <= 0) return null;
    return (weight + 1) * (1 + (reps + (rir === null ? 0 : rir)) / 30) - 1;
  }
  function estimatedOneRm(weight, reps, rir = null) {
    if (!finite(weight) || weight <= 0 || !finite(reps) || reps <= 0) return null;
    return weight * (1 + (reps + (rir === null ? 0 : rir)) / 30);
  }
  function normalizeTemplate(templateId) {
    return typeof templateId === 'string' && templateId !== '' ? templateId : 'all';
  }
  function normalizeFilters(filters = {}) {
    const from = validDate(filters.from) ? filters.from : null;
    const to = validDate(filters.to) ? filters.to : null;
    const set = filters.set === 'all' ? 'all' : Number.isInteger(Number(filters.set)) && Number(filters.set) > 0 ? Number(filters.set) : 'best';
    const metric = METRICS.includes(filters.metric) ? filters.metric : 'performance';
    const weight = filters.weight !== null && filters.weight !== undefined && String(filters.weight).trim() !== '' && finite(Number(filters.weight)) && Number(filters.weight) >= 0 ? Number(filters.weight) : null;
    return {
      from, to, templateId: normalizeTemplate(filters.templateId), set, metric, weight,
      trend: [3,5,10].includes(Number(filters.trend)) ? Number(filters.trend) : 0,
      rirAdjusted: Boolean(filters.rirAdjusted) && (metric === 'performance' || metric === 'e1rm'),
      loadType: TYPES.includes(filters.loadType) ? filters.loadType : 'all',
      prCategory: typeof filters.prCategory === 'string' ? filters.prCategory : 'weight',
    };
  }
  function normalizeWorkout(workout, exercise, index) {
    if (!workout || !validDate(workout.date) || !Array.isArray(workout.sets) || (exercise?.id && workout.exerciseId !== exercise.id)) return null;
    const type = effectiveLoadType(workout,exercise);
    const sets = workout.sets.map((set,setIndex) => {
      if (!set || !finite(set.weight) || set.weight < 0 || !Number.isInteger(set.reps) || set.reps <= 0) return null;
      // Do not infer set RIR from legacy workout-level RIR. A declared zero is valid.
      return {
        date:workout.date, weight:set.weight, reps:set.reps, rir:normalizeRir(set.rir),
        setIndex:setIndex+1, workoutId:typeof workout.id === 'string' ? workout.id : `workout-${index}`,
        templateId:typeof workout.templateId === 'string' && workout.templateId ? workout.templateId : null,
        templateName:typeof workout.templateName === 'string' ? workout.templateName : null,
        loadType:type,
      };
    }).filter(Boolean);
    return sets.length ? {
      date:workout.date, workoutId:sets[0].workoutId, templateId:sets[0].templateId,
      templateName:sets[0].templateName, loadType:type, sets, index,
    } : null;
  }
  function templateMatches(workout, filter) {
    return filter === 'all' || (filter === 'none' ? workout.templateId === null : workout.templateId === filter);
  }
  function dateMatches(date, filter) { return !(filter.from && date < filter.from) && !(filter.to && date > filter.to); }
  function matchingSets(workout, filter) {
    const position = typeof filter.set === 'number' ? filter.set : null;
    return workout.sets.filter(set => (position === null || set.setIndex === position) && (filter.weight === null || set.weight === filter.weight));
  }
  function labelMetric(metric, type, adjusted, filters) {
    const repsType = type === 'bodyweight' || type === 'assisted';
    switch (metric) {
      case 'weight': return {metricLabel:type === 'assisted'?t("Assistans","Assistance"):type === 'bodyweight'?t("Loggad tillsatsvikt","Logged added weight"):t("Vikt","Weight"),axisLabel:'kg'};
      case 'reps': return {metricLabel:t("Repetitioner","Reps"),axisLabel:'reps'};
      case 'rir': return {metricLabel:'RIR',axisLabel:'RIR'};
      case 'volume': return {metricLabel:filters?.set==='best'?(filters.weight===null?t("Total passvolym","Total workout volume"):t("Passvolym vid vald vikt","Workout volume at selected weight")):t("Volym för valda set","Volume of selected sets"),axisLabel:'kg × reps'};
      case 'e1rm': return {metricLabel:adjusted?t("Uppskattat 1RM · RIR","Estimated 1RM · RIR"):t("Uppskattat 1RM","Estimated 1RM"),axisLabel:'kg'};
      default: return repsType
        ? {metricLabel:adjusted?t("Reps + RIR vid samma belastning","Reps + RIR at the same load"):t("Reps vid samma belastning","Reps at the same load"),axisLabel:'reps'}
        : {metricLabel:adjusted?t("Vikt + reps · RIR","Weight + reps · RIR"):t("Vikt + reps","Weight + reps"),axisLabel:t("Prestationsindex","Performance index")};
    }
  }
  function metricValue(set, filter) {
    const rir = filter.rirAdjusted ? set.rir : null;
    switch (filter.metric) {
      case 'weight': return set.weight;
      case 'reps': return set.reps;
      case 'rir': return set.rir;
      case 'volume': return set.loadType === 'external' ? set.weight*set.reps : null;
      case 'e1rm': return set.loadType === 'external' ? estimatedOneRm(set.weight,set.reps,rir) : null;
      default: return set.loadType === 'assisted' || set.loadType === 'bodyweight'
        ? set.reps + (rir === null ? 0 : rir)
        : performanceIndex(set.weight,set.reps,rir);
    }
  }
  function rankSet(set, filter) {
    // Consistent "best set" across metrics: performance index (or repetitions at a fixed assistance/load).
    return set.loadType === 'assisted' || set.loadType === 'bodyweight' ? set.reps+(filter.rirAdjusted?set.rir:0)
      : performanceIndex(set.weight,set.reps,filter.rirAdjusted ? set.rir : null);
  }
  function bestSet(sets, filter) {
    return sets.reduce((best,set) => !best || rankSet(set,filter)>rankSet(best,filter) ? set : best,null);
  }
  function isWeightSpecificComparison(filter, type) {
    return (type === 'assisted' || type === 'bodyweight') && (filter.metric === 'performance' || filter.metric === 'reps' || filter.metric === 'rir');
  }
  function seriesDescription(set, filter) {
    if (filter.metric==='volume' && filter.set==='best') return {key:`${set.loadType}:passVolume`,label:t("Passvolym","Workout volume")};
    const specific = isWeightSpecificComparison(filter,set.loadType);
    const ordinal = filter.set === 'all' ? set.setIndex : filter.set;
    let label = ordinal === 'best' ? t("Bästa set","Best set") : `Set ${ordinal}`;
    let key = `${set.loadType}:${ordinal}`;
    if (specific) {
      key += `:${set.weight}`;
      label += ` · ${NUMBER_FORMAT.format(set.weight)} kg${set.loadType==='assisted'?t(" assistans"," assistance"):''}`;
    }
    return {key,label};
  }
  function rollingAverage(points, n) {
    if (!n || points.length<n) return [];
    const trend=[]; let sum=0;
    for (let i=0;i<points.length;i++) {
      sum += points[i].value;
      if (i>=n) sum -= points[i-n].value;
      if (i>=n-1) trend.push({date:points[i].date,value:sum/n});
    }
    return trend;
  }
  function firstLastComparison(series, filter) {
    const {points,key,label}=series;
    const first=points[0]||null, last=points[points.length-1]||null;
    let e1rmChangePct=null;
    if (points.length>1 && first.loadType==='external' && last.loadType==='external') {
      const a=estimatedOneRm(first.weight,first.reps,filter.rirAdjusted?first.rir:null);
      const b=estimatedOneRm(last.weight,last.reps,filter.rirAdjusted?last.rir:null);
      if (a!==null && a>0 && b!==null) e1rmChangePct=(b-a)/a*100;
    }
    return {
      key,label,first,last,e1rmChangePct,
      weightChange:points.length>1 && finite(first.weight) && finite(last.weight) ? last.weight-first.weight : null,
      repsChange:points.length>1 && finite(first.reps) && finite(last.reps) ? last.reps-first.reps : null,
      valueChange:points.length>1 ? last.value-first.value : null,
      valueChangePct:points.length>1 && first.value>0 ? (last.value-first.value)/first.value*100 : null,
    };
  }

  // PR comparison uses all actual eligible sets for best/all; selecting an explicit ordinal limits to that set.
  // Date windows never reset a PR baseline. Each category gets at most one event per date.
  function calculatePR(workouts, filters, now, options, {allRepWeights=false}={}) {
    const type=filters.loadType;
    const recordFilter={...filters,set:typeof filters.set==='number'?filters.set:'all'};
    const matching=workouts.filter(w=>w.loadType===type && templateMatches(w,filters.templateId) && !(filters.to && w.date>filters.to));
    const eligibleWorkouts=matching.map(w=>({w,sets:matchingSets(w,recordFilter)})).filter(item=>item.sets.length);
    const latest=eligibleWorkouts[eligibleWorkouts.length-1];
    const selectedWeight = filters.weight !== null ? filters.weight : latest?.sets[0]?.weight ?? null;
    const definitions=new Map();
    const define=(key,label,direction='higher')=>{
      if (!definitions.has(key)) definitions.set(key,{key,label,direction,byDate:new Map()});
      return definitions.get(key);
    };
    const weightLabel=type==='assisted'?t("Lägsta assistans","Lowest assistance"):type==='bodyweight'?t("Högsta loggade tillsatsvikt","Highest recorded added weight"):type==='unknown'?t("Tyngsta loggade vikt","Heaviest recorded weight"):t("Tyngsta vikt","Heaviest weight");
    define('weight',weightLabel,type==='assisted'?'lower':'higher');
    define('repsAtWeight',selectedWeight===null?t("Flest reps vid vald vikt","Most reps at selected weight"):`${t('Flest reps','Most reps')} · ${NUMBER_FORMAT.format(selectedWeight)} kg${type==='assisted'?t(" assistans"," assistance"):''}`);
    define('volume',typeof filters.set==='number'||filters.weight!==null?t("Högsta volym för valda set","Highest volume of selected sets"):t("Högsta passvolym","Highest workout volume"));
    define('e1rm',t("Uppskattat 1RM","Estimated 1RM"));
    for (const count of [5,6,8]) define('rep:'+count,`${count} reps`,type==='assisted'?'lower':'higher');
    const candidate=(def, point, value)=>{
      if (!finite(value)) return;
      const existing=def.byDate.get(point.date);
      if (!existing || (def.direction==='lower'?value<existing.value:value>existing.value)) def.byDate.set(point.date,{...point,value});
    };
    for (const {w,sets} of eligibleWorkouts) {
      let volume=0;
      for (const set of sets) {
        // Bodyweight/unknown only report raw logged load. Assisted lower means less assistance, not more weight.
        candidate(definitions.get('weight'),set,set.weight);
        if (selectedWeight!==null && set.weight===selectedWeight) candidate(definitions.get('repsAtWeight'),set,set.reps);
        if (allRepWeights && set.weight!==selectedWeight) candidate(define('repsWeight:'+set.weight,`${t('Flest reps','Most reps')} · ${NUMBER_FORMAT.format(set.weight)} kg${type==='assisted'?t(" assistans"," assistance"):''}`),set,set.reps);
        if (type==='external') {
          candidate(definitions.get('e1rm'),set,estimatedOneRm(set.weight,set.reps));
          volume += set.weight*set.reps;
        }
        candidate(define('rep:'+set.reps,`${set.reps} reps`,type==='assisted'?'lower':'higher'),set,set.weight);
      }
      if (type==='external' && volume>0) candidate(definitions.get('volume'),{...sets[0],setIndex:null,weight:null,reps:null,rir:null},volume);
    }
    const asOf = filters.to && filters.to<now ? filters.to : now;
    function summarize(def) {
      const values=[...def.byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
      let record=null; const allEvents=[],history=[];
      for (const point of values) {
        if (!record) {
          record={...point}; history.push({...point,baseline:true});
        } else if (def.direction==='lower'?point.value<record.value:point.value>record.value) {
          record={...point}; allEvents.push({...point}); history.push({...point,baseline:false});
        }
      }
      const events=allEvents.filter(point=>dateMatches(point.date,filters));
      const latestEvent=allEvents.length ? allEvents[allEvents.length-1]:null;
      const intervals=events.slice(1).map((event,i)=>dayDifference(events[i].date,event.date));
      return {key:def.key,label:def.label,direction:def.direction,record,events,history:history.filter(point=>dateMatches(point.date,filters)),
        allEvents,lastDate:latestEvent?.date||null,count:events.length,avgDays:average(intervals),
        daysSince:latestEvent&&latestEvent.date<=asOf?dayDifference(latestEvent.date,asOf):null,asOf,
      };
    }
    const categories=[...definitions.values()].map(summarize);
    const byKey=new Map(categories.map(item=>[item.key,item]));
    const chosen=byKey.get(filters.prCategory)||byKey.get('weight');
    const repRecords=categories.filter(def=>def.key.startsWith('rep:')).map(def=>({reps:Number(def.key.slice(4)),record:def.record})).sort((a,b)=>a.reps-b.reps);
    return {
      records:{loadType:type,availableTypes:options.loadTypes,weight:selectedWeight,heaviest:byKey.get('weight').record,
        repsAtWeight:byKey.get('repsAtWeight').record,volume:byKey.get('volume').record,e1rm:byKey.get('e1rm').record,
        repRecords,categories},
      pr:{category:chosen.key,lastDate:chosen.lastDate,count:chosen.count,avgDays:chosen.avgDays,daysSince:chosen.daysSince,asOf},
    };
  }

  function buildAnalysis({exercise=null,workouts=[],filters={},now=localToday()}={}) {
    now=validDate(now)?now:localToday();
    const f=normalizeFilters(filters);
    const normalized=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean)
      .sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    const types=new Set(normalized.map(w=>w.loadType));
    if (!types.size && TYPES.includes(exercise?.loadType)) types.add(exercise.loadType);
    const options={templates:[],weights:[],setCount:0,loadTypes:TYPES.filter(type=>types.has(type))};
    if (!options.loadTypes.length) options.loadTypes=['unknown'];
    if (f.loadType==='all') {
      // One load type per chart to avoid kilogram assistance vs lifted weight, or reps vs an index.
      f.loadType=(TYPES.includes(exercise?.loadType)&&types.has(exercise.loadType))?exercise.loadType:(normalized[normalized.length-1]?.loadType||options.loadTypes[0]);
    }
    const templates=new Map(); const weights=new Set();
    for (const w of normalized) {
      if (w.templateId) templates.set(w.templateId,w.templateName||templates.get(w.templateId)||w.templateId);
      if (w.loadType===f.loadType) for (const set of w.sets) {weights.add(set.weight);options.setCount=Math.max(options.setCount,set.setIndex);}
    }
    options.templates=[...templates].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,LOCALE));
    options.weights=[...weights].sort((a,b)=>a-b);
    const period=normalized.filter(w=>w.loadType===f.loadType&&templateMatches(w,f.templateId)&&dateMatches(w.date,f));
    const periodSets=period.reduce((n,w)=>n+w.sets.length,0);
    const coverage={periodWorkouts:period.length,periodSets,selectedWorkouts:0,selectedSets:0,comparableSets:0,eligibleSets:0,excludedRir:0,excludedLoad:0,excludedMetric:0};
    const seriesMap=new Map(); const includedSets=[]; let analysisWorkouts=0;
    for (const workout of period) {
      const candidates=matchingSets(workout,f);
      if (candidates.length) coverage.selectedWorkouts++;
      coverage.selectedSets+=candidates.length;
      const comparable=[];
      for (const set of candidates) {
        if (f.rirAdjusted && set.rir===null) {coverage.excludedRir++;continue;}
        if ((f.metric==='volume'||f.metric==='e1rm') && set.loadType!=='external') {coverage.excludedLoad++;continue;}
        const value=metricValue(set,f);
        if (!finite(value)) {coverage.excludedMetric++;continue;}
        comparable.push({...set,value});
      }
      coverage.comparableSets+=comparable.length;
      let chosen=comparable;
      if (f.metric==='volume' && f.set==='best') {
        if (!comparable.length) continue;
        const aggregate={...comparable[0],value:comparable.reduce((n,set)=>n+set.value,0),weight:null,reps:null,rir:null,setIndex:null,setCount:comparable.length};
        const {key,label}=seriesDescription(aggregate,f);
        if (!seriesMap.has(key)) seriesMap.set(key,{key,label,loadType:aggregate.loadType,points:[],trend:[]});
        seriesMap.get(key).points.push(aggregate);
        includedSets.push(...comparable);
        analysisWorkouts++; coverage.eligibleSets+=comparable.length;
        continue;
      }
      if (f.set==='best') {
        if (isWeightSpecificComparison(f,workout.loadType)) {
          // Do not choose a "best" set across different loads/assistance values.
          const byWeight=new Map();
          for (const set of comparable) {
            if (!byWeight.has(set.weight)) byWeight.set(set.weight,[]);
            byWeight.get(set.weight).push(set);
          }
          chosen=[...byWeight.values()].map(sets=>bestSet(sets,f));
        } else {
          const best=bestSet(comparable,f); chosen=best?[best]:[];
        }
      }
      if (!chosen.length) continue;
      analysisWorkouts++; coverage.eligibleSets+=chosen.length;
      for (const set of chosen) {
        includedSets.push(set);
        const {key,label}=seriesDescription(set,f);
        if (!seriesMap.has(key)) seriesMap.set(key,{key,label,loadType:set.loadType,points:[],trend:[]});
        seriesMap.get(key).points.push(set);
      }
    }
    const series=[...seriesMap.values()].sort((a,b)=>a.label.localeCompare(b.label,LOCALE,{numeric:true}));
    for (const line of series) line.trend=rollingAverage(line.points,f.trend);
    const changesBySeries=series.map(line=>firstLastComparison(line,f));
    const single=changesBySeries.length===1?changesBySeries[0]:null;
    const rirValues=includedSets.filter(set=>set.rir!==null).map(set=>set.rir);
    const {records,pr}=calculatePR(normalized,f,now,options);
    const stats={periodWorkouts:period.length,periodSets,analysisWorkouts,analysisSets:includedSets.length,
      first:single?.first||null,last:single?.last||null,e1rmChangePct:single?.e1rmChangePct??null,
      weightChange:single?.weightChange??null,repsChange:single?.repsChange??null,valueChange:single?.valueChange??null,
      valueChangePct:single?.valueChangePct??null,changesBySeries,avgRir:average(rirValues),rirCount:rirValues.length,
      avgWeight:average(includedSets.map(set=>set.weight)),avgReps:average(includedSets.map(set=>set.reps)),
      e1rmAdjusted:f.rirAdjusted,pr,
    };
    return {series,stats,coverage,records,options,...labelMetric(f.metric,f.loadType,f.rirAdjusted,f),filters:f};
  }

  function rawPerformance(set, loadType) {
    if (!set || !finite(set.reps) || set.reps<=0 || !finite(set.weight) || set.weight<0) return null;
    return loadType==='assisted'||loadType==='bodyweight' ? set.reps : performanceIndex(set.weight,set.reps);
  }
  function bestSetForWorkout(workout,exercise,{weight=null}={}) {
    const normalized=normalizeWorkout(workout,exercise,0);
    if (!normalized) return null;
    const type=normalized.loadType;
    const fixedWeight=weight!==null?weight:(type==='bodyweight'||type==='assisted'?normalized.sets[0].weight:null);
    const sets=normalized.sets.filter(set=>fixedWeight===null||set.weight===fixedWeight);
    const best=sets.reduce((a,b)=>a===null||rawPerformance(b,type)>rawPerformance(a,type)?b:a,null);
    return best?{...best,value:rawPerformance(best,type),score:rawPerformance(best,type)}:null;
  }
  function summaryPoints({exercise=null,workouts=[],weight=null}={}) {
    return (Array.isArray(workouts)?workouts:[]).map(w=>bestSetForWorkout(w,exercise,{weight})).filter(Boolean).sort((a,b)=>a.date.localeCompare(b.date));
  }
  function recordEventsByWorkout({exercise=null,workouts=[],loadType='all',now=localToday()}={}) {
    const normalized=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean).sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    const types=[...new Set(normalized.map(w=>w.loadType))]; const result=new Map();
    for (const type of types) {
      if (loadType!=='all' && type!==loadType) continue;
      const {records}=calculatePR(normalized,normalizeFilters({loadType:type}),now,{loadTypes:types},{allRepWeights:true});
      for (const category of records.categories) for (const event of category.events) {
        if (!result.has(event.workoutId)) result.set(event.workoutId,[]);
        result.get(event.workoutId).push({...event,category:category.key,key:category.key,label:category.label});
      }
    }
    return result;
  }
  return Object.freeze({buildAnalysis,performanceIndex,estimatedOneRm,rollingAverage,effectiveLoadType,rawPerformance,bestSetForWorkout,summaryPoints,recordEventsByWorkout,TYPE_NAMES});
});
