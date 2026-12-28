'use strict';

(() => {
  const STORAGE_KEY = 'gymlogg-v1';
  const $ = (id) => document.getElementById(id);

  const els = {
    installBtn: $('installBtn'),
    statExercises: $('statExercises'),
    statWorkouts: $('statWorkouts'),
    statVolume: $('statVolume'),
    exerciseForm: $('exerciseForm'),
    exerciseName: $('exerciseName'),
    exerciseMuscle: $('exerciseMuscle'),
    exerciseList: $('exerciseList'),
    exercisesEmpty: $('exercisesEmpty'),
    logEmpty: $('logEmpty'),
    logForm: $('logForm'),
    selectedExerciseName: $('selectedExerciseName'),
    workoutDate: $('workoutDate'),
    setsContainer: $('setsContainer'),
    addSetBtn: $('addSetBtn'),
    progressEmpty: $('progressEmpty'),
    progressContent: $('progressContent'),
    progressExerciseName: $('progressExerciseName'),
    metricSelect: $('metricSelect'),
    progressionFill: $('progressionFill'),
    progressionText: $('progressionText'),
    progressionChart: $('progressionChart'),
    historyList: $('historyList'),
    demoBtn: $('demoBtn'),
    exportBtn: $('exportBtn'),
    importInput: $('importInput'),
    toast: $('toast'),
  };

  const numberFormat = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 1 });
  const integerFormat = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 0 });
  let toastTimer = null;
  let deferredInstallPrompt = null;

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
    }, 2800);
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

  function selectedExercise() {
    return data.exercises.find((exercise) => exercise.id === data.selectedExerciseId) || null;
  }

  function workoutVolume(workout) {
    return workout.sets.reduce((sum, set) => sum + set.reps * set.weight, 0);
  }

  function renderStats() {
    const totalVolume = data.workouts.reduce((sum, workout) => sum + workoutVolume(workout), 0);
    els.statExercises.textContent = integerFormat.format(data.exercises.length);
    els.statWorkouts.textContent = integerFormat.format(data.workouts.length);
    els.statVolume.textContent = `${integerFormat.format(Math.round(totalVolume))} kg`;
  }

  function renderExercises() {
    els.exercisesEmpty.hidden = data.exercises.length > 0;
    els.exerciseList.innerHTML = data.exercises.map((exercise) => {
      const count = data.workouts.filter((workout) => workout.exerciseId === exercise.id).length;
      const active = exercise.id === data.selectedExerciseId;
      return `
        <div class="exercise-item${active ? ' active' : ''}" data-id="${escapeHtml(exercise.id)}" role="button" tabindex="0" aria-pressed="${active}">
          <div class="exercise-main">
            <strong>${escapeHtml(exercise.name)}</strong>
            <span>${escapeHtml(exercise.muscle || 'Ingen muskelgrupp')} · ${count} ${count === 1 ? 'pass' : 'pass'}</span>
          </div>
          <button type="button" class="delete-exercise-btn" data-delete-id="${escapeHtml(exercise.id)}" aria-label="Ta bort ${escapeHtml(exercise.name)}">Ta bort</button>
        </div>`;
    }).join('');
  }

  function renderLog() {
    const exercise = selectedExercise();
    els.logEmpty.hidden = Boolean(exercise);
    els.logForm.hidden = !exercise;
    els.selectedExerciseName.textContent = exercise ? exercise.name : '';
    if (!els.workoutDate.value) els.workoutDate.value = localDateString();
  }

  function progressionPoints(exerciseId, metric) {
    const byDate = new Map();
    for (const workout of data.workouts.filter((item) => item.exerciseId === exerciseId)) {
      const value = metric === 'volume'
        ? workoutVolume(workout)
        : Math.max(...workout.sets.map((set) => set.weight));
      const previous = byDate.get(workout.date);
      byDate.set(workout.date, previous === undefined
        ? value
        : (metric === 'volume' ? previous + value : Math.max(previous, value)));
    }
    return [...byDate.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, value]) => ({ date, value }));
  }

  function renderProgression() {
    const exercise = selectedExercise();
    const points = exercise ? progressionPoints(exercise.id, els.metricSelect.value) : [];
    const hasData = Boolean(exercise && points.length);

    els.progressEmpty.hidden = hasData;
    els.progressContent.hidden = !hasData;
    if (!hasData) {
      els.progressionChart.innerHTML = '';
      els.progressionFill.style.width = '0%';
      els.progressionText.textContent = '';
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

    els.progressionFill.style.width = `${best > 0 ? Math.min(100, (latest / best) * 100) : 0}%`;
    els.progressionText.textContent =
      `Senaste: ${formatKg(latest)} · Förändring sedan första: ${changeText} (${percentText}) · Bästa: ${formatKg(best)}`;

    els.progressionChart.innerHTML = points.map((point) => {
      const height = best > 0 ? (point.value / best) * 100 : 0;
      const label = `${formatShortDate(point.date)} · ${formatKg(point.value)}`;
      const title = `${formatDate(point.date)}: ${formatKg(point.value)}`;
      return `
        <div class="chart-bar-wrap" title="${escapeHtml(title)}">
          <div class="chart-bar" style="height: ${height}%" title="${escapeHtml(title)}"></div>
          <div class="chart-label">${escapeHtml(label)}</div>
        </div>`;
    }).join('');
  }

  function renderHistory() {
    const exercise = selectedExercise();
    if (!exercise) {
      els.historyList.innerHTML = '<p class="muted">Välj en övning för att se historiken.</p>';
      return;
    }

    const workouts = data.workouts
      .filter((workout) => workout.exerciseId === exercise.id)
      .sort((a, b) => b.date.localeCompare(a.date));

    if (!workouts.length) {
      els.historyList.innerHTML = `<p class="muted">Inga pass loggade för ${escapeHtml(exercise.name)} ännu.</p>`;
      return;
    }

    els.historyList.innerHTML = workouts.map((workout) => `
      <article class="history-item">
        <div class="history-main">
          <strong>${escapeHtml(formatDate(workout.date))}</strong>
          <span>${workout.sets.map((set) => `${set.reps}×${numberFormat.format(set.weight)} kg`).join(' · ')}</span>
          <span>Volym: ${formatKg(workoutVolume(workout))}</span>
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
      const label = row.querySelector('.set-number');
      if (label) label.textContent = `Set ${index + 1}`;
    });
  }

  function createSetRow() {
    const row = document.createElement('div');
    row.className = 'set-row';
    row.innerHTML = `
      <span class="set-number"></span>
      <label><span class="visually-hidden">Reps</span><input class="reps" aria-label="Reps" type="number" min="1" step="1" inputmode="numeric" placeholder="8"></label>
      <label><span class="visually-hidden">Vikt (kg)</span><input class="weight" aria-label="Vikt i kilogram" type="number" min="0" step="0.5" inputmode="decimal" placeholder="60"></label>
      <button type="button" class="remove-set-btn" aria-label="Ta bort set">×</button>`;
    row.querySelector('.remove-set-btn').addEventListener('click', () => {
      if (els.setsContainer.querySelectorAll('.set-row').length <= 1) {
        showToast('Minst ett set måste finnas kvar.');
        return;
      }
      row.remove();
      renumberSets();
    });
    els.setsContainer.appendChild(row);
    renumberSets();
  }

  function resetSets() {
    els.setsContainer.innerHTML = '';
    createSetRow();
    createSetRow();
    createSetRow();
  }

  els.exerciseForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = els.exerciseName.value.trim();
    const muscle = els.exerciseMuscle.value.trim();
    if (!name) {
      showToast('Skriv ett namn på övningen.');
      els.exerciseName.focus();
      return;
    }
    if (data.exercises.some((exercise) => exercise.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'))) {
      showToast('Den övningen finns redan.');
      return;
    }
    const exercise = { id: uid(), name, muscle, createdAt: new Date().toISOString() };
    data.exercises.push(exercise);
    data.selectedExerciseId = exercise.id;
    saveData();
    els.exerciseForm.reset();
    render();
    showToast(`${name} lades till.`);
  });

  els.exerciseList.addEventListener('click', (event) => {
    const deleteButton = event.target.closest('[data-delete-id]');
    if (deleteButton) {
      event.stopPropagation();
      const exercise = data.exercises.find((item) => item.id === deleteButton.dataset.deleteId);
      if (!exercise || !window.confirm(`Ta bort ${exercise.name} och alla dess pass?`)) return;
      data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
      data.workouts = data.workouts.filter((workout) => workout.exerciseId !== exercise.id);
      if (data.selectedExerciseId === exercise.id) {
        data.selectedExerciseId = data.exercises[0]?.id ?? null;
      }
      saveData();
      render();
      showToast(`${exercise.name} togs bort.`);
      return;
    }

    const item = event.target.closest('.exercise-item');
    if (!item) return;
    data.selectedExerciseId = item.dataset.id;
    saveData();
    render();
  });

  els.exerciseList.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const item = event.target.closest('.exercise-item');
    if (!item || event.target.closest('button')) return;
    event.preventDefault();
    data.selectedExerciseId = item.dataset.id;
    saveData();
    render();
  });

  els.addSetBtn.addEventListener('click', createSetRow);

  els.logForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const exercise = selectedExercise();
    if (!exercise) {
      showToast('Välj en övning först.');
      return;
    }
    const date = els.workoutDate.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      showToast('Välj ett giltigt datum.');
      return;
    }

    const sets = [];
    for (const row of els.setsContainer.querySelectorAll('.set-row')) {
      const repsValue = row.querySelector('.reps').value.trim();
      const weightValue = row.querySelector('.weight').value.trim();
      if (!repsValue && !weightValue) continue;
      const reps = Number(repsValue);
      const weight = Number(weightValue);
      if (!Number.isInteger(reps) || reps <= 0 || !Number.isFinite(weight) || weight < 0) {
        showToast('Kontrollera seten: reps ska vara över 0 och vikt minst 0 kg.');
        return;
      }
      sets.push({ reps, weight });
    }

    if (!sets.length) {
      showToast('Fyll i minst ett giltigt set.');
      return;
    }

    data.workouts.push({ id: uid(), exerciseId: exercise.id, date, sets });
    saveData();
    els.workoutDate.value = date;
    resetSets();
    render();
    els.workoutDate.value = date;
    showToast(`Pass för ${exercise.name} sparades.`);
  });

  els.metricSelect.addEventListener('change', renderProgression);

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
      let exercise = data.exercises.find(
        (candidate) => candidate.name.toLocaleLowerCase('sv-SE') === item.name.toLocaleLowerCase('sv-SE'),
      );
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

    saveData();
    render();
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

  els.importInput.addEventListener('change', async () => {
    const file = els.importInput.files?.[0];
    if (!file) return;
    try {
      const imported = sanitizeData(JSON.parse(await file.text()));
      if (!window.confirm('Ersätta all nuvarande Gymlogg-data med den importerade filen?')) return;
      data = imported;
      saveData();
      resetSets();
      els.workoutDate.value = localDateString();
      render();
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

  if ('serviceWorker' in navigator
      && (window.location.protocol === 'https:'
        || window.location.hostname === 'localhost'
        || window.location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  els.workoutDate.value = localDateString();
  resetSets();
  render();
})();
