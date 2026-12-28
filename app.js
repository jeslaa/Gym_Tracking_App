'use strict';

(() => {
  const STORAGE_KEY = 'gymlogg-v1';
  const APP_VERSION = '3';
  const $ = (id) => document.getElementById(id);

  const els = {
    installBtn: $('installBtn'),
    statExercises: $('statExercises'),
    statWorkouts: $('statWorkouts'),
    statVolume: $('statVolume'),
    exerciseForm: $('exerciseForm'),
    exerciseName: $('exerciseName'),
    exerciseMuscle: $('exerciseMuscle'),
    quickAdd: $('quickAdd'),
    exerciseList: $('exerciseList'),
    exercisesEmpty: $('exercisesEmpty'),
    logSection: $('logSection'),
    logHeading: $('logHeading'),
    logEmpty: $('logEmpty'),
    logForm: $('logForm'),
    selectedExerciseName: $('selectedExerciseName'),
    previousResult: $('previousResult'),
    workoutDate: $('workoutDate'),
    setsContainer: $('setsContainer'),
    addSetBtn: $('addSetBtn'),
    progressEmpty: $('progressEmpty'),
    progressContent: $('progressContent'),
    progressExerciseName: $('progressExerciseName'),
    metricMaxBtn: $('metricMaxBtn'),
    metricVolumeBtn: $('metricVolumeBtn'),
    kpiLatest: $('kpiLatest'),
    kpiChange: $('kpiChange'),
    kpiBest: $('kpiBest'),
    progressionFill: $('progressionFill'),
    progressionText: $('progressionText'),
    progressionChart: $('progressionChart'),
    historyList: $('historyList'),
    historyToggle: $('historyToggle'),
    demoBtn: $('demoBtn'),
    exportBtn: $('exportBtn'),
    importBtn: $('importBtn'),
    importInput: $('importInput'),
    updateBanner: $('updateBanner'),
    updateBtn: $('updateBtn'),
    dismissUpdateBtn: $('dismissUpdateBtn'),
    checkUpdateBtn: $('checkUpdateBtn'),
    appVersion: $('appVersion'),
    toast: $('toast'),
  };

  const numberFormat = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });
  const integerFormat = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 0 });
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let metric = 'maxWeight';
  let historyExpanded = false;
  let setRowCounter = 0;
  let swRegistration = null;
  let updateDismissed = false;
  let updateRequested = false;
  let reloadingForUpdate = false;

  if (els.appVersion) els.appVersion.textContent = `Version ${APP_VERSION}`;

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[char]));
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function sanitizeData(raw) {
    if (!isPlainObject(raw) || !Array.isArray(raw.exercises) || !Array.isArray(raw.workouts)) {
      throw new Error('Ogiltig data');
    }

    const exercises = [];
    const exerciseIds = new Set();
    for (const item of raw.exercises) {
      if (!isPlainObject(item)) continue;
      const name = String(item.name ?? '').trim();
      if (!name) continue;
      const id = String(item.id || uid());
      if (exerciseIds.has(id)) continue;
      exerciseIds.add(id);
      exercises.push({
        id,
        name,
        muscle: String(item.muscle ?? '').trim(),
        createdAt: String(item.createdAt || new Date().toISOString()),
      });
    }

    const workouts = [];
    for (const item of raw.workouts) {
      if (!isPlainObject(item) || !exerciseIds.has(String(item.exerciseId))) continue;
      const date = String(item.date ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(item.sets)) continue;
      const sets = item.sets
        .filter(isPlainObject)
        .map((set) => ({ reps: Number(set.reps), weight: Number(set.weight) }))
        .filter((set) => Number.isInteger(set.reps) && set.reps > 0 && Number.isFinite(set.weight) && set.weight >= 0);
      if (!sets.length) continue;
      workouts.push({ id: String(item.id || uid()), exerciseId: String(item.exerciseId), date, sets });
    }

    const selectedExerciseId = exerciseIds.has(String(raw.selectedExerciseId))
      ? String(raw.selectedExerciseId)
      : (exercises[0]?.id ?? null);

    return { exercises, workouts, selectedExerciseId };
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { exercises: [], workouts: [], selectedExerciseId: null };
      return sanitizeData(JSON.parse(raw));
    } catch {
      return { exercises: [], workouts: [], selectedExerciseId: null };
    }
  }

  let data = loadData();

  function saveData() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch {
      showToast('Kunde inte spara lokalt. Kontrollera lagringsutrymmet.');
      return false;
    }
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.hidden = false;
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('show');
      els.toast.hidden = true;
    }, 3200);
  }

  function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short', year: 'numeric' })
      .format(new Date(year, month - 1, day));
  }

  function formatShortDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat('sv-SE', { day: 'numeric', month: 'short' })
      .format(new Date(year, month - 1, day));
  }

  function formatKg(value) {
    return `${numberFormat.format(value)} kg`;
  }

  function formatWeightInput(value) {
    if (value === '' || value === null || value === undefined) return '';
    return String(value).replace('.', ',');
  }

  function parseDecimal(value) {
    const normalized = String(value ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) return NaN;
    return Number(normalized);
  }

  function selectedExercise() {
    return data.exercises.find((exercise) => exercise.id === data.selectedExerciseId) || null;
  }

  function exerciseWorkouts(exerciseId) {
    return data.workouts
      .map((workout, index) => ({ workout, index }))
      .filter(({ workout }) => workout.exerciseId === exerciseId)
      .sort((a, b) => b.workout.date.localeCompare(a.workout.date) || b.index - a.index)
      .map(({ workout }) => workout);
  }

  function latestWorkout(exerciseId) {
    return exerciseWorkouts(exerciseId)[0] || null;
  }

  function workoutVolume(workout) {
    return workout.sets.reduce((sum, set) => sum + set.reps * set.weight, 0);
  }

  function formatSets(workout) {
    return workout.sets
      .map((set) => `${set.reps}×${numberFormat.format(set.weight)} kg`)
      .join(' · ');
  }

  function sortedExercises() {
    return [...data.exercises].sort((a, b) => {
      const aLatest = latestWorkout(a.id)?.date || a.createdAt.slice(0, 10);
      const bLatest = latestWorkout(b.id)?.date || b.createdAt.slice(0, 10);
      return bLatest.localeCompare(aLatest)
        || b.createdAt.localeCompare(a.createdAt)
        || a.name.localeCompare(b.name, 'sv-SE');
    });
  }

  function renderStats() {
    const totalVolume = data.workouts.reduce((sum, workout) => sum + workoutVolume(workout), 0);
    els.statExercises.textContent = integerFormat.format(data.exercises.length);
    els.statWorkouts.textContent = integerFormat.format(data.workouts.length);
    els.statVolume.textContent = `${integerFormat.format(Math.round(totalVolume))} kg`;
  }

  function renderExercises() {
    els.exercisesEmpty.hidden = data.exercises.length > 0;
    els.exerciseList.innerHTML = sortedExercises().map((exercise) => {
      const workouts = exerciseWorkouts(exercise.id);
      const latest = workouts[0] || null;
      const active = exercise.id === data.selectedExerciseId;
      const lastText = latest
        ? `Senast ${formatShortDate(latest.date)}: ${formatSets(latest)}`
        : 'Inga pass ännu';
      return `
        <article class="exercise-item${active ? ' active' : ''}">
          <button type="button" class="exercise-select" data-select-id="${escapeHtml(exercise.id)}" aria-pressed="${active}">
            <span class="exercise-main">
              <strong>${escapeHtml(exercise.name)}</strong>
              <span>${escapeHtml(exercise.muscle || 'Ingen muskelgrupp')} · ${workouts.length} pass</span>
              <span class="exercise-last">${escapeHtml(lastText)}</span>
            </span>
            ${active ? '<span class="selected-badge">Vald</span>' : ''}
          </button>
          <button type="button" class="delete-exercise-btn" data-delete-id="${escapeHtml(exercise.id)}" aria-label="Ta bort ${escapeHtml(exercise.name)}">Ta bort</button>
        </article>`;
    }).join('');
  }

  function renderLog() {
    const exercise = selectedExercise();
    els.logEmpty.hidden = Boolean(exercise);
    els.logForm.hidden = !exercise;
    els.selectedExerciseName.textContent = exercise ? exercise.name : '';
    if (!els.workoutDate.value) els.workoutDate.value = localDateString();

    if (els.previousResult) {
      const latest = exercise ? latestWorkout(exercise.id) : null;
      els.previousResult.textContent = latest
        ? `Förra: ${formatDate(latest.date)} · ${formatSets(latest)}`
        : '';
      els.previousResult.hidden = !latest;
    }
  }

  function progressionPoints(exerciseId, currentMetric) {
    const byDate = new Map();
    for (const workout of data.workouts.filter((item) => item.exerciseId === exerciseId)) {
      const value = currentMetric === 'volume'
        ? workoutVolume(workout)
        : Math.max(...workout.sets.map((set) => set.weight));
      const previous = byDate.get(workout.date);
      byDate.set(workout.date, previous === undefined
        ? value
        : (currentMetric === 'volume' ? previous + value : Math.max(previous, value)));
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, value }));
  }

  function renderMetricButtons() {
    els.metricMaxBtn?.setAttribute('aria-pressed', String(metric === 'maxWeight'));
    els.metricVolumeBtn?.setAttribute('aria-pressed', String(metric === 'volume'));
    els.metricMaxBtn?.classList.toggle('active', metric === 'maxWeight');
    els.metricVolumeBtn?.classList.toggle('active', metric === 'volume');
  }

  function renderProgression() {
    renderMetricButtons();
    const exercise = selectedExercise();
    const points = exercise ? progressionPoints(exercise.id, metric) : [];
    const hasData = Boolean(exercise && points.length);
    const metricLabel = metric === 'volume' ? 'Total volym' : 'Maxvikt';

    els.progressEmpty.hidden = hasData;
    els.progressContent.hidden = !hasData;
    if (!hasData) {
      els.progressionChart.innerHTML = '';
      els.progressionChart.setAttribute('role', 'img');
      els.progressionChart.setAttribute('aria-label', 'Ingen progression att visa ännu.');
      els.progressionFill.style.width = '0%';
      els.progressionText.textContent = '';
      if (els.kpiLatest) els.kpiLatest.textContent = '–';
      if (els.kpiChange) els.kpiChange.textContent = '–';
      if (els.kpiBest) els.kpiBest.textContent = '–';
      return;
    }

    els.progressExerciseName.textContent = exercise.name;
    const first = points[0].value;
    const latest = points[points.length - 1].value;
    const best = Math.max(...points.map((point) => point.value));
    const change = latest - first;
    const changeText = `${change > 0 ? '+' : ''}${numberFormat.format(change)} kg`;
    const percentText = first === 0
      ? (latest === 0 ? '0 %' : 'ej beräkningsbar från 0')
      : `${change > 0 ? '+' : ''}${numberFormat.format((change / first) * 100)} %`;

    if (els.kpiLatest) els.kpiLatest.textContent = formatKg(latest);
    if (els.kpiChange) els.kpiChange.textContent = `${changeText} (${percentText})`;
    if (els.kpiBest) els.kpiBest.textContent = formatKg(best);

    els.progressionFill.style.width = `${best > 0 ? Math.min(100, (latest / best) * 100) : 0}%`;
    els.progressionText.textContent =
      `${metricLabel} för ${exercise.name}: senaste ${formatKg(latest)}, ` +
      `förändring sedan första ${changeText} (${percentText}), bästa ${formatKg(best)}.`;

    els.progressionChart.setAttribute('role', 'img');
    els.progressionChart.setAttribute(
      'aria-label',
      `Progression för ${exercise.name}, ${metricLabel.toLocaleLowerCase('sv-SE')}: ` +
      `${points.length} ${points.length === 1 ? 'mätpunkt' : 'mätpunkter'}, ` +
      `från ${formatKg(first)} ${formatDate(points[0].date)} till ${formatKg(latest)} ` +
      `${formatDate(points[points.length - 1].date)}. Bästa är ${formatKg(best)}.`,
    );

    els.progressionChart.innerHTML = points.map((point, index) => {
      const height = best > 0 ? (point.value / best) * 100 : 0;
      const isLatest = index === points.length - 1;
      const title = `${formatDate(point.date)}: ${formatKg(point.value)}`;
      return `
        <div class="chart-bar-wrap${isLatest ? ' latest' : ''}" title="${escapeHtml(title)}">
          <div class="chart-value">${escapeHtml(formatKg(point.value))}</div>
          <div class="chart-bar${isLatest ? ' latest' : ''}" style="height: ${height}%" title="${escapeHtml(title)}"></div>
          <div class="chart-label">${escapeHtml(formatShortDate(point.date))}</div>
        </div>`;
    }).join('');

    window.requestAnimationFrame(() => {
      els.progressionChart.scrollLeft = els.progressionChart.scrollWidth;
    });
  }

  function renderHistory() {
    const exercise = selectedExercise();
    const workouts = exercise ? exerciseWorkouts(exercise.id) : [];

    if (els.historyToggle) {
      els.historyToggle.hidden = workouts.length <= 5;
      els.historyToggle.textContent = historyExpanded
        ? 'Visa färre'
        : `Visa alla (${workouts.length})`;
      els.historyToggle.setAttribute('aria-expanded', String(historyExpanded));
    }

    if (!exercise) {
      els.historyList.innerHTML = '<p class="muted">Välj en övning för att se historiken.</p>';
      return;
    }
    if (!workouts.length) {
      els.historyList.innerHTML = `<p class="muted">Inga pass loggade för ${escapeHtml(exercise.name)} ännu.</p>`;
      return;
    }

    const visible = historyExpanded ? workouts : workouts.slice(0, 5);
    els.historyList.innerHTML = visible.map((workout) => `
      <article class="history-item">
        <div class="history-main">
          <strong>${escapeHtml(formatDate(workout.date))}</strong>
          <span>${escapeHtml(formatSets(workout))}</span>
          <span>Volym: ${escapeHtml(formatKg(workoutVolume(workout)))}</span>
        </div>
        <button type="button" class="delete-workout-btn" data-delete-workout-id="${escapeHtml(workout.id)}" aria-label="Ta bort pass ${escapeHtml(formatDate(workout.date))}">Ta bort</button>
      </article>`).join('');
  }

  function render() {
    renderStats();
    renderExercises();
    renderLog();
    renderProgression();
    renderHistory();
  }

  function renumberSets() {
    [...els.setsContainer.querySelectorAll('.set-row')].forEach((row, index) => {
      const number = index + 1;
      row.querySelector('.set-number').textContent = `Set ${number}`;
      row.querySelector('.remove-set-btn')
        .setAttribute('aria-label', `Ta bort set ${number}`);
      row.querySelector('.reps')
        .setAttribute('aria-label', `Reps för set ${number}`);
      row.querySelector('.weight')
        .setAttribute('aria-label', `Vikt i kilogram för set ${number}`);
      row.querySelectorAll('.stepper-btn').forEach((button) => {
        const fieldLabel = button.dataset.field === 'weight' ? 'vikt' : 'reps';
        const direction = Number(button.dataset.step) < 0 ? 'Minska' : 'Öka';
        button.setAttribute('aria-label', `${direction} ${fieldLabel} för set ${number}`);
      });
    });
  }

  function createSetRow(values = {}) {
    setRowCounter += 1;
    const repsId = `set-${setRowCounter}-reps`;
    const weightId = `set-${setRowCounter}-weight`;
    const row = document.createElement('div');
    row.className = 'set-row';
    row.innerHTML = `
      <div class="set-row-head">
        <span class="set-number"></span>
        <button type="button" class="remove-set-btn" aria-label="Ta bort set">×</button>
      </div>
      <div class="set-fields">
        <div class="field-control">
          <label for="${repsId}">Reps</label>
          <button type="button" class="stepper-btn" data-field="reps" data-step="-1" aria-label="Minska reps">−</button>
          <input id="${repsId}" class="reps" type="number" min="1" step="1" inputmode="numeric" placeholder="8" value="${escapeHtml(values.reps ?? '')}">
          <button type="button" class="stepper-btn" data-field="reps" data-step="1" aria-label="Öka reps">+</button>
        </div>
        <div class="field-control">
          <label for="${weightId}">Vikt (kg)</label>
          <button type="button" class="stepper-btn" data-field="weight" data-step="-2.5" aria-label="Minska vikt">−</button>
          <input id="${weightId}" class="weight" type="text" inputmode="decimal" placeholder="60" value="${escapeHtml(formatWeightInput(values.weight ?? ''))}">
          <button type="button" class="stepper-btn" data-field="weight" data-step="2.5" aria-label="Öka vikt">+</button>
        </div>
      </div>`;
    els.setsContainer.appendChild(row);
    renumberSets();
    return row;
  }

  function resetSets(sets = null) {
    els.setsContainer.innerHTML = '';
    if (sets?.length) {
      sets.forEach((set) => createSetRow(set));
    } else {
      createSetRow();
      createSetRow();
      createSetRow();
    }
  }

  function prefillSetsForSelected() {
    const exercise = selectedExercise();
    const latest = exercise ? latestWorkout(exercise.id) : null;
    resetSets(latest?.sets || null);
  }

  function scrollToLog(focusTarget = 'heading') {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    els.logSection?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    if (focusTarget === 'reps') {
      els.setsContainer.querySelector('.reps')?.focus({ preventScroll: true });
    } else if (els.logHeading) {
      if (els.logHeading.tabIndex < 0) els.logHeading.tabIndex = -1;
      els.logHeading.focus({ preventScroll: true });
    }
  }

  function selectExercise(id, { scroll = false, focus = 'heading' } = {}) {
    if (!data.exercises.some((exercise) => exercise.id === id)) return;
    data.selectedExerciseId = id;
    historyExpanded = false;
    saveData();
    render();
    prefillSetsForSelected();
    if (scroll) scrollToLog(focus);
  }

  function findExerciseByName(name) {
    return data.exercises.find(
      (exercise) => exercise.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'),
    ) || null;
  }

  function addOrSelectExercise(name, muscle, { focus = 'heading' } = {}) {
    const existing = findExerciseByName(name);
    if (existing) {
      selectExercise(existing.id, { scroll: true, focus });
      showToast(`${existing.name} vald.`);
      return existing;
    }
    const exercise = { id: uid(), name, muscle, createdAt: new Date().toISOString() };
    data.exercises.push(exercise);
    selectExercise(exercise.id, { scroll: true, focus });
    showToast(`${name} lades till.`);
    return exercise;
  }

  function markInvalid(input, message) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    showToast(message);
  }

  els.exerciseForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = els.exerciseName.value.trim();
    const muscle = els.exerciseMuscle.value.trim();
    if (!name) {
      markInvalid(els.exerciseName, 'Skriv ett namn på övningen.');
      return;
    }
    els.exerciseName.removeAttribute('aria-invalid');
    addOrSelectExercise(name, muscle, { focus: 'heading' });
    els.exerciseForm.reset();
  });

  els.quickAdd?.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || !els.quickAdd.contains(button)) return;
    const name = (button.dataset.name || button.dataset.exercise || button.textContent)
      .trim()
      .replace(/^\+\s*/, '');
    if (!name) return;
    addOrSelectExercise(name, (button.dataset.muscle || '').trim(), { focus: 'reps' });
  });

  els.exerciseList.addEventListener('click', (event) => {
    const deleteButton = event.target.closest('[data-delete-id]');
    if (deleteButton) {
      const exercise = data.exercises.find((item) => item.id === deleteButton.dataset.deleteId);
      if (!exercise || !window.confirm(`Ta bort ${exercise.name} och alla dess pass?`)) return;
      const wasSelected = data.selectedExerciseId === exercise.id;
      data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
      data.workouts = data.workouts.filter((workout) => workout.exerciseId !== exercise.id);
      if (wasSelected) {
        data.selectedExerciseId = sortedExercises()[0]?.id ?? null;
        historyExpanded = false;
      }
      saveData();
      render();
      if (wasSelected) prefillSetsForSelected();
      showToast(`${exercise.name} togs bort.`);
      return;
    }

    const selectButton = event.target.closest('[data-select-id]');
    if (selectButton) {
      selectExercise(selectButton.dataset.selectId, { scroll: true, focus: 'heading' });
    }
  });

  els.setsContainer.addEventListener('click', (event) => {
    const removeButton = event.target.closest('.remove-set-btn');
    if (removeButton) {
      if (els.setsContainer.querySelectorAll('.set-row').length <= 1) {
        showToast('Minst ett set måste finnas kvar.');
        return;
      }
      removeButton.closest('.set-row').remove();
      renumberSets();
      return;
    }

    const stepper = event.target.closest('.stepper-btn');
    if (!stepper) return;
    const row = stepper.closest('.set-row');
    const input = row.querySelector(stepper.dataset.field === 'weight' ? '.weight' : '.reps');
    const step = Number(stepper.dataset.step);
    input.removeAttribute('aria-invalid');

    if (stepper.dataset.field === 'weight') {
      const current = parseDecimal(input.value);
      const next = Math.max(0, Math.round(((Number.isFinite(current) ? current : 0) + step) * 10) / 10);
      input.value = formatWeightInput(next);
    } else {
      const current = Number(input.value);
      const base = Number.isInteger(current) && current > 0 ? current : 0;
      input.value = String(Math.max(1, base + step));
    }
    input.focus({ preventScroll: true });
    input.select?.();
  });

  els.setsContainer.addEventListener('input', (event) => {
    if (event.target.matches('.reps, .weight')) {
      event.target.removeAttribute('aria-invalid');
    }
  });

  els.addSetBtn.addEventListener('click', () => {
    const rows = els.setsContainer.querySelectorAll('.set-row');
    const last = rows[rows.length - 1];
    const row = createSetRow(last ? {
      reps: last.querySelector('.reps').value,
      weight: last.querySelector('.weight').value,
    } : {});
    row.querySelector('.reps').focus({ preventScroll: true });
    row.querySelector('.reps').select?.();
  });

  els.logForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const exercise = selectedExercise();
    if (!exercise) {
      showToast('Välj en övning först.');
      return;
    }

    const date = els.workoutDate.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      markInvalid(els.workoutDate, 'Välj ett giltigt datum.');
      return;
    }
    els.workoutDate.removeAttribute('aria-invalid');

    const sets = [];
    const rows = [...els.setsContainer.querySelectorAll('.set-row')];
    for (const [index, row] of rows.entries()) {
      const repsInput = row.querySelector('.reps');
      const weightInput = row.querySelector('.weight');
      const repsValue = repsInput.value.trim();
      const weightValue = weightInput.value.trim();
      if (!repsValue && !weightValue) continue;

      const reps = /^\d+$/.test(repsValue) ? Number(repsValue) : NaN;
      if (!Number.isInteger(reps) || reps <= 0) {
        markInvalid(repsInput, `Kontrollera reps i set ${index + 1}: minst 1 rep.`);
        return;
      }
      const weight = parseDecimal(weightValue);
      if (!Number.isFinite(weight) || weight < 0) {
        markInvalid(weightInput, `Kontrollera vikt i set ${index + 1}: minst 0 kg, decimalkomma går bra.`);
        return;
      }
      repsInput.removeAttribute('aria-invalid');
      weightInput.removeAttribute('aria-invalid');
      sets.push({ reps, weight });
    }

    if (!sets.length) {
      const firstReps = els.setsContainer.querySelector('.reps');
      if (firstReps) markInvalid(firstReps, 'Fyll i minst ett giltigt set.');
      else showToast('Fyll i minst ett giltigt set.');
      return;
    }

    data.workouts.push({ id: uid(), exerciseId: exercise.id, date, sets });
    saveData();
    render();
    els.workoutDate.value = date;
    resetSets(sets);
    const maxWeight = Math.max(...sets.map((set) => set.weight));
    showToast(`${exercise.name}: ${sets.length} set sparade · max ${formatKg(maxWeight)}.`);
  });

  function setMetric(nextMetric) {
    metric = nextMetric;
    renderProgression();
  }

  els.metricMaxBtn?.addEventListener('click', () => setMetric('maxWeight'));
  els.metricVolumeBtn?.addEventListener('click', () => setMetric('volume'));

  els.historyToggle?.addEventListener('click', () => {
    historyExpanded = !historyExpanded;
    renderHistory();
  });

  els.historyList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete-workout-id]');
    if (!button || !window.confirm('Ta bort det här passet?')) return;
    data.workouts = data.workouts.filter((workout) => workout.id !== button.dataset.deleteWorkoutId);
    saveData();
    render();
    showToast('Passet togs bort.');
  });

  els.demoBtn.addEventListener('click', () => {
    const demo = [
      { name: 'Bänkpress', muscle: 'Bröst', entries: [[21, [[8, 50], [8, 50], [6, 55]]], [14, [[8, 55], [7, 57.5], [6, 60]]], [7, [[8, 60], [8, 60], [6, 62.5]]], [0, [[8, 62.5], [7, 65], [6, 65]]]] },
      { name: 'Knäböj', muscle: 'Ben', entries: [[20, [[8, 60], [8, 60], [6, 65]]], [13, [[8, 65], [7, 70], [6, 70]]], [6, [[8, 70], [8, 72.5], [6, 75]]], [0, [[8, 75], [7, 77.5], [6, 80]]]] },
    ];

    for (const item of demo) {
      let exercise = findExerciseByName(item.name);
      if (!exercise) {
        exercise = { id: uid(), name: item.name, muscle: item.muscle, createdAt: new Date().toISOString() };
        data.exercises.push(exercise);
      }
      for (const [daysAgo, sets] of item.entries) {
        const date = new Date();
        date.setDate(date.getDate() - daysAgo);
        data.workouts.push({
          id: uid(),
          exerciseId: exercise.id,
          date: localDateString(date),
          sets: sets.map(([reps, weight]) => ({ reps, weight })),
        });
      }
      if (item.name === 'Bänkpress') data.selectedExerciseId = exercise.id;
    }

    historyExpanded = false;
    saveData();
    render();
    prefillSetsForSelected();
    showToast('Exempeldata lades till.');
  });

  els.exportBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gymlogg-export-${localDateString()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast('Data exporterades som JSON.');
  });

  els.importBtn?.addEventListener('click', () => els.importInput.click());

  els.importInput.addEventListener('change', async () => {
    const file = els.importInput.files?.[0];
    if (!file) return;
    try {
      const imported = sanitizeData(JSON.parse(await file.text()));
      if (!window.confirm('Ersätta all nuvarande Gymlogg-data med den importerade filen?')) return;
      data = imported;
      historyExpanded = false;
      saveData();
      els.workoutDate.value = localDateString();
      render();
      prefillSetsForSelected();
      showToast('Data importerades.');
    } catch {
      showToast('Kunde inte importera filen. Kontrollera att den är giltig Gymlogg-JSON.');
    } finally {
      els.importInput.value = '';
    }
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    els.installBtn.hidden = false;
  });

  els.installBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice.catch(() => null);
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    els.installBtn.hidden = true;
  });

  function showUpdateBanner() {
    if (!updateDismissed && els.updateBanner) els.updateBanner.hidden = false;
  }

  function watchInstallingWorker(worker) {
    if (!worker) return;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        showUpdateBanner();
      }
    });
  }

  async function checkForUpdate({ manual = false } = {}) {
    if (!('serviceWorker' in navigator) || !swRegistration) {
      if (manual) showToast('Uppdatering kräver den installerade HTTPS-versionen av appen.');
      return;
    }
    try {
      await swRegistration.update();
      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        if (manual) updateDismissed = false;
        showUpdateBanner();
      } else if (swRegistration.installing) {
        watchInstallingWorker(swRegistration.installing);
        if (manual) showToast('En uppdatering laddas ned…');
      } else if (manual) {
        showToast('Du har senaste versionen.');
      }
    } catch {
      if (manual) showToast('Kunde inte kontrollera uppdateringar just nu.');
    }
  }

  els.updateBtn?.addEventListener('click', () => {
    const waitingWorker = swRegistration?.waiting;
    if (!waitingWorker) {
      showToast('Ingen uppdatering väntar just nu.');
      checkForUpdate({ manual: true });
      return;
    }
    updateRequested = true;
    els.updateBtn.disabled = true;
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  });

  els.dismissUpdateBtn?.addEventListener('click', () => {
    updateDismissed = true;
    if (els.updateBanner) els.updateBanner.hidden = true;
  });

  els.checkUpdateBtn?.addEventListener('click', () => checkForUpdate({ manual: true }));

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!updateRequested || reloadingForUpdate) return;
      reloadingForUpdate = true;
      window.location.reload();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
    window.setInterval(() => checkForUpdate(), 30 * 60 * 1000);
  }

  async function registerServiceWorker() {
    try {
      swRegistration = await navigator.serviceWorker.register('sw.js');
      if (swRegistration.waiting && navigator.serviceWorker.controller) showUpdateBanner();
      watchInstallingWorker(swRegistration.installing);
      swRegistration.addEventListener('updatefound', () => {
        watchInstallingWorker(swRegistration.installing);
      });
      await checkForUpdate();
    } catch {
      showToast('Uppdateringar kunde inte aktiveras just nu.');
    }
  }

  if ('serviceWorker' in navigator
      && (window.location.protocol === 'https:'
        || window.location.hostname === 'localhost'
        || window.location.hostname === '127.0.0.1')) {
    if (document.readyState === 'complete') registerServiceWorker();
    else window.addEventListener('load', registerServiceWorker, { once: true });
  }

  els.workoutDate.value = localDateString();
  render();
  prefillSetsForSelected();
})();
