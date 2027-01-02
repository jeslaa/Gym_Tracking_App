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
  // Historical measurements are immutable context. A current exercise
  // classification is not evidence of what was actually used in a past log.
  const KNOWN_TYPES = ['external','bodyweight','assisted'];
  const templateIdentity = point => typeof point?.templateId==='string' && point.templateId ? point.templateId : null;
  const isRepType = type => type==='bodyweight'||type==='assisted';
  function effectiveLoadType(workout, _exercise) {
    return has(workout,'loadType') && KNOWN_TYPES.includes(workout.loadType) ? workout.loadType : 'unknown';
  }
  // Only an explicit dated user marker creates a new execution segment.
  // The marker date is inclusive; multiple markers on one date form one boundary.
  const MARKER_TYPES=new Set(['machine','technique','rom','grip','seat','foot','break','custom']);
  function executionMarker(exercise,date) {
    if(!Array.isArray(exercise?.executionMarkers)||!exercise.executionMarkers.length||!validDate(date))return null;
    let latest=null;
    for(let i=exercise.executionMarkers.length-1;i>=0;i--){
      const marker=exercise.executionMarkers[i];
      if(!marker||typeof marker.id!=='string'||!marker.id||typeof marker.date!=='string'||marker.date>date||!MARKER_TYPES.has(marker.type))continue;
      if(latest&&(marker.date<latest.date||(marker.date===latest.date&&marker.id<=latest.id)))continue;
      if(validDate(marker.date))latest=marker;
    }
    return latest;
  }
  const executionSegment=(exercise,date)=>executionMarker(exercise,date)?.date||'';
  function comparisonReason(a,b,{sameTemplate=true,sameOrdinal=false,sameLoad=false,exercise=null}={}) {
    if (!a || !b) return 'missing';
    const typeA=effectiveLoadType(a),typeB=effectiveLoadType(b);
    if(typeA==='unknown'||typeB==='unknown')return 'unknown-load-type';
    if(typeof a.exerciseId!=='string'||!a.exerciseId||a.exerciseId!==b.exerciseId)return 'different-exercise';
    if(typeA!==typeB)return 'different-load-type';
    if(sameTemplate&&templateIdentity(a)!==templateIdentity(b))return 'different-template';
    const segmentA=exercise?executionSegment(exercise,a.date):(a.executionSegment||'');
    const segmentB=exercise?executionSegment(exercise,b.date):(b.executionSegment||'');
    if(segmentA!==segmentB)return 'different-execution';
    if(sameOrdinal&&(!Number.isInteger(a.setIndex)||a.setIndex<1||a.setIndex!==b.setIndex))return 'different-set';
    if((sameLoad||isRepType(typeA))&&(!finite(a.weight)||a.weight!==b.weight))return 'different-load';
    return null;
  }
  function areComparable(a,b,options){return comparisonReason(a,b,options)===null;}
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
      from, to, executionSince:validDate(filters.executionSince)?filters.executionSince:null, templateId: normalizeTemplate(filters.templateId), set, metric, weight,
      trend: [3,5,10].includes(Number(filters.trend)) ? Number(filters.trend) : 0,
      rirAdjusted: Boolean(filters.rirAdjusted) && (metric === 'performance' || metric === 'e1rm'),
      loadType: TYPES.includes(filters.loadType) ? filters.loadType : 'all',
      prCategory: typeof filters.prCategory === 'string' ? filters.prCategory : 'weight',
    };
  }
  function normalizeWorkout(workout, exercise, index) {
    if (!workout || typeof workout.exerciseId!=='string' || !workout.exerciseId || !validDate(workout.date) || !Array.isArray(workout.sets) || (exercise?.id && workout.exerciseId !== exercise.id)) return null;
    const type = effectiveLoadType(workout,exercise),segment=executionSegment(exercise,workout.date);
    const sets = workout.sets.map((set,setIndex) => {
      if (!set || !finite(set.weight) || set.weight < 0 || !Number.isInteger(set.reps) || set.reps <= 0) return null;
      // Do not infer set RIR from legacy workout-level RIR. A declared zero is valid.
      return {
        date:workout.date, executionSegment:segment, exerciseId:workout.exerciseId, weight:set.weight, reps:set.reps, rir:normalizeRir(set.rir),
        restSeconds:Number.isInteger(set.restSeconds)&&set.restSeconds>=0&&set.restSeconds<=86400?set.restSeconds:null,
        setIndex:setIndex+1, exerciseIndex:Number.isInteger(workout.exerciseIndex)&&workout.exerciseIndex>=0?workout.exerciseIndex:null, workoutId:typeof workout.id === 'string' ? workout.id : `workout-${index}`,
        templateId:typeof workout.templateId === 'string' && workout.templateId ? workout.templateId : null,
        templateName:typeof workout.templateName === 'string' ? workout.templateName : null,
        loadType:type,
      };
    }).filter(Boolean);
    return sets.length ? {
      date:workout.date, executionSegment:segment, exerciseId:workout.exerciseId, workoutId:sets[0].workoutId, templateId:sets[0].templateId,
      templateName:sets[0].templateName, loadType:type, sets, index,
    } : null;
  }
  function templateMatches(workout, filter) {
    return filter === 'all' || (filter === 'none' ? workout.templateId === null : workout.templateId === filter);
  }
  function dateMatches(date, filter) { return !(filter.from && date < filter.from) && !(filter.executionSince && date < filter.executionSince) && !(filter.to && date > filter.to); }
  function matchingSets(workout, filter) {
    const position = typeof filter.set === 'number' ? filter.set : null;
    return workout.sets.filter(set => (position === null || set.setIndex === position) && (filter.weight === null || set.weight === filter.weight));
  }
  function labelMetric(metric, type, adjusted, filters) {
    if(type==='unknown')return {metricLabel:t('Belastningstyp saknas','Load type not specified'),axisLabel:'–'};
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
    return isRepType(type);
  }
  function seriesDescription(set, filter, templateLabels, separateTemplates) {
    const whole=filter.metric==='volume' && filter.set==='best';
    const specific = isWeightSpecificComparison(filter,set.loadType);
    const ordinal = filter.set === 'all' ? set.setIndex : filter.set;
    let label = whole?t("Passvolym","Workout volume"):ordinal === 'best' ? t("Bästa set","Best set") : `Set ${ordinal}`;
    const context=templateIdentity(set);
    const contextKey=JSON.stringify([set.exerciseId,set.loadType,context,whole?'passVolume':ordinal,specific?set.weight:null]);
    const executionSegment=set.executionSegment||'',key=executionSegment?JSON.stringify([contextKey,executionSegment]):contextKey;
    if (specific) label += ` · ${NUMBER_FORMAT.format(set.weight)} kg${set.loadType==='assisted'?t(" assistans"," assistance"):''}`;
    if(separateTemplates)label+=' · '+(context===null?t('Utan mall','No template'):templateLabels.get(context)||context);
    return {key,label,contextKey,executionSegment};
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
    const {points,key,label,executionSegment,contextKey}=series;
    const first=points[0]||null, last=points[points.length-1]||null;
    let e1rmChangePct=null;
    if (points.length>1 && first.loadType==='external' && last.loadType==='external') {
      const a=estimatedOneRm(first.weight,first.reps,filter.rirAdjusted?first.rir:null);
      const b=estimatedOneRm(last.weight,last.reps,filter.rirAdjusted?last.rir:null);
      if (a!==null && a>0 && b!==null) e1rmChangePct=(b-a)/a*100;
    }
    return {
      key,label,executionSegment,contextKey,first,last,e1rmChangePct,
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
    const matching=workouts.filter(w=>KNOWN_TYPES.includes(type)&&w.loadType===type && templateMatches(w,filters.templateId) && !(filters.to && w.date>filters.to));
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
        // Historical known bodyweight reports raw logged added load. Assisted lower means less assistance, not more weight.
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
    const end=f.to&&f.to<now?f.to:now;
    const latestMarker=executionMarker(exercise,end),activeSegment=latestMarker?.date||'';
    const markers=(Array.isArray(exercise?.executionMarkers)?exercise.executionMarkers:[]).filter(m=>m&&typeof m.id==='string'&&m.id&&validDate(m.date)&&MARKER_TYPES.has(m.type)).slice().sort((a,b)=>a.date.localeCompare(b.date)||(a.id<b.id?-1:a.id>b.id?1:0));
    const normalizedAll=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean)
      .sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    // This graph is for one exercise. Even an ambiguous API call with no
    // selected exercise ID cannot combine distinct movements.
    const normalized=normalizedAll.filter(w=>w.exerciseId===(exercise?.id||normalizedAll.at(-1)?.exerciseId));
    const types=new Set(normalized.map(w=>w.loadType));
    if (!types.size) types.add('unknown');
    const options={templates:[],weights:[],setCount:0,loadTypes:TYPES.filter(type=>types.has(type))};
    if (!options.loadTypes.length) options.loadTypes=['unknown'];
    if (f.loadType==='all') {
      // One load type per chart to avoid kilogram assistance vs lifted weight, or reps vs an index.
      f.loadType=(KNOWN_TYPES.includes(exercise?.loadType)&&types.has(exercise.loadType))?exercise.loadType:(normalized.slice().reverse().find(w=>KNOWN_TYPES.includes(w.loadType))?.loadType||'unknown');
    }
    const templates=new Map(); const weights=new Set();
    for (const w of normalized) {
      if (w.templateId) templates.set(w.templateId,w.templateName||templates.get(w.templateId)||w.templateId);
      if (w.loadType===f.loadType) for (const set of w.sets) {weights.add(set.weight);options.setCount=Math.max(options.setCount,set.setIndex);}
    }
    options.templates=[...templates].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,LOCALE));
    options.weights=[...weights].sort((a,b)=>a-b);
    // Unknown historical load is unclassifiable, not a confirmed match to
    // the selected load type. Keep it in coverage so the missing context is
    // visible, but never include it in a comparable series.
    const scope=normalized.filter(w=>templateMatches(w,f.templateId)&&dateMatches(w.date,f)&&(w.loadType===f.loadType||w.loadType==='unknown'));
    const period=scope.filter(w=>w.loadType===f.loadType&&w.loadType!=='unknown');
    const separateTemplates=f.templateId==='all'&&new Set(period.map(w=>w.templateId)).size>1;
    const excludedWorkouts=[],reasons={};
    const exclude=(workout,reason)=>{
      reasons[reason]=(reasons[reason]||0)+1;
      excludedWorkouts.push({workoutId:workout.workoutId,exerciseId:workout.exerciseId,date:workout.date,templateId:workout.templateId,templateName:workout.templateName,loadType:workout.loadType,reason,
        sets:workout.sets.map(({weight,reps,rir,restSeconds,setIndex})=>({weight,reps,rir,restSeconds,setIndex}))});
    };
    for(const workout of scope)if(workout.loadType==='unknown')exclude(workout,'unknown-load-type');

    const coverage={periodWorkouts:scope.length,periodSets:scope.reduce((n,w)=>n+w.sets.length,0),totalWorkouts:scope.length,
      comparableWorkouts:0,excludedWorkouts,reasons,selectedWorkouts:0,selectedSets:0,comparableSets:0,eligibleSets:0,excludedRir:0,excludedLoad:0,excludedMetric:0,excludedUnknown:scope.filter(w=>w.loadType==='unknown').reduce((n,w)=>n+w.sets.length,0)};
    const seriesMap=new Map(); const includedSets=[]; let analysisWorkouts=0;
    for (const workout of period) {
      const candidates=matchingSets(workout,f);
      if (candidates.length) coverage.selectedWorkouts++;
      coverage.selectedSets+=candidates.length;
      const comparable=[];let excludedRir=0,excludedLoad=0,excludedMetric=0;
      for (const set of candidates) {
        if (f.rirAdjusted && set.rir===null) {coverage.excludedRir++;excludedRir++;continue;}
        if ((f.metric==='volume'||f.metric==='e1rm') && set.loadType!=='external') {coverage.excludedLoad++;excludedLoad++;continue;}
        const value=metricValue(set,f);
        if (!finite(value)) {coverage.excludedMetric++;excludedMetric++;continue;}
        comparable.push({...set,value});
      }
      coverage.comparableSets+=comparable.length;
      if(!comparable.length){
        const reason=!candidates.length?(typeof f.set==='number'&&!workout.sets.some(set=>set.setIndex===f.set)?'different-set':'different-load')
          :excludedRir===candidates.length?'missing-rir':excludedLoad===candidates.length?'incompatible-metric':excludedMetric===candidates.length?'missing-metric':'missing-metric';
        exclude(workout,reason);continue;
      }
      let chosen=comparable;
      if (f.metric==='volume' && f.set==='best') {
        if (!comparable.length) continue;
        const aggregate={...comparable[0],value:comparable.reduce((n,set)=>n+set.value,0),weight:null,reps:null,rir:null,setIndex:null,setCount:comparable.length};
        const {key,label,contextKey,executionSegment}=seriesDescription(aggregate,f,templates,separateTemplates);
        if (!seriesMap.has(key)) seriesMap.set(key,{key,label,contextKey,executionSegment,templateId:aggregate.templateId,loadType:aggregate.loadType,points:[],trend:[]});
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
        const {key,label,contextKey,executionSegment}=seriesDescription(set,f,templates,separateTemplates);
        if (!seriesMap.has(key)) seriesMap.set(key,{key,label,contextKey,executionSegment,templateId:set.templateId,loadType:set.loadType,points:[],trend:[]});
        seriesMap.get(key).points.push(set);
      }
    }
    coverage.comparableWorkouts=analysisWorkouts;
    excludedWorkouts.sort((a,b)=>b.date.localeCompare(a.date));
    const series=[...seriesMap.values()].sort((a,b)=>a.label.localeCompare(b.label,LOCALE,{numeric:true}));
    for (const line of series) line.trend=rollingAverage(line.points,f.trend);
    const activeSeries=series.filter(line=>line.executionSegment===activeSegment);
    const activeSets=includedSets.filter(set=>set.executionSegment===activeSegment);
    const activeScope=scope.filter(w=>w.executionSegment===activeSegment);
    const activeWorkoutCount=activeSeries.length?new Set(activeSeries.flatMap(line=>line.points.map(p=>p.workoutId))).size:0;
    const changesBySeries=activeSeries.map(line=>firstLastComparison(line,f));
    const single=changesBySeries.length===1?changesBySeries[0]:null;
    const rirValues=activeSets.filter(set=>set.rir!==null).map(set=>set.rir);
    const {records,pr}=calculatePR(normalized.filter(w=>w.executionSegment===activeSegment&&(!f.executionSince||w.date>=f.executionSince)),f,now,options);
    const stats={periodWorkouts:activeScope.length,periodSets:activeScope.reduce((n,w)=>n+w.sets.length,0),analysisWorkouts:activeWorkoutCount,analysisSets:activeSets.length,
      first:single?.first||null,last:single?.last||null,e1rmChangePct:single?.e1rmChangePct??null,
      weightChange:single?.weightChange??null,repsChange:single?.repsChange??null,valueChange:single?.valueChange??null,
      valueChangePct:single?.valueChangePct??null,changesBySeries,avgRir:average(rirValues),rirCount:rirValues.length,
      avgWeight:average(activeSets.map(set=>set.weight)),avgReps:average(activeSets.map(set=>set.reps)),
      e1rmAdjusted:f.rirAdjusted,pr,
    };
    const execution={markers,activeSegment,latestMarker,segmentCount:new Set(series.map(line=>line.executionSegment)).size,hasDataInActiveSegment:activeSeries.length>0};
    return {series,stats,coverage,records,options,execution,...labelMetric(f.metric,f.loadType,f.rirAdjusted,f),filters:f};
  }

  // Raw observations are a separate display-only path. In particular a
  // legacy or intentionally unspecified load type is not evidence of
  // comparable strength, but the recorded weight/reps can still be plotted.
  // Never feed these series into buildAnalysis, PRs, progress or statistics.
  function rawObservationChart({exercise=null,workouts=[],filters={},now: _now=localToday()}={}) {
    const f=normalizeFilters(filters);
    // Raw charts have only real logged units; no derived e1RM, volume,
    // performance index or RIR is ever substituted for the observations.
    const metric=f.metric==='reps'?'reps':'weight';
    const rankFilter={...f,rirAdjusted:false};
    const normalizedAll=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean)
      .sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    const exerciseId=exercise?.id||normalizedAll.at(-1)?.exerciseId;
    const normalized=normalizedAll.filter(w=>w.exerciseId===exerciseId);
    // Match buildAnalysis' historical context bounds, but do not infer a type
    // from today's exercise setting. "All" can show distinct recorded types;
    // a specific recorded type keeps unknown logs as a distinct raw series.
    const scope=normalized.filter(w=>templateMatches(w,f.templateId)&&dateMatches(w.date,f)
      &&(f.loadType==='all'||w.loadType===f.loadType||w.loadType==='unknown'));
    const templateLabels=new Map();
    for(const w of normalized)if(w.templateId)templateLabels.set(w.templateId,w.templateName||templateLabels.get(w.templateId)||w.templateId);
    const separateTemplates=new Set(scope.map(w=>w.templateId)).size>1;
    const seriesMap=new Map(),workoutIds=new Set(),unknownIds=new Set();
    let totalPoints=0;
    for(const workout of scope){
      const candidates=matchingSets(workout,f);
      if(!candidates.length)continue;
      let chosen=candidates;
      if(f.set==='best'){
        // Unspecified load type has no reliable best-set ranking. Preserve
        // the first valid matching logged set rather than invent a score.
        if(workout.loadType==='unknown')chosen=[candidates[0]];
        else if(isRepType(workout.loadType)){
          // Existing best-set policy compares repetitions within a fixed
          // extra/assist load; the displayed value remains raw, not adjusted.
          const byWeight=new Map();
          for(const set of candidates){
            if(!byWeight.has(set.weight))byWeight.set(set.weight,[]);
            byWeight.get(set.weight).push(set);
          }
          chosen=[...byWeight.values()].map(sets=>bestSet(sets,rankFilter));
        }else chosen=[bestSet(candidates,rankFilter)];
      }
      for(const set of chosen){
        const type=set.loadType,context=templateIdentity(set);
        const ordinal=f.set==='all'?set.setIndex:f.set;
        // A raw rep trace for bodyweight/assistance must not join different
        // recorded extra/assist loads. A raw weight trace displays the
        // recorded loads themselves, so varying weight is a truthful point.
        const fixed=metric==='reps'&&isRepType(type)?set.weight:null;
        const segment=set.executionSegment||'';
        const contextKey=JSON.stringify(['raw',set.exerciseId,type,context,ordinal,fixed]);
        const key=segment?JSON.stringify([contextKey,segment]):contextKey;
        if(!seriesMap.has(key)){
          let label=ordinal==='best'?(type==='unknown'?t('Första loggade setet','First logged set'):
            isRepType(type)&&metric==='weight'?t('Bästa set per belastning','Best set per load'):t('Bästa set','Best set')):'Set '+ordinal;
          label+=' · '+TYPE_NAMES[type];
          if(fixed!==null)label+=' · '+NUMBER_FORMAT.format(fixed)+' kg';
          if(separateTemplates)label+=' · '+(context===null?t('Utan mall','No template'):templateLabels.get(context)||context);
          seriesMap.set(key,{key,label,contextKey,executionSegment:segment,templateId:context,loadType:type,points:[],trend:[]});
        }
        seriesMap.get(key).points.push({...set,value:set[metric]});
        workoutIds.add(set.workoutId);
        if(type==='unknown')unknownIds.add(set.workoutId);
        totalPoints++;
      }
    }
    const series=[...seriesMap.values()].sort((a,b)=>a.label.localeCompare(b.label,LOCALE,{numeric:true}));
    return {series,metric,workoutCount:workoutIds.size,totalPoints,unknownCount:unknownIds.size};
  }

  // Unified display-only progression. Optional context must not hide logged data.
  // Template filters are exact but do not partition All passes. Strict analyses stay separate.
  function progressionChart({exercise=null,workouts=[],filters={},now=localToday()}={}) {
    now=validDate(now)?now:localToday();
    const f=normalizeFilters(filters),end=f.to&&f.to<now?f.to:now;
    const all=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean)
      .sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    const normalized=all.filter(w=>w.exerciseId===(exercise?.id||all.at(-1)?.exerciseId));
    const scoped=normalized.filter(w=>templateMatches(w,f.templateId)&&dateMatches(w.date,f)&&(f.loadType==='all'||w.loadType===f.loadType));
    const knownLatest=items=>items.slice().reverse().find(w=>KNOWN_TYPES.includes(w.loadType))?.loadType;
    // One display unit family. Unknown points are display observations only.
    const displayLoadType=f.loadType!=='all'?f.loadType:knownLatest(scoped)||'unknown';
    const compatible=w=>w.loadType===displayLoadType||(f.loadType==='all'&&w.loadType==='unknown');
    const templateLabels=new Map(),weights=new Set();
    const options={templates:[],weights:[],setCount:0,loadTypes:TYPES.filter(type=>normalized.some(w=>w.loadType===type))};
    if(!options.loadTypes.length)options.loadTypes=['unknown'];
    for(const w of normalized){
      if(w.templateId)templateLabels.set(w.templateId,w.templateName||templateLabels.get(w.templateId)||w.templateId);
      if(compatible(w))for(const set of w.sets){weights.add(set.weight);options.setCount=Math.max(options.setCount,set.setIndex);}
    }
    options.templates=[...templateLabels].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,LOCALE));
    options.weights=[...weights].sort((a,b)=>a-b);
    const marker=executionMarker(exercise,end),activeSegment=marker?.date||'';
    const markers=(Array.isArray(exercise?.executionMarkers)?exercise.executionMarkers:[]).filter(m=>m&&typeof m.id==='string'&&m.id&&validDate(m.date)&&MARKER_TYPES.has(m.type)).slice().sort((a,b)=>a.date.localeCompare(b.date)||(a.id<b.id?-1:a.id>b.id?1:0));
    const coverage={periodWorkouts:scoped.length,periodSets:scoped.reduce((n,w)=>n+w.sets.length,0),totalWorkouts:scoped.length,displayedWorkouts:0,comparableWorkouts:0,selectedWorkouts:0,selectedSets:0,eligibleSets:0,displayedSets:0,comparableSets:0,excludedWorkouts:[],reasons:{},excludedRir:0,excludedLoad:0,excludedMetric:0,excludedUnknown:0};
    const exclude=(w,reason)=>{
      coverage.reasons[reason]=(coverage.reasons[reason]||0)+1;
      coverage.excludedWorkouts.push({workoutId:w.workoutId,exerciseId:w.exerciseId,date:w.date,templateId:w.templateId,templateName:w.templateName,loadType:w.loadType,reason,
        sets:w.sets.map(({weight,reps,rir,restSeconds,setIndex})=>({weight,reps,rir,restSeconds,setIndex}))});
    };
    const seriesMap=new Map(),workoutIds=new Set(),unknownIds=new Set();
    let totalPoints=0;
    for(const workout of scoped){
      if(!compatible(workout)){exclude(workout,'different-load-type');continue;}
      const candidates=matchingSets(workout,f);
      if(candidates.length)coverage.selectedWorkouts++;
      coverage.selectedSets+=candidates.length;
      const eligible=[];
      let missingRir=0,incompatibleMetric=0;
      for(const set of candidates){
        if(f.rirAdjusted&&set.rir===null){coverage.excludedRir++;missingRir++;continue;}
        // Derived volume and estimated 1RM still require explicit external load.
        if((f.metric==='volume'||f.metric==='e1rm')&&set.loadType!=='external'){coverage.excludedLoad++;incompatibleMetric++;continue;}
        const value=metricValue({...set,loadType:displayLoadType},f);
        if(!finite(value)){coverage.excludedMetric++;continue;}
        eligible.push({...set,value});
      }
      coverage.comparableSets+=eligible.length;
      if(!eligible.length){
        exclude(workout,!candidates.length?(typeof f.set==='number'&&!workout.sets.some(set=>set.setIndex===f.set)?'different-set':'different-load')
          :missingRir===candidates.length?'missing-rir':incompatibleMetric===candidates.length?'incompatible-metric':'missing-metric');
        continue;
      }
      let chosen=eligible;
      const whole=f.metric==='volume'&&f.set==='best';
      const fixed=isRepType(displayLoadType)&&(f.metric==='performance'||f.metric==='reps');
      const displayRank=(a,b)=>rankSet({...a,loadType:displayLoadType},f)>rankSet({...b,loadType:displayLoadType},f)?a:b;
      const best=sets=>sets.reduce((a,b)=>a===null?b:displayRank(b,a),null);
      if(whole)chosen=[{...eligible[0],value:eligible.reduce((n,set)=>n+set.value,0),weight:null,reps:null,rir:null,setIndex:null,setCount:eligible.length}];
      else if(f.set==='best'){
        if(isRepType(displayLoadType)){
          const byWeight=new Map();
          for(const set of eligible){if(!byWeight.has(set.weight))byWeight.set(set.weight,[]);byWeight.get(set.weight).push(set);}
          chosen=[...byWeight.values()].map(best);
        }else chosen=[best(eligible)];
      }
      const fixedSeries=fixed||(f.set==='best'&&isRepType(displayLoadType));
      for(const set of chosen){
        const ordinal=whole?'passVolume':f.set==='all'?set.setIndex:f.set;
        const fixedWeight=fixedSeries?set.weight:null,segment=set.executionSegment||'';
        const contextKey=JSON.stringify(['progression',set.exerciseId,displayLoadType,ordinal,fixedWeight]);
        const key=segment?JSON.stringify([contextKey,segment]):contextKey;
        if(!seriesMap.has(key)){
          let label=whole?t('Passvolym','Workout volume'):ordinal==='best'?t('Bästa set','Best set'):'Set '+ordinal;
          if(fixedWeight!==null)label+=' · '+NUMBER_FORMAT.format(fixedWeight)+' kg'+(displayLoadType==='assisted'&&f.loadType!=='all'?t(' assistans',' assistance'):'');
          seriesMap.set(key,{key,label,contextKey,executionSegment:segment,templateId:f.templateId==='all'||f.templateId==='none'?null:f.templateId,loadType:displayLoadType,points:[],trend:[]});
        }
        seriesMap.get(key).points.push(set);
        workoutIds.add(set.workoutId);
        if(set.loadType==='unknown')unknownIds.add(set.workoutId);
        totalPoints++;
      }
      coverage.eligibleSets+=whole?eligible.length:chosen.length;
      coverage.displayedSets+=whole?eligible.length:chosen.length;
    }
    coverage.displayedWorkouts=coverage.comparableWorkouts=workoutIds.size;
    coverage.excludedWorkouts.sort((a,b)=>b.date.localeCompare(a.date));
    const series=[...seriesMap.values()].sort((a,b)=>a.label.localeCompare(b.label,LOCALE,{numeric:true}));
    for(const line of series)line.trend=rollingAverage(line.points,f.trend);
    const execution={markers,activeSegment,latestMarker:marker,segmentCount:new Set(series.map(line=>line.executionSegment)).size,hasDataInActiveSegment:series.some(line=>line.executionSegment===activeSegment)};
    return {series,filters:f,coverage,execution,options,workoutCount:workoutIds.size,totalPoints,unknownCount:unknownIds.size,displayLoadType,
      ...labelMetric(f.metric,displayLoadType==='unknown'?'external':displayLoadType,f.rirAdjusted,f)};
  }

  function rawPerformance(set, loadType) {
    if (!KNOWN_TYPES.includes(loadType) || !set || !finite(set.reps) || set.reps<=0 || !finite(set.weight) || set.weight<0) return null;
    return loadType==='assisted'||loadType==='bodyweight' ? set.reps : performanceIndex(set.weight,set.reps);
  }
  function bestSetForWorkout(workout,exercise,{weight=null}={}) {
    const normalized=normalizeWorkout(workout,exercise,0);
    if (!normalized) return null;
    const type=normalized.loadType;
    const fixedWeight=weight!==null?weight:(type==='bodyweight'||type==='assisted'?normalized.sets[0].weight:null);
    const sets=normalized.sets.filter(set=>fixedWeight===null||set.weight===fixedWeight);
    const best=type==='unknown'?sets[0]:sets.reduce((a,b)=>a===null||rawPerformance(b,type)>rawPerformance(a,type)?b:a,null);
    return best?{...best,value:rawPerformance(best,type),score:rawPerformance(best,type)}:null;
  }
  function summaryPoints({exercise=null,workouts=[],weight=null}={}) {
    const points=(Array.isArray(workouts)?workouts:[]).map(w=>bestSetForWorkout(w,exercise,{weight})).filter(Boolean).sort((a,b)=>a.date.localeCompare(b.date));
    const latest=points.at(-1);
    return latest?points.filter(point=>areComparable(point,latest,{exercise})):[];
  }
  function recordEventsByWorkout({exercise=null,workouts=[],loadType='all',now=localToday()}={}) {
    const normalized=(Array.isArray(workouts)?workouts:[]).map((w,i)=>normalizeWorkout(w,exercise,i)).filter(Boolean).sort((a,b)=>a.date.localeCompare(b.date)||a.index-b.index);
    const groups=new Map(),result=new Map();
    for(const workout of normalized){
      if(workout.loadType==='unknown'||(loadType!=='all'&&workout.loadType!==loadType))continue;
      const key=JSON.stringify([workout.exerciseId,workout.loadType,workout.executionSegment]);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(workout);
    }
    for (const group of groups.values()) {
      const type=group[0].loadType;
      const {records}=calculatePR(group,normalizeFilters({loadType:type}),now,{loadTypes:[type]},{allRepWeights:true});
      for (const category of records.categories) for (const event of category.events) {
        if (!result.has(event.workoutId)) result.set(event.workoutId,[]);
        result.get(event.workoutId).push({...event,category:category.key,key:category.key,label:category.label});
      }
    }
    return result;
  }
  return Object.freeze({buildAnalysis,rawObservationChart,progressionChart,performanceIndex,estimatedOneRm,rollingAverage,effectiveLoadType,comparisonReason,areComparable,executionMarker,executionSegment,rawPerformance,bestSetForWorkout,summaryPoints,recordEventsByWorkout,TYPE_NAMES});
});
