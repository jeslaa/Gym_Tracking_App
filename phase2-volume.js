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

  const PAGE_SIZE = 15;
  const viewStates = new WeakMap();
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
  function render(host, ctx) {
    if (!host || !ctx) return null;
    let state = viewStates.get(host);
    if (!state) {
      state = {weight:null, windowWeeks:null, page:0, group:null, rangeKey:null, ctx, openGroups:new Set(), groupsOpen:false, historyOpen:false};
      viewStates.set(host, state);
      host.addEventListener('change', event => {
        const control = event.target.closest('[data-p2v-control]');
        if (!control) return;
        const key = control.dataset.p2vControl;
        if (key === 'weight') state.weight = control.value === 'off' ? null : weightPercent(control.value);
        else if (key === 'rolling') state.windowWeeks = windowSize(control.value);
        else if (key === 'group' && groupSet.has(control.value)) { state.group=control.value; state.page=0; }
        else return;
        render(host, state.ctx);
        host.querySelector(`[data-p2v-control="${key}"]`)?.focus({preventScroll:true});
      });
      host.addEventListener('click', event => {
        const toggle = event.target.closest('[data-p2v-section]');
        if (toggle) {
          const key = toggle.dataset.p2vSection;
          if (key === 'groups') state.groupsOpen = !state.groupsOpen;
          else if (key === 'history') state.historyOpen = !state.historyOpen;
          else return;
          render(host, state.ctx);
          host.querySelector(`[data-p2v-section="${key}"]`)?.focus({preventScroll:true});
          return;
        }
        const button = event.target.closest('[data-p2v-page]');
        if (!button || button.disabled) return;
        state.page += Number(button.dataset.p2vPage);
        render(host, state.ctx);
        host.querySelector('[data-p2v-history-title]')?.focus({preventScroll:true});
      });
    }
    state.ctx = ctx;
    if (host.querySelector('details[data-p2v-group]')) state.openGroups = new Set([...host.querySelectorAll('details[data-p2v-group][open]')].map(el=>el.dataset.p2vGroup));
    const range = ctx.range || {};
    const key = [range.from,range.to].map(value=>value instanceof Date ? localDay(value) : value || '').join('|');
    if (state.rangeKey !== key) { state.rangeKey=key; state.page=0; }
    const result = calculate({data:ctx.data, from:range.from, to:range.to, now:ctx.now,
      trainingDays:ctx.trainingDays, plannedSets:ctx.plannedSets, indirectWeight:state.weight, windowWeeks:state.windowWeeks});
    if (!groupSet.has(state.group)) state.group = result.period.groups.find(v=>v.direct||v.indirect)?.group || GROUPS[0];
    const t = ctx.t || (sv=>sv), label = g => esc(ctx.muscleLabel ? ctx.muscleLabel(g) : g);
    const regionLabel = r => esc(r ? ctx.regionLabel ? ctx.regionLabel(r) : r : t('Ej angivet','Not specified'));
    const num = n => Number.isFinite(n) ? esc(new Intl.NumberFormat(ctx.locale || 'sv-SE',{maximumFractionDigits:1}).format(n)) : '–';
    const date = d => esc(ctx.formatDate ? ctx.formatDate(d) : d);
    const short = d => esc(ctx.formatShortDate ? ctx.formatShortDate(d) : d);
    const text = (sv,en) => esc(t(sv,en));
    const setUnit = n => text('set',n===1?'set':'sets');
    const current = result.currentWeek, period = result.period;
    const fmtPair = (actual, planned) => `${num(actual)} / ${planned===null?'–':num(planned)}`;
    const option = (value,name,selected) => `<option value="${esc(value)}"${selected?' selected':''}>${esc(name)}</option>`;
    const weekPages = Math.max(1,Math.ceil(result.weeks.length/PAGE_SIZE));
    state.page = Math.max(0,Math.min(weekPages-1,state.page));
    const ordered = result.weeks.slice().reverse();
    const visible = ordered.slice(state.page*PAGE_SIZE,(state.page+1)*PAGE_SIZE);
    const groupIndex = GROUPS.indexOf(state.group);
    const maxCount = Math.max(1,...visible.map(w=>Math.max(w.groups[groupIndex].direct,w.groups[groupIndex].indirect,w.groups[groupIndex].rollingDirect||0)));
    const legacy = period.legacyDirect || current.legacyDirect;
    const weighted = state.weight !== null;
    const planAvailable = current.scheduledPasses > 0;
    const groupRows = state.groupsOpen ? period.groups.map((g,i)=>{
      const cur = current.groups[i];
      const regionMap = new Map(g.regions.map(r=>[r.region,r]));
      const currentRegion = new Map(cur.regions.map(r=>[r.region,r]));
      const regionRows = [...REGIONS[g.group],''].filter(r=>regionMap.has(r)||currentRegion.has(r)).map(r=>`<div class="p2v-region-row"><span>${regionLabel(r)}</span><strong>${num(regionMap.get(r)?.direct||0)}</strong><span>${fmtPair(currentRegion.get(r)?.direct||0,planAvailable?(currentRegion.get(r)?.plannedDirect||0):null)}</span></div>`).join('');
      const open = state.openGroups.has(g.group);
      return `<details class="p2v-group" data-p2v-group="${esc(g.group)}"${open?' open':''}>
        <summary class="p2v-group-row"><span class="p2v-group-name"><span>${label(g.group)}</span><small>${text('Denna vecka, direkt','This week, direct')}: ${fmtPair(cur.direct,cur.plannedDirect)}</small></span><strong class="p2v-direct">${num(g.direct)}</strong><strong class="p2v-indirect">${num(g.indirect)}</strong><span class="p2v-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg></span></summary>
        <div class="p2v-detail">
          ${weighted?`<p class="p2v-weighted"><strong>${num(g.weighted)}</strong> ${text('viktade setekvivalenter','weighted set equivalents')} · ${text('direkt + ','direct + ')}${num(state.weight)}% ${text('indirekt','indirect')}</p>`:''}
          <div class="p2v-metrics">
            <div><small>${text('Direkta träningstillfällen','Direct training days')}</small><strong>${num(g.directDays)}</strong></div>
            <div><small>${text('Indirekta träningstillfällen','Indirect training days')}</small><strong>${num(g.indirectDays)}</strong></div>
            <div><small>${text('Direkta set per direkt träningsdag','Direct sets per direct training day')}</small><strong>${num(g.avgDirectSetsPerDay)}</strong></div>
            <div><small>${text('Snitt direkt RIR','Avg direct RIR')}</small><strong>${num(g.avgRir)}</strong><small>${num(g.rirCount)} / ${num(g.rirTotal)} ${text('set med egen RIR','sets with individual RIR')}</small></div>
            <div><small>${text('Direkta set / hel vecka','Direct sets / full week')}</small><strong>${num(g.avgWeeklyDirect)}</strong><small>${num(g.comparableWeeks)} ${text('jämförbara veckor','comparable weeks')}</small></div>
            <div><small>${text('Direkta dagar / hel vecka','Direct days / full week')}</small><strong>${num(g.avgWeeklyDirectDays)}</strong></div>
            <div><small>${text('Denna vecka: indirekt loggat / planerat','This week: indirect logged / planned')}</small><strong>${fmtPair(cur.indirect,cur.plannedIndirect)}</strong></div>
            <div><small>${text('Loggad vikt × reps','Logged weight × reps')}</small><strong>${ctx.formatKg ? esc(ctx.formatKg(g.loggedLoad)) : `${num(g.loggedLoad)} kg`}</strong><small>${text('Blandade belastningstyper, ej ansträngningsmått','Mixed load types, not a measure of effort')}</small></div>
          </div>
          ${regionRows?`<div class="p2v-region-head"><span>${text('Primärt fokus','Primary focus')}</span><span>${text('Period','Period')}</span><span>${text('Veckan L/P','Week L/P')}</span></div>${regionRows}`:`<p class="p2v-note">${text('Inga direkta set i perioden eller planerat primärt fokus denna vecka.','No direct sets in this period or planned primary focus this week.')}</p>`}
          ${g.legacyDirect||g.legacyIndirect?`<p class="p2v-note">${num(g.legacyDirect)} ${text('direkta set och','direct sets and')} ${num(g.legacyIndirect)} ${text('indirekta tillgodoräkningar använder dagens klassificering.','indirect credits use today’s classification.')}</p>`:''}
        </div></details>`;
    }).join('') : '';
    const historyRows = state.historyOpen ? visible.map(week=>{
      const g=week.groups[groupIndex];
      const status = week.missing ? text('Saknar tidigare loggdata','No earlier log data') : week.partial ? text('Ofullständig vecka','Partial week') : !g.direct&&!g.indirect ? text('Inga loggade set','No logged sets') : '';
      const chartValue = n => Math.max(0,Math.min(100,100*n/maxCount));
      return `<article class="p2v-week-row${week.missing?' is-missing':''}">
        <div class="p2v-week-label"><strong>${short(week.from)}–${short(week.to)}</strong>${status?`<small>${status}</small>`:''}</div>
        <span class="p2v-direct">${week.missing?'–':num(g.direct)}</span><span class="p2v-indirect">${week.missing?'–':num(g.indirect)}</span><span>${week.missing?'–':num(g.directDays)}</span>
        ${week.missing?'':`<div class="p2v-chart" aria-hidden="true"><div class="p2v-chart-line"><i class="p2v-chart-direct" style="width:${chartValue(g.direct)}%"></i></div><div class="p2v-chart-line"><i class="p2v-chart-indirect" style="width:${chartValue(g.indirect)}%"></i></div>${g.rollingDirect===null?'':`<div class="p2v-chart-line p2v-chart-roll-line"><i class="p2v-chart-roll" style="left:${chartValue(g.rollingDirect)}%"></i></div>`}</div>`}
        ${week.missing?'':`<small class="p2v-week-sub">${text('Set/direkt dag','Sets/direct day')} ${num(g.avgDirectSetsPerDay)} · ${text('RIR','RIR')} ${num(g.avgRir)} (${num(g.rirCount)}/${num(g.rirTotal)})${weighted?` · ${text('Viktat','Weighted')} ${num(g.weighted)}`:''}${state.windowWeeks?` · ${num(state.windowWeeks)} ${text('v snitt direkt','wk avg direct')} ${num(g.rollingDirect)} · ${text('indirekt','indirect')} ${num(g.rollingIndirect)}`:''}</small>`}
      </article>`;
    }).join('') : '';
    const arrow = '<svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg>';
    host.innerHTML = `<section class="p2v" aria-label="${text('Analys av träningsvolym','Training volume analysis')}">
      <section class="p2v-subsection"><button type="button" class="p2v-subsection-toggle" data-p2v-section="groups" aria-expanded="${state.groupsOpen}" aria-controls="p2v-groups-panel"><span><strong>${text('Muskelgrupper och veckoplan','Muscle groups and weekly plan')}</strong><small>${num(period.direct)} ${text('direkta set i perioden','direct sets in period')} · ${text('Veckan','This week')} ${fmtPair(current.direct,current.plannedDirect)}</small></span><span class="p2v-subsection-chevron">${arrow}</span></button>
      <div class="p2v-subsection-body" id="p2v-groups-panel"${state.groupsOpen?'':' hidden'}>${state.groupsOpen?`
      <div class="p2v-period"><small>${text('Vald period','Selected period')}: ${result.emptyRange?text('Inga tillgängliga datum','No available dates'):`${date(result.from)} – ${date(result.to)}`}</small><div class="p2v-summary-grid"><div><strong class="p2v-direct">${num(period.direct)}</strong><span>${text('Direkta arbetsset','Direct working sets')}</span></div><div><strong class="p2v-indirect">${num(period.indirectCredits)}</strong><span>${text('Indirekta tillgodoräkningar','Indirect muscle credits')}</span></div><div><strong>${num(period.trainingDays)}</strong><span>${text('Träningsdagar','Training days')}</span></div></div><p class="p2v-note">${text('Varje arbetsset räknas en gång till sin primära muskelgrupp. Sekundära grupper får egna indirekta tillgodoräkningar, inte extra faktiska set.','Each working set counts once for its primary muscle group. Secondary groups receive separate indirect credits, not extra actual sets.')}</p></div>
      <label class="p2v-control"><span>${text('Viktning av indirekta set','Indirect set weighting')}</span><select data-p2v-control="weight">${option('off',t('Av','Off'),state.weight===null)}${Array.from({length:101},(_,n)=>option(n,`${n}%`,state.weight===n)).join('')}</select></label>
      ${weighted?`<p class="p2v-note">${text('Viktat = direkta set + indirekta tillgodoräkningar × vald procent. Det är en egen beräkning, inte antal utförda set.','Weighted = direct sets + indirect credits × selected percentage. This is a separate estimate, not the number of completed sets.')}</p>`:''}
      <div class="p2v-current"><div class="p2v-current-title"><div><strong>${text('Denna vecka','This week')}</strong><small>${short(current.from)} – ${short(current.to)}</small></div><strong class="p2v-direct">${fmtPair(current.direct,current.plannedDirect)} ${setUnit(current.direct)}</strong></div><small>${text('Direkta set: loggat / planerat (L/P)','Direct sets: logged / planned (L/P)')}</small><p class="p2v-note">${planAvailable?`${num(current.scheduledPasses)} ${text('schemalagda pass. Planen bygger på nuvarande veckoschema och gäller bara denna vecka.','scheduled workouts. Plan uses the current recurring schedule and applies only to this week.')}${current.autoExercises?' '+text('Auto använder senaste sparade antal set, annars 3.','Auto uses the latest saved set count, otherwise 3.'):''}`:text('Inga mallar har schemalagda dagar. Koppla träningsdagar i passmallarna för att visa planen.','No templates have scheduled days. Assign training days to workout templates to see the plan.')}</p></div>
      <div class="p2v-group-head"><span>${text('Muskelgrupp','Muscle group')}</span><span title="${text('Direkta set','Direct sets')}">${text('Direkt','Direct')}</span><span title="${text('Indirekta tillgodoräkningar','Indirect credits')}">${text('Indirekt','Indirect')}</span><span aria-hidden="true"></span></div>
      <div class="p2v-groups">${groupRows}</div>
      ${legacy?`<p class="p2v-note">${text('Äldre loggar saknar sparad muskelklassificering och använder därför dagens uttryckligen valda kategorier.','Older logs lack saved muscle classification and therefore use today’s explicitly assigned categories.')}</p>`:''}
      `:''}</div></section>
      <section class="p2v-subsection"><button type="button" class="p2v-subsection-toggle" data-p2v-section="history" aria-expanded="${state.historyOpen}" aria-controls="p2v-history-panel"><span><strong>${text('Volymhistorik','Volume history')}</strong><small>${num(result.weeks.length)} ${text('veckor i vald period',result.weeks.length===1?'week in selected period':'weeks in selected period')}</small></span><span class="p2v-subsection-chevron">${arrow}</span></button>
      <div class="p2v-subsection-body" id="p2v-history-panel"${state.historyOpen?'':' hidden'}>${state.historyOpen?`<section class="p2v-history"><h3 data-p2v-history-title tabindex="-1">${text('Set-historik per vecka','Weekly set history')}</h3>
        <div class="p2v-history-controls"><label class="p2v-control"><span>${text('Muskelgrupp','Muscle group')}</span><select data-p2v-control="group">${GROUPS.map(g=>option(g,ctx.muscleLabel?ctx.muscleLabel(g):g,state.group===g)).join('')}</select></label><label class="p2v-control"><span>${text('Rullande snitt','Rolling average')}</span><select data-p2v-control="rolling">${option('off',t('Av','Off'),!state.windowWeeks)}${[3,5,10].map(n=>option(n,`${n} ${t('veckor','weeks')}`,state.windowWeeks===n)).join('')}</select></label></div>
        <p class="p2v-note">${text('Historik följer vald period, inte dagens plan. Dagar betyder unika datum med direkta set. Tomma, hela veckor efter första logg räknas som noll loggade set; ofullständiga veckor och veckor utan tidigare loggdata ingår inte i snitt.','History follows the selected period, not today’s plan. Days means distinct dates with direct sets. Empty full weeks after the first log count as zero logged sets; partial weeks and weeks without earlier log data are excluded from averages.')}${state.windowWeeks?' '+text('Rullande snitt kräver hela sammanhängande jämförbara veckor.','Rolling averages require consecutive complete comparable weeks.'):''}</p>
        <div class="p2v-legend" aria-hidden="true"><span><i class="p2v-direct-key"></i>${text('Direkt','Direct')}</span><span><i class="p2v-indirect-key"></i>${text('Indirekt','Indirect')}</span>${state.windowWeeks?`<span><i class="p2v-roll-key"></i>${text('Rullande direkt snitt','Rolling direct avg')}</span>`:''}</div>
        <div class="p2v-week-head"><span>${text('Vecka','Week')}</span><span>${text('Dir.','Dir.')}</span><span>${text('Ind.','Ind.')}</span><span>${text('Dagar','Days')}</span></div>
        <div class="p2v-weeks">${historyRows||`<p class="p2v-note">${text('Ingen historik i vald period.','No history in the selected period.')}</p>`}</div>
        ${result.weeks.length?`<div class="p2v-pager"><button type="button" data-p2v-page="-1"${state.page===0?' disabled':''}>${text('Nyare','Newer')}</button><span aria-live="polite">${num(state.page*PAGE_SIZE+1)}–${num(Math.min((state.page+1)*PAGE_SIZE,result.weeks.length))} ${text('av','of')} ${num(result.weeks.length)}</span><button type="button" data-p2v-page="1"${state.page+1>=weekPages?' disabled':''}>${text('Äldre','Older')}</button></div>`:''}
      </section>`: ''}</div></section></section>`;
    return result;
  }

  return Object.freeze({calculate, render, GROUPS:Object.freeze(GROUPS.slice()), PAGE_SIZE});
});
