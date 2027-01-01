/* Gymlogg phase 2: pure set attribution and a scoped, localized volume viewer.
 * Secondary credits are not extra workouts or actual sets. Neither estimated
 * historical plans nor inferred secondary muscles are introduced.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.GymloggPhase2Volume = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const DAY = 86400000;
  const GROUPS = ['Bröst', 'Rygg', 'Ben', 'Axlar', 'Biceps', 'Triceps', 'Mage', 'Övrigt'];
  const REGIONS = {
    'Bröst': ['Övre bröst', 'Mellersta bröst', 'Nedre bröst'],
    'Rygg': ['Lats', 'Övre rygg', 'Nedre rygg'],
    'Ben': ['Framsida lår', 'Baksida lår', 'Säte', 'Vader', 'Adduktorer'],
    'Axlar': ['Främre axel', 'Sida axel', 'Bakre axel'],
    'Biceps': ['Biceps', 'Brachialis', 'Brachioradialis'],
    'Triceps': ['Långa huvudet', 'Laterala huvudet', 'Mediala huvudet'],
    'Mage': ['Framsida bål', 'Sida bål'],
    'Övrigt': ['Underarmar', 'Höftböjare', 'Nacke'],
  };
  const groupSet = new Set(GROUPS);
  const knownGroup = value => groupSet.has(value) ? value : null;
  const regionFor = (value, primary) => REGIONS[primary]?.includes(value) ? value : '';
  const secondaries = (value, primary) => Array.isArray(value)
    ? [...new Set(value.filter(item => groupSet.has(item) && item !== primary))] : [];
  const weightPercent = value => value == null || value === '' || !Number.isFinite(Number(value))
    ? null : Math.max(0, Math.min(100, Number(value)));
  const windowSize = value => [3, 5, 10].includes(Number(value)) ? Number(value) : null;
  const validRir = value => typeof value === 'number' && Number.isFinite(value)
    && value >= 0 && value <= 10; // only actual individual set RIR, including zero
  const validSet = value => value && typeof value === 'object'
    && Number.isFinite(value.reps) && value.reps > 0 && Number.isFinite(value.weight) && value.weight >= 0;

  function localDay(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) return null;
    return [value.getFullYear().toString().padStart(4, '0'), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-');
  }
  function dayNumber(value) {
    if (value instanceof Date) value = localDay(value);
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const ms = Date.parse(value + 'T00:00:00Z');
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
    return ms / DAY;
  }
  function dayKey(day) { return new Date(day * DAY).toISOString().slice(0, 10); }
  function mondayOf(day) { return day - ((day + 3) % 7 + 7) % 7; } // 1970-01-01 was Thursday
  function newGroup(group) {
    return {group, direct: 0, indirect: 0, legacyDirect: 0, legacyIndirect: 0,
      directDates: new Set(), indirectDates: new Set(), rirCount: 0, rirSum: 0, loggedLoad: 0,
      regions: new Map(), plannedDirect: 0, plannedIndirect: 0, plannedRegions: new Map()};
  }
  const newBucket = () => ({groups: new Map(GROUPS.map(group => [group, newGroup(group)])), dates: new Set()});
  function addRecord(bucket, record) {
    bucket.dates.add(record.day);
    const g = bucket.groups.get(record.primary);
    g.direct += record.count;
    g.directDates.add(record.day);
    g.rirCount += record.rirCount;
    g.rirSum += record.rirSum;
    g.loggedLoad += record.load;
    if (record.legacy) g.legacyDirect += record.count;
    const region = g.regions.get(record.region) || {direct: 0, legacyDirect: 0, loggedLoad: 0};
    region.direct += record.count;
    region.loggedLoad += record.load;
    if (record.legacy) region.legacyDirect += record.count;
    g.regions.set(record.region, region);
    for (const group of record.secondary) {
      const secondary = bucket.groups.get(group);
      secondary.indirect += record.count;
      secondary.indirectDates.add(record.day);
      if (record.legacy) secondary.legacyIndirect += record.count;
    }
  }
  function asResult(bucket, weight, hasPlan = false) {
    const groups = GROUPS.map(group => {
      const g = bucket.groups.get(group);
      return {group, direct: g.direct, indirect: g.indirect,
        weighted: weight === null ? null : g.direct + g.indirect * weight / 100,
        legacyDirect: g.legacyDirect, legacyIndirect: g.legacyIndirect,
        directDays: g.directDates.size, indirectDays: g.indirectDates.size,
        avgDirectSetsPerDay: g.directDates.size ? g.direct / g.directDates.size : null,
        rirCount: g.rirCount, rirTotal: g.direct, avgRir: g.rirCount ? g.rirSum / g.rirCount : null,
        loggedLoad: g.loggedLoad,
        plannedDirect: hasPlan ? g.plannedDirect : null,
        plannedIndirect: hasPlan ? g.plannedIndirect : null,
        regions: [...REGIONS[group], ''].map(region => ({region,
          direct: g.regions.get(region)?.direct || 0,
          legacyDirect: g.regions.get(region)?.legacyDirect || 0,
          loggedLoad: g.regions.get(region)?.loggedLoad || 0,
          plannedDirect: hasPlan ? g.plannedRegions.get(region) || 0 : null,
        })).filter(r => r.direct || r.plannedDirect),
      };
    });
    return {groups, direct: groups.reduce((n, g) => n + g.direct, 0),
      indirectCredits: groups.reduce((n, g) => n + g.indirect, 0),
      legacyDirect: groups.reduce((n, g) => n + g.legacyDirect, 0),
      legacyIndirectCredits: groups.reduce((n, g) => n + g.legacyIndirect, 0),
      trainingDays: bucket.dates.size,
      plannedDirect: hasPlan ? groups.reduce((n, g) => n + g.plannedDirect, 0) : null,
      plannedIndirectCredits: hasPlan ? groups.reduce((n, g) => n + g.plannedIndirect, 0) : null,
    };
  }

  /** Pure set attribution. Date boundaries are local calendar dates; all week
   * arithmetic is UTC day integers so DST cannot shift a workout to another
   * week. A week is comparable only if fully selected, elapsed, and not before
   * the first recorded date. Empty elapsed weeks after then count as zero logs.
   * indirectWeight is null/off or a number in percent (0..100).
   */
  function calculate({data = {}, from, to, now = new Date(), trainingDays, plannedSets, indirectWeight = null, windowWeeks = null} = {}) {
    const today = dayNumber(now) ?? dayNumber(new Date());
    const currentMonday = mondayOf(today);
    const weight = weightPercent(indirectWeight), rollingWindow = windowSize(windowWeeks);
    const byId = new Map((Array.isArray(data.exercises) ? data.exercises : []).map(exercise => [exercise.id, exercise]));
    const latest = new Map();
    const records = [];
    let earliest = null;
    for (const workout of Array.isArray(data.workouts) ? data.workouts : []) {
      const day = dayNumber(workout?.date);
      if (day === null || day > today || !Array.isArray(workout.sets)) continue;
      let count = 0, rirCount = 0, rirSum = 0, load = 0;
      for (const set of workout.sets) {
        if (!validSet(set)) continue;
        count++;
        load += set.weight * set.reps;
        if (validRir(set.rir)) { rirCount++; rirSum += set.rir; }
      }
      if (!count) continue;
      const exercise = byId.get(workout.exerciseId);
      const snapshot = knownGroup(workout.primaryMuscle);
      const primary = snapshot || knownGroup(exercise?.muscle) || 'Övrigt';
      // Do not fill missing snapshot secondary lists from today's exercise.
      // A completely legacy workout has only today's explicit classification.
      const secondary = secondaries(snapshot ? workout.secondaryMuscles : exercise?.secondaryMuscles, primary);
      const region = regionFor(snapshot ? workout.primaryMuscleRegion : exercise?.muscleRegion, primary);
      records.push({day, primary, secondary, region, legacy: !snapshot, count, rirCount, rirSum, load});
      if (earliest === null || day < earliest) earliest = day;
      if (!latest.has(workout.exerciseId) || day >= latest.get(workout.exerciseId).day) latest.set(workout.exerciseId, {day, count});
    }
    const start = dayNumber(from) ?? earliest ?? today;
    const end = Math.min(dayNumber(to) ?? today, today);
    const weekStart = mondayOf(start);
    const weekCount = start <= end ? Math.floor((mondayOf(end) - weekStart) / 7) + 1 : 0;
    const period = newBucket(), current = newBucket();
    const weekBuckets = Array.from({length:weekCount}, (_, i) => newBucket());
    for (const record of records) {
      if (record.day >= currentMonday && record.day <= today) addRecord(current, record);
      if (record.day < start || record.day > end) continue;
      addRecord(period, record);
      addRecord(weekBuckets[Math.floor((record.day - weekStart) / 7)], record);
    }
    let scheduledPasses = 0, autoExercises = 0;
    for (const template of Array.isArray(data.templates) ? data.templates : []) {
      const scheduled = typeof trainingDays === 'function' ? trainingDays(template.id) : template.trainingDays;
      const days = Array.isArray(scheduled) ? [...new Set(scheduled.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))] : [];
      if (!days.length) continue;
      scheduledPasses += days.length;
      const ids = [...new Set(Array.isArray(template.exerciseIds) ? template.exerciseIds : [])];
      for (const id of ids) {
        const exercise = byId.get(id);
        if (!exercise) continue;
        const explicit = typeof plannedSets === 'function' ? plannedSets(template, id) : template.setCounts?.[id];
        const knownCount = Number.isInteger(explicit) && explicit > 0 && explicit <= 100;
        if (!knownCount) autoExercises++;
        const count = (knownCount ? explicit : latest.get(id)?.count || 3) * days.length;
        const primary = knownGroup(exercise.muscle) || 'Övrigt';
        const group = current.groups.get(primary), region = regionFor(exercise.muscleRegion, primary);
        group.plannedDirect += count;
        group.plannedRegions.set(region, (group.plannedRegions.get(region) || 0) + count);
        for (const name of secondaries(exercise.secondaryMuscles, primary)) current.groups.get(name).plannedIndirect += count;
      }
    }
    const periodResult = asResult(period, weight);
    const weeks = weekBuckets.map((bucket, i) => {
      const week = weekStart + i * 7, last = week + 6;
      const noCoverage = earliest === null || last < earliest;
      const partial = week < start || last > end || last >= today || (earliest !== null && week < earliest);
      return {from:dayKey(week), to:dayKey(last), actualFrom:dayKey(Math.max(week, start)), actualTo:dayKey(Math.min(last, end)),
        missing:noCoverage, partial, comparable:!noCoverage && !partial, current:week === currentMonday,
        ...asResult(bucket, weight)};
    });
    const comparableWeeks = weeks.filter(week => week.comparable);
    for (let groupIndex=0; groupIndex<GROUPS.length; groupIndex++) {
      const row = periodResult.groups[groupIndex];
      row.comparableWeeks = comparableWeeks.length;
      row.avgWeeklyDirect = comparableWeeks.length ? comparableWeeks.reduce((n, week) => n+week.groups[groupIndex].direct,0) / comparableWeeks.length : null;
      row.avgWeeklyIndirect = comparableWeeks.length ? comparableWeeks.reduce((n, week) => n+week.groups[groupIndex].indirect,0) / comparableWeeks.length : null;
      row.avgWeeklyDirectDays = comparableWeeks.length ? comparableWeeks.reduce((n, week) => n+week.groups[groupIndex].directDays,0) / comparableWeeks.length : null;
      const recent = [];
      for (const week of weeks) {
        const item = week.groups[groupIndex];
        if (!week.comparable) recent.length = 0;
        else if (rollingWindow) { recent.push(item); if (recent.length > rollingWindow) recent.shift(); }
        item.rollingDirect = rollingWindow && recent.length === rollingWindow ? recent.reduce((n, g)=>n+g.direct,0)/rollingWindow : null;
        item.rollingIndirect = rollingWindow && recent.length === rollingWindow ? recent.reduce((n, g)=>n+g.indirect,0)/rollingWindow : null;
      }
    }
    return {from:dayKey(start), to:dayKey(end), today:dayKey(today), earliest:earliest === null ? null : dayKey(earliest),
      emptyRange:start > end, indirectWeight:weight, windowWeeks:rollingWindow, period:periodResult,
      currentWeek:{from:dayKey(currentMonday), to:dayKey(currentMonday+6), actualThrough:dayKey(today),
        scheduledPasses, autoExercises, ...asResult(current, weight, scheduledPasses > 0)},
      comparableWeeks: comparableWeeks.length, weeks};
  }


  const PAGE_SIZE = 15, CHART_SIZE = 5;
  const viewStates = new WeakMap();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  function historyRange(ctx, choice) {
    const today = dayNumber(ctx.now) ?? dayNumber(new Date()), monday = mondayOf(today);
    if (choice === 'week') return {from:dayKey(monday),to:dayKey(today)};
    if (choice === '4w') return {from:dayKey(monday-28),to:dayKey(monday-1)};
    if (choice === 'analysis') return ctx.range || {from:dayKey(monday),to:dayKey(today)};
    if (choice === 'all') return {to:dayKey(today)};
    const months=Number(choice);
    const start=new Date(today*DAY), day=start.getUTCDate();
    start.setUTCDate(1);start.setUTCMonth(start.getUTCMonth()-([1,3,6,12].includes(months)?months:3));
    const max=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
    start.setUTCDate(Math.min(day,max));
    return {from:dayKey(start.getTime()/DAY),to:dayKey(today)};
  }
  function render(host,ctx) {
    if(!host||!ctx)return null;
    const profile=typeof ctx.profileKey==='function'?ctx.profileKey('volume-view'):'default';
    let state=viewStates.get(host);
    const fresh=()=>({profile,ctx,period:'4w',group:null,focus:null,historyOpen:false,othersOpen:false,planInfo:false,advanced:false,tableOpen:false,weight:null,windowWeeks:null,chartPage:0,page:0,selected:null,rangeKey:null});
    if(!state){
      state=fresh();viewStates.set(host,state);
      // Delegated listeners read the current state, including after profile changes.
      const refresh=(s,selector)=>{render(host,s.ctx);if(selector)host.querySelector(selector)?.focus({preventScroll:true});};
      host.addEventListener('change',event=>{
        const s=viewStates.get(host),el=event.target.closest('[data-p2v-control]');if(!el)return;
        const key=el.dataset.p2vControl;
        if(key==='group'&&groupSet.has(el.value)){s.group=el.value;s.selected=null;}
        else if(key==='period'&&['week','4w','1','3','6','12','all','analysis'].includes(el.value)){s.period=el.value;s.selected=null;s.chartPage=0;s.page=0;}
        else if(key==='weight')s.weight=el.value==='off'?null:weightPercent(el.value);
        else if(key==='rolling')s.windowWeeks=windowSize(el.value);
        else return;
        refresh(s,`[data-p2v-control="${key}"]`);
      });
      host.addEventListener('click',event=>{
        const s=viewStates.get(host),el=event.target.closest('button[data-p2v-action]');if(!el||el.disabled)return;
        const key=el.dataset.p2vAction,v=el.dataset.value;
        let selector=`[data-p2v-action="${key}"]`;
        if(key==='focus'&&groupSet.has(v)){s.focus=s.focus===v?null:v;if(s.focus){s.group=v;s.selected=null;}selector+=`[data-value="${v}"]`;}
        else if(key==='history')s.historyOpen=!s.historyOpen;
        else if(key==='others'){s.othersOpen=!s.othersOpen;if(!s.othersOpen)s.focus=null;}
        else if(key==='plan')s.planInfo=!s.planInfo;
        else if(key==='advanced')s.advanced=!s.advanced;
        else if(key==='table')s.tableOpen=!s.tableOpen;
        else if(key==='period'&&['week','4w','3','all'].includes(v)){s.period=v;s.chartPage=0;s.page=0;s.selected=null;selector+=`[data-value="${v}"]`;}
        else if(key==='chartPage'){s.chartPage+=Number(v);s.selected=null;selector+=`[data-value="${v}"]`;}
        else if(key==='page'){s.page+=Number(v);selector+=`[data-value="${v}"]`;}
        else if(key==='week'&&dayNumber(v)!==null){s.selected=v;selector+=`[data-value="${v}"]`;}
        else return;
        refresh(s,selector);
        if(key==='week'&&el.classList.contains('p2v-table-row'))host.querySelector('.p2v-selected-week')?.scrollIntoView({block:'nearest',behavior:'instant'});
      });
    }
    if(state.profile!==profile){state=fresh();viewStates.set(host,state);}
    state.ctx=ctx;
    const t=ctx.t||(sv=>sv),text=(sv,en)=>esc(t(sv,en));
    const label=g=>esc(ctx.muscleLabel?ctx.muscleLabel(g):g);
    const regionLabel=r=>esc(r?(ctx.regionLabel?ctx.regionLabel(r):r):t('Ej angivet','Not specified'));
    const num=n=>Number.isFinite(n)?esc(new Intl.NumberFormat(ctx.locale||'sv-SE',{maximumFractionDigits:1}).format(n)):'–';
    const date=d=>esc(ctx.formatDate?ctx.formatDate(d):d),short=d=>esc(ctx.formatShortDate?ctx.formatShortDate(d):d);
    const arrow=(direction='down')=>`<svg class="p2v-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${direction==='left'?'M15 6 9 12 15 18':direction==='right'?'M9 6 15 12 9 18':'M6 9 12 15 18 9'}"/></svg>`;
    const options=(value,name,selected)=>`<option value="${esc(value)}"${selected?' selected':''}>${esc(name)}</option>`;
    const action=(key,caption,opened,extra='')=>`<button type="button" class="p2v-disclosure ${extra}" data-p2v-action="${key}" aria-expanded="${opened}"><span>${caption}</span>${arrow()}</button>`;
    const pair=(a,p)=>`<strong>${num(a)}</strong><span class="p2v-muted"> / ${num(p)}</span>`;
    const range=state.historyOpen?historyRange(ctx,state.period):historyRange(ctx,'week');
    const rangeKey=[state.period,range.from,range.to].join('|');
    if(state.historyOpen&&state.rangeKey!==rangeKey){state.rangeKey=rangeKey;state.page=0;state.chartPage=0;state.selected=null;}
    // Reuse only within the same render context (UI-only interaction). A new
    // app render provides a fresh context and invalidates the calculated model.
    const modelKey=JSON.stringify([range.from,range.to,ctx.now,state.weight,state.windowWeeks]);
    if(state.model?.ctx!==ctx||state.model?.key!==modelKey){
      state.model={ctx,key:modelKey,result:calculate({data:ctx.data,from:range.from,to:range.to,now:ctx.now,trainingDays:ctx.trainingDays,plannedSets:ctx.plannedSets,indirectWeight:state.weight,windowWeeks:state.windowWeeks})};
    }
    const r=state.model.result;
    const current=r.currentWeek,period=r.period;
    const isActive=g=>g.direct||g.indirect||g.plannedDirect||g.plannedIndirect;
    if(!groupSet.has(state.group))state.group=current.groups.find(g=>g.direct||g.plannedDirect)?.group||period.groups.find(g=>g.direct||g.indirect)?.group||GROUPS[0];
    const gIndex=GROUPS.indexOf(state.group),pg=period.groups[gIndex];
    const bar=(n,p)=>p>0?`<span class="p2v-bar" aria-hidden="true"><i style="width:${Math.min(100,n/p*100)}%"></i></span>`:`<span class="p2v-bar p2v-bar-none" aria-hidden="true"></span>`;
    const stat=(caption,value)=>`<div class="p2v-stat"><span>${caption}</span><strong>${value}</strong></div>`;
    const rir=g=>g.rirCount?`${num(g.avgRir)} <small>(${num(g.rirCount)}/${num(g.rirTotal)} ${text('set','sets')})</small>`:'–';
    const load=g=>ctx.formatKg?esc(ctx.formatKg(g.loggedLoad)):`${num(g.loggedLoad)} kg`;
    const detail=g=>`<div class="p2v-focus">
      <small>${text('Primärt fokus · loggat / planerat','Primary focus · logged / planned')}</small>
      ${g.regions.length?g.regions.map(region=>`<div class="p2v-region"><span>${regionLabel(region.region)}</span>${bar(region.direct,region.plannedDirect)}<span class="p2v-number">${pair(region.direct,region.plannedDirect)}</span></div>`).join(''):`<p class="p2v-note">${text('Inga direkta set eller planerat primärt fokus denna vecka.','No direct sets or planned primary focus this week.')}</p>`}
      <div class="p2v-focus-metrics">${stat(text('Direkta träningsdagar','Direct training days'),num(g.directDays))}${stat(text('Indirekta set','Indirect credits'),pair(g.indirect,g.plannedIndirect))}${stat(text('Snitt-RIR','Average RIR'),rir(g))}${g.legacyDirect||g.legacyIndirect?`<p class="p2v-note">${text('Äldre loggar använder dagens kategorier.','Older logs use current categories.')}</p>`:''}</div></div>`;
    const groupRow=g=>`<div class="p2v-muscle"><button class="p2v-muscle-row" type="button" data-p2v-action="focus" data-value="${esc(g.group)}" aria-expanded="${state.focus===g.group}"><span>${label(g.group)}</span>${bar(g.direct,g.plannedDirect)}<span class="p2v-number">${pair(g.direct,g.plannedDirect)}</span>${arrow()}</button>${state.focus===g.group?detail(g):''}</div>`;
    const active=current.groups.filter(isActive),others=current.groups.filter(g=>!isActive(g));
    const visibleGroups=active.length?active:current.groups;
    const weekPanel=`<section class="p2v-panel p2v-current-panel" aria-label="${text('Denna vecka','This week')}">
      <div class="p2v-titleline"><h3>${text('Denna vecka','This week')}</h3><span>${short(current.from)} – ${short(current.to)}</span></div>
      <div class="p2v-main-number"><strong>${num(current.direct)}</strong>${current.plannedDirect!==null?`<span>${text('av','of')} ${num(current.plannedDirect)}</span>`:''} <small>${text('direkta set','direct sets')}</small></div>
      ${bar(current.direct,current.plannedDirect)}
      <p class="p2v-note">${text('Loggat t.o.m.','Logged through')} ${date(current.actualThrough)}${current.plannedDirect===null?` · ${text('Ingen schemalagd plan','No scheduled plan')}`:''}</p>
      ${action('plan',`<span class="p2v-info-symbol" aria-hidden="true">i</span> ${current.plannedDirect===null?text('Så fungerar veckoplanen','How the weekly plan works'):text('Från dina passmallar','From your workout templates')}${current.autoExercises?` · ${text('Auto ingår','Includes Auto')}`:''}`,state.planInfo,'p2v-plan-info')}
      ${state.planInfo?`<p class="p2v-note">${current.plannedDirect===null?text('Koppla träningsdagar i passmallarna för att visa planerade set.','Assign training days to templates to show planned sets.'):text('Veckoplanen bygger på aktuella passmallar och schemalagda träningsdagar. Den tillämpas inte på äldre veckor.','The weekly plan uses current templates and scheduled training days. It does not apply to historical weeks.')}${current.autoExercises?' '+text('Auto uppskattas med senaste sparade antal set, annars 3.','Auto estimates the latest saved set count, otherwise 3.'):''} ${text('Varje direkt arbetsset räknas en gång; indirekta set visas separat.','Each direct working set is counted once; indirect credits are separate.')}</p>`:''}
      <div class="p2v-list-heading"><h3>${text('Muskelgrupper','Muscle groups')}</h3><small>${text('Loggat / planerat','Logged / planned')}</small></div>
      <div class="p2v-muscles">${visibleGroups.map(groupRow).join('')}</div>
      ${active.length&&others.length?`${action('others',`${text('Övriga muskelgrupper','Other muscle groups')} (${others.length})`,state.othersOpen)}${state.othersOpen?`<div class="p2v-muscles">${others.map(groupRow).join('')}</div>`:''}`:''}
    </section>`;
    let historyBody='';
    if(state.historyOpen){
      const ordered=r.weeks.slice().reverse();
      const pageCount=Math.max(1,Math.ceil(ordered.length/PAGE_SIZE));
      const includeCurrent=state.period==='4w';
      // Show up to five 44px columns in the chart. The four-complete-week
      // shortcut has a separately marked current week, outside its average.
      const chartWeeks=(includeCurrent?[{...current,current:true,partial:true,missing:false,comparable:false,actualFrom:current.from,actualTo:current.actualThrough},...ordered]:ordered);
      const chartPages=Math.max(1,Math.ceil(chartWeeks.length/CHART_SIZE));
      state.chartPage=Math.max(0,Math.min(chartPages-1,state.chartPage));
      state.page=Math.max(0,Math.min(pageCount-1,state.page));
      // When selecting a week in the paged table, show it in the graph too.
      const selectIndex=chartWeeks.findIndex(w=>w.from===state.selected);
      if(selectIndex>=0)state.chartPage=Math.floor(selectIndex/CHART_SIZE);
      const chart=chartWeeks.slice(state.chartPage*CHART_SIZE,(state.chartPage+1)*CHART_SIZE).reverse();
      const currentSelection=chart.find(w=>w.from===state.selected)||chart.filter(w=>!w.missing&&(!includeCurrent||!w.current)).at(-1)||chart.at(-1);
      const selected=currentSelection;
      const bestScale=Math.max(1,...chart.filter(w=>!w.missing).map(w=>w.groups[gIndex].direct));
      const tickStep=Math.max(1,Math.ceil(bestScale/3)),max=tickStep*3;
      const status=w=>w.missing?text('Saknar tidigare loggdata','No earlier log data'):w.current?text('Pågående vecka','Current week'):w.partial?text('Ofullständig vecka','Partial week'):text('Hel vecka','Full week');
      const chartButton=w=>{
        const value=w.groups[gIndex].direct,known=!w.missing,active=selected?.from===w.from;
        return `<button type="button" class="p2v-week-point${active?' is-selected':''}${w.partial?' is-partial':''}${w.missing?' is-missing':''}" data-p2v-action="week" data-value="${w.from}" aria-pressed="${active}" aria-label="${date(w.from)} – ${date(w.to)}: ${known?num(value):'–'} ${text('direkta set','direct sets')}, ${status(w)}"><span class="p2v-track">${known?`<span class="p2v-column" style="height:${value/max*100}%"><span>${num(value)}</span></span>`:'<span class="p2v-missing-marker">–</span>'}</span><small>${short(w.from)}</small></button>`;
      };
      const rowPager=(key,page,pages)=>pages>1?`<div class="p2v-page-controls"><button type="button" class="ghost" data-p2v-action="${key}" data-value="-1"${page===0?' disabled':''} aria-label="${text('Nyare veckor','Newer weeks')}">${arrow('left')}</button><span>${num(page+1)} / ${num(pages)}</span><button type="button" class="ghost" data-p2v-action="${key}" data-value="1"${page+1>=pages?' disabled':''} aria-label="${text('Äldre veckor','Older weeks')}">${arrow('right')}</button></div>`:'';
      const metricGroup=selected?.groups[gIndex];
      const weekDetail=selected?`<div class="p2v-selected-week"><div class="p2v-titleline"><strong>${date(selected.from)} – ${date(selected.to)}</strong><small>${status(selected)}</small></div>${selected.partial?`<small>${text('Visar','Showing')} ${date(selected.actualFrom)} – ${date(selected.actualTo)}</small>`:''}${selected.missing?`<p class="p2v-note">${text('Ingen tidigare loggdata, räknas inte som noll.','No earlier log data; not counted as zero.')}</p>`:`<div class="p2v-focus-metrics">${stat(text('Direkta set','Direct sets'),num(metricGroup.direct))}${stat(text('Direkta träningsdagar','Direct training days'),num(metricGroup.directDays))}${stat(text('Indirekta set','Indirect credits'),num(metricGroup.indirect))}${metricGroup.rirCount?stat(text('Snitt-RIR','Average RIR'),rir(metricGroup)):''}${state.advanced?`${stat(text('Set per direkt träningsdag','Sets per direct training day'),num(metricGroup.avgDirectSetsPerDay))}${stat(text('Indirekta träningsdagar','Indirect training days'),num(metricGroup.indirectDays))}${stat(text('Loggad vikt × reps','Logged weight × reps'),load(metricGroup))}${state.weight!==null?stat(text('Viktade setekvivalenter','Weighted set equivalents'),num(metricGroup.weighted)) : ''}${state.windowWeeks?stat(text('Rullande direkta set/vecka','Rolling direct sets/week'),num(metricGroup.rollingDirect)):''}${state.windowWeeks?stat(text('Rullande indirekta set/vecka','Rolling indirect credits/week'),num(metricGroup.rollingIndirect)):''}`:''}</div>`}</div>`:'';
      const table=state.tableOpen?`<div class="p2v-table"><div class="p2v-table-head"><span>${text('Vecka','Week')}</span><span>${text('Direkt','Direct')}</span><span>${text('Indirekt','Indirect')}</span><span>${text('Dagar','Days')}</span></div>${ordered.slice(state.page*PAGE_SIZE,(state.page+1)*PAGE_SIZE).map(w=>{const g=w.groups[gIndex];return `<button type="button" class="p2v-table-row" data-p2v-action="week" data-value="${w.from}" aria-pressed="${state.selected===w.from}"><span><strong>${short(w.from)} – ${short(w.to)}</strong>${w.partial||w.missing?`<small>${status(w)}</small>`:''}</span><span>${w.missing?'–':num(g.direct)}</span><span>${w.missing?'–':num(g.indirect)}</span><span>${w.missing?'–':num(g.directDays)}</span></button>`;}).join('')}${rowPager('page',state.page,pageCount)}</div>`:'';
      const periodOptions=[['week',t('Denna vecka','This week')],['4w',t('4 hela veckor','4 complete weeks')],['1',t('1 månad','1 month')],['3',t('3 månader','3 months')],['6',t('6 månader','6 months')],['12',t('12 månader','12 months')],['all',t('Alla','All')],['analysis',t('Analysens valda period','Selected analysis period')]];
      const advanced=state.advanced?`<div class="p2v-advanced">
        <label class="p2v-field"><span>${text('Välj annan period','Choose another period')}</span><select data-p2v-control="period">${periodOptions.map(([v,n])=>options(v,n,state.period===v)).join('')}</select></label>
        <label class="p2v-field"><span>${text('Viktning av indirekta set','Indirect set weighting')}</span><select data-p2v-control="weight">${options('off',t('Av','Off'),state.weight===null)}${Array.from({length:101},(_,v)=>options(v,`${v}%`,state.weight===v)).join('')}</select></label>
        <label class="p2v-field"><span>${text('Rullande snitt','Rolling average')}</span><select data-p2v-control="rolling">${options('off',t('Av','Off'),!state.windowWeeks)}${[3,5,10].map(v=>options(v,`${v} ${t('veckor','weeks')}`,state.windowWeeks===v)).join('')}</select></label>
        <h4>${label(state.group)} · ${text('Vald historikperiod','Selected history period')}</h4>
        <div class="p2v-focus-metrics">${stat(text('Direkta set','Direct sets'),num(pg.direct))}${stat(text('Indirekta tillgodoräkningar','Indirect credits'),num(pg.indirect))}${stat(text('Direkta träningsdagar','Direct training days'),num(pg.directDays))}${stat(text('Indirekta träningsdagar','Indirect training days'),num(pg.indirectDays))}${stat(text('Direkta set per direkt träningsdag','Direct sets per direct training day'),num(pg.avgDirectSetsPerDay))}${stat(text('Direkta dagar per hel vecka','Direct days per full week'),num(pg.avgWeeklyDirectDays))}${stat(text('Indirekta set per hel vecka','Indirect credits per full week'),num(pg.avgWeeklyIndirect))}${stat(text('Snitt-RIR','Average RIR'),rir(pg))}${stat(text('Loggad vikt × reps','Logged weight × reps'),load(pg))}${state.weight!==null?stat(text('Viktade setekvivalenter','Weighted set equivalents'),num(pg.weighted)):''}</div>
        <p class="p2v-note">${text('Vikt × reps kan blanda belastningstyper och är inte ett ansträngningsmått. Indirekta krediter är inte extra utförda set.','Weight × reps may mix load types and is not an effort measure. Indirect credits are not extra completed sets.')}${state.weight!==null?' '+text('Viktat = direkta set + indirekta krediter × vald procent.','Weighted = direct sets + indirect credits × selected percentage.'):''}</p>
        ${pg.regions.length?`<h4>${text('Primärt fokus i perioden','Primary focus in period')}</h4>${pg.regions.map(v=>stat(regionLabel(v.region),num(v.direct))).join('')}`:''}
        ${pg.legacyDirect||pg.legacyIndirect?`<p class="p2v-note">${num(pg.legacyDirect)} ${text('direkta set och','direct sets and')} ${num(pg.legacyIndirect)} ${text('indirekta krediter använder dagens klassificering.','indirect credits use current classification.')}</p>`:''}
        <h4>${text('Alla muskelgrupper i perioden','All muscle groups in period')}</h4>
        <div class="p2v-focus-metrics">${stat(text('Direkta arbetsset','Direct working sets'),num(period.direct))}${stat(text('Indirekta krediter','Indirect credits'),num(period.indirectCredits))}${stat(text('Träningsdagar','Training days'),num(period.trainingDays))}</div>
        <p class="p2v-note">${text('Endast hela, avslutade veckor sedan första logg ingår i snittet. Veckor utan logg efter första logg räknas som noll. Rullande snitt kräver hela sammanhängande jämförbara veckor.','Only complete elapsed weeks since the first log count in averages. Empty weeks after first log count as zero. Rolling averages require consecutive complete comparable weeks.')}</p></div>`:'';
      historyBody=`<div class="p2v-history-body">
        <label class="p2v-field"><span>${text('Muskelgrupp','Muscle group')}</span><select data-p2v-control="group">${GROUPS.map(g=>options(g,ctx.muscleLabel?ctx.muscleLabel(g):g,state.group===g)).join('')}</select></label>
        <div class="p2v-period-tabs" role="group" aria-label="${text('Historikperiod','History period')}">${[['week','Vecka','Week'],['4w','4 veckor','4 weeks'],['3','3 mån','3 mo'],['all','Alla','All']].map(([v,sv,en])=>`<button type="button" data-p2v-action="period" data-value="${v}" aria-pressed="${state.period===v}">${text(sv,en)}</button>`).join('')}</div>
        <p class="p2v-note">${r.emptyRange?text('Inga tillgängliga datum','No available dates'):`${date(r.from)} – ${date(r.to)}`}</p>
        <div class="p2v-history-summary"><div><strong>${num(pg.avgWeeklyDirect)}</strong> <small>${text('set / hel vecka','sets / full week')}</small></div><small>${num(r.comparableWeeks)} ${text('hela veckor','complete weeks')}</small></div>
        ${chart.length?`<div class="p2v-chart" role="group" aria-label="${text('Direkta set per kalendervecka','Direct sets per calendar week')}"><div class="p2v-axis">${[3,2,1,0].map(v=>`<span style="top:${(3-v)/3*100}%">${num(v*tickStep)}</span>`).join('')}</div><div class="p2v-plot"><div class="p2v-gridlines" aria-hidden="true"></div>${chart.map(chartButton).join('')}</div></div><p class="p2v-note">${text('Randig: pågående eller ofullständig vecka (inte i snittet).','Striped: current or partial week (excluded from average).')}${includeCurrent?' '+text('Pågående vecka visas utanför vald period.','Current week is shown outside the selected period.'):''}</p>${rowPager('chartPage',state.chartPage,chartPages)}${weekDetail}`:`<p class="p2v-note">${text('Ingen historik i vald period.','No history in the selected period.')}</p>`}
        ${action('table',text('Veckohistorik','Weekly history'),state.tableOpen)}${table}
        ${action('advanced',text('Avancerat','Advanced'),state.advanced)}${advanced}
      </div>`;
    }
    host.innerHTML=`<section class="p2v" aria-label="${text('Analys av träningsvolym','Training volume analysis')}">${weekPanel}<section class="p2v-panel p2v-history-panel">${action('history',`<strong>${text('Volymhistorik','Volume history')}</strong><small>${text('Set per vecka och muskelgrupp','Sets by week and muscle group')}</small>`,state.historyOpen,'p2v-history-toggle')}${historyBody}</section></section>`;
    return r;
  }

  return Object.freeze({calculate, render, historyRange, GROUPS:Object.freeze(GROUPS.slice()), PAGE_SIZE});

});
