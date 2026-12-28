'use strict';

(() => {
  const STORAGE_KEY = 'gymlogg-v1';
  const APP_VERSION = '11';
  const MUSCLE_GROUPS = ['Bröst', 'Rygg', 'Ben', 'Axlar', 'Armar', 'Mage', 'Övrigt'];
  const DB_NAME = 'gymlogg-db';
  const DB_VERSION = 1;
  const $ = (id) => document.getElementById(id);

  const els = {
    installBtn: $('installBtn'),
    overviewView: $('overviewView'),
    exerciseView: $('exerciseView'),
    categoriesView: $('categoriesView'),
    categoriesHeading: $('categoriesHeading'),
    categoriesEmpty: $('categoriesEmpty'),
    categoryList: $('categoryList'),
    bottomNav: $('bottomNav'),
    navOverview: $('navOverview'),
    navCategories: $('navCategories'),
    navStopwatch: $('navStopwatch'),
    stopwatchView: $('stopwatchView'),
    stopwatchHeading: $('stopwatchHeading'),
    stopwatchDisplay: $('stopwatchTime'),
    stopwatchStartBtn: $('stopwatchStartPause'),
    stopwatchLapBtn: $('stopwatchLap'),
    stopwatchResetBtn: $('stopwatchReset'),
    stopwatchStatus: $('stopwatchStatus'),
    lapEmpty: $('lapEmpty'),
    lapList: $('lapList'),
    editExerciseBtn: $('editExerciseBtn'),
    editExerciseBackdrop: $('editExerciseBackdrop'),
    editExerciseDialog: $('editExerciseDialog'),
    editExerciseForm: $('editExerciseForm'),
    editExerciseName: $('editExerciseName'),
    editExerciseMuscle: $('editExerciseMuscle'),
    editExerciseCancel: $('editExerciseCancel'),
    editExerciseSave: $('editExerciseSave'),
    editWorkoutBackdrop: $('editWorkoutBackdrop'),
    editWorkoutDialog: $('editWorkoutDialog'),
    editWorkoutTitle: $('editWorkoutTitle'),
    editWorkoutForm: $('editWorkoutForm'),
    editWorkoutDate: $('editWorkoutDate'),
    editWorkoutSets: $('editWorkoutSets'),
    editWorkoutNote: $('editWorkoutNote'),
    editWorkoutAddSetBtn: $('editWorkoutAddSetBtn'),
    editWorkoutCancel: $('editWorkoutCancel'),
    editWorkoutSave: $('editWorkoutSave'),
    quickLogBackdrop: $('quickLogBackdrop'),
    quickLogDialog: $('quickLogDialog'),
    quickLogTitle: $('quickLogTitle'),
    quickLogMeta: $('quickLogMeta'),
    quickLogForm: $('quickLogForm'),
    quickLogDate: $('quickLogDate'),
    quickLogSets: $('quickLogSets'),
    quickLogNote: $('quickLogNote'),
    quickAddSetBtn: $('quickAddSetBtn'),
    quickLogCancel: $('quickLogCancel'),
    quickLogSave: $('quickLogSave'),
    backBtn: $('backBtn'),
    detailTitle: $('detailTitle'),
    detailMeta: $('detailMeta'),
    storageInfo: $('storageInfo'),
    exerciseForm: $('exerciseForm'),
    exerciseName: $('exerciseName'),
    exerciseMuscle: $('exerciseMuscle'),
    logSection: $('logSection'),
    logHeading: $('logHeading'),
    logEmpty: $('logEmpty'),
    logForm: $('logForm'),
    selectedExerciseName: $('selectedExerciseName'),
    previousResult: $('previousResult'),
    workoutDate: $('workoutDate'),
    workoutNote: $('workoutNote'),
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
    toastMessage: $('toastMessage'),
    toastActionBtn: $('toastActionBtn'),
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
  let db = null;
  let usingIndexedDb = false;
  let currentView = 'overview';
  let overviewScrollY = 0;
  let categoriesScrollY = 0;
  let returnView = 'overview';
  let pendingDetailFocus = 'heading';
  let toastAction = null;
  let quickLogExerciseId = null;
  let quickLogReturnFocus = null;
  let quickLogSaving = false;
  let editExerciseReturnFocus = null;
  let editWorkoutId = null;
  let editWorkoutReturnFocus = null;
  let stopwatchTimer = null;
  let stopwatch = loadStopwatch();

  if (els.appVersion) els.appVersion.textContent = `Version ${APP_VERSION}`;
  document.documentElement.style.overflowX = 'clip';
  if (document.body) document.body.style.overflowX = 'clip';
  const syncVisualViewport = () => {
    const vv = window.visualViewport;
    const height = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--visual-height', `${Math.round(height)}px`);
    document.body?.classList.toggle('keyboard-open', Boolean(vv && vv.height < window.innerHeight * 0.75));
  };
  syncVisualViewport();
  window.visualViewport?.addEventListener('resize', syncVisualViewport);
  window.addEventListener('orientationchange', syncVisualViewport);
  const mainEl = document.querySelector('main');
  if (mainEl) { mainEl.inert = true; mainEl.setAttribute('aria-busy', 'true'); }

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

  function muscleKey(value) {
    return String(value ?? '').toLocaleLowerCase('sv-SE').trim().replace(/\s+/g, ' ');
  }

  function inferMuscleFromName(name) {
    const n = muscleKey(name);
    if (!n) return null;
    const rules = [
      ['Mage', ['benlyft', 'planka', 'crunch', 'situp', 'sit-up', 'russian twist', 'maghjul', 'dead bug']],
      ['Ben', ['rumänsk', 'romanian deadlift', 'hip thrust', 'benpress', 'leg press', 'benspark', 'leg extension', 'lårcurl', 'leg curl', 'vadpress', 'calf raise', 'hack squat', 'utfall', 'lunge', 'knäböj', 'squat', 'benböj', 'glute bridge']],
      ['Rygg', ['latsdrag', 'lat pulldown', 'pulldown', 'marklyft', 'deadlift', 'rodd', 'pull-up', 'pullup', 'pull up', 'chins', 'chin-up', 'ryggresning', 'back extension', 'hyperextension']],
      ['Axlar', ['axelpress', 'shoulder press', 'militärpress', 'sidolyft', 'lateral raise', 'face pull', 'shrugs', 'shrug', 'omvänd fly', 'omvända flyes', 'reverse fly', 'axel']],
      ['Bröst', ['bänkpress', 'bench press', 'lutande press', 'incline press', 'hantelpress', 'bröstpress', 'chest press', 'pec deck', 'flyes', 'armhävning', 'push-up', 'pushup']],
      ['Armar', ['biceps', 'hammercurl', 'triceps', 'fransk press', 'pushdown', 'dips', 'underarm', 'curl']],
      ['Mage', ['mage', 'core', 'abs', 'bål']],
      ['Ben', ['ben', 'lår', 'vad', 'rumpa', 'glute']],
      ['Rygg', ['rygg', 'lats']],
      ['Bröst', ['bröst']],
      ['Armar', ['arm']],
    ];
    for (const [group, keywords] of rules) {
      if (keywords.some((keyword) => n.includes(keyword))) return group;
    }
    return null;
  }

  function normalizeMuscle(value, exerciseName = '') {
    const key = muscleKey(value);
    const canonical = MUSCLE_GROUPS.find((group) => muscleKey(group) === key);
    if (canonical) return canonical;
    if (key) {
      const synonyms = [
        ['Mage', ['bål', 'core', 'abs', 'mage', 'buk', 'abdominal']],
        ['Bröst', ['chest', 'pectoral', 'bröst']],
        ['Rygg', ['back', 'lats', 'latissimus', 'rygg']],
        ['Ben', ['legs', 'leg', 'quads', 'quadriceps', 'hamstrings', 'hamstring', 'lår', 'vader', 'vad', 'rumpa', 'glutes', 'glute', 'ben']],
        ['Axlar', ['shoulders', 'shoulder', 'delts', 'delt', 'axlar', 'axel']],
        ['Armar', ['arms', 'underarmar', 'underarm', 'biceps', 'triceps', 'arm']],
      ];
      for (const [group, keywords] of synonyms) {
        if (keywords.some((keyword) => key.includes(keyword))) return group;
      }
    }
    return inferMuscleFromName(exerciseName) || 'Övrigt';
  }

  function normalizeNote(value) {
    return String(value ?? '').trim().slice(0, 500);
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
        muscle: normalizeMuscle(item.muscle, name),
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
      const workout = { id: String(item.id || uid()), exerciseId: String(item.exerciseId), date, sets };
      const note = normalizeNote(item.note);
      if (note) workout.note = note;
      workouts.push(workout);
    }

    const selectedExerciseId = exerciseIds.has(String(raw.selectedExerciseId))
      ? String(raw.selectedExerciseId)
      : (exercises[0]?.id ?? null);

    return { exercises, workouts, selectedExerciseId };
  }

  let data = { exercises: [], workouts: [], selectedExerciseId: null };

  function compactExercise(exercise) {
    const created = Date.parse(exercise.createdAt);
    const record = { i: exercise.id, n: exercise.name, m: exercise.muscle || 'Övrigt' };
    if (Number.isFinite(created)) record.c = created;
    return record;
  }

  function compactWorkout(workout) {
    const record = {
      i: workout.id,
      x: workout.exerciseId,
      d: workout.date,
      s: workout.sets.map((set) => [set.reps, set.weight]),
    };
    const note = normalizeNote(workout.note);
    if (note) record.n = note;
    return record;
  }

  function expandData(exercises, workouts, selectedExerciseId) {
    return sanitizeData({
      exercises: exercises.map((item) => ({
        id: item.i,
        name: item.n,
        muscle: item.m || '',
        createdAt: item.c ? new Date(item.c).toISOString() : new Date().toISOString(),
      })),
      workouts: workouts.map((item) => ({
        id: item.i,
        exerciseId: item.x,
        date: item.d,
        note: item.n,
        sets: Array.isArray(item.s)
          ? item.s.map((set) => Array.isArray(set)
            ? { reps: set[0], weight: set[1] }
            : set)
          : [],
      })),
      selectedExerciseId,
    });
  }

  function parseLegacyData() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return sanitizeData(JSON.parse(raw));
    } catch {
      if (raw) {
        try {
          localStorage.setItem(`${STORAGE_KEY}-corrupt-${Date.now()}`, raw);
          localStorage.removeItem(STORAGE_KEY);
        } catch { /* backup is best effort */ }
      }
      return { exercises: [], workouts: [], selectedExerciseId: null };
    }
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB saknas'));
        return;
      }
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('exercises')) {
          database.createObjectStore('exercises', { keyPath: 'i' });
        }
        if (!database.objectStoreNames.contains('workouts')) {
          const workouts = database.createObjectStore('workouts', { keyPath: 'i' });
          workouts.createIndex('x', 'x', { unique: false });
          workouts.createIndex('d', 'd', { unique: false });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'k' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB-fel'));
      request.onblocked = () => reject(new Error('IndexedDB blockerad'));
    });
  }

  function idbRequest(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('IndexedDB-fel'));
    });
  }

  async function readDatabase() {
    const tx = db.transaction(['exercises', 'workouts', 'meta'], 'readonly');
    const [exercises, workouts, selected] = await Promise.all([
      idbRequest(tx.objectStore('exercises').getAll()),
      idbRequest(tx.objectStore('workouts').getAll()),
      idbRequest(tx.objectStore('meta').get('selected')),
    ]);
    return { exercises, workouts, selectedExerciseId: selected?.v ?? null };
  }

  function writeDatabase() {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['exercises', 'workouts', 'meta'], 'readwrite');
      const exercises = tx.objectStore('exercises');
      const workouts = tx.objectStore('workouts');
      const meta = tx.objectStore('meta');
      exercises.clear();
      workouts.clear();
      meta.clear();
      data.exercises.forEach((exercise) => exercises.put(compactExercise(exercise)));
      data.workouts.forEach((workout) => workouts.put(compactWorkout(workout)));
      meta.put({ k: 'selected', v: data.selectedExerciseId });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB-fel'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB avbruten'));
    });
  }

  async function updateStorageInfo() {
    if (!els.storageInfo) return;
    const compact = {
      e: data.exercises.map(compactExercise),
      w: data.workouts.map(compactWorkout),
      s: data.selectedExerciseId,
    };
    const bytes = new Blob([JSON.stringify(compact)]).size;
    const kb = bytes / 1024;
    let text = `Data: ca ${numberFormat.format(kb)} KB lokalt i ${usingIndexedDb ? 'databasen' : 'webbläsaren'}`;
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage) {
        text += ` · totalt ca ${numberFormat.format(estimate.usage / 1024)} KB använt av appen`;
      }
    } catch { /* estimate is optional */ }
    els.storageInfo.textContent = text;
  }

  async function saveData() {
    try {
      if (usingIndexedDb && db) {
        await writeDatabase();
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      }
      updateStorageInfo();
      return true;
    } catch {
      showToast('Kunde inte spara lokalt. Kontrollera lagringsutrymmet.');
      return false;
    }
  }

  async function initData() {
    try { await navigator.storage?.persist?.(); } catch { /* best effort */ }
    try {
      db = await openDatabase();
      usingIndexedDb = true;
      const stored = await readDatabase();
      if (stored.exercises.length || stored.workouts.length || stored.selectedExerciseId) {
        data = expandData(stored.exercises, stored.workouts, stored.selectedExerciseId);
      } else {
        const legacy = parseLegacyData();
        if (legacy) {
          data = legacy;
          await writeDatabase();
          const verified = await readDatabase();
          if (verified.exercises.length !== data.exercises.length
              || verified.workouts.length !== data.workouts.length) {
            throw new Error('Migreringen kunde inte verifieras');
          }
          try { localStorage.removeItem(STORAGE_KEY); } catch { /* migrated data is in IndexedDB */ }
        }
      }
    } catch {
      usingIndexedDb = false;
      db = null;
      data = parseLegacyData() || { exercises: [], workouts: [], selectedExerciseId: null };
    }
    updateStorageInfo();
  }

  function hideToast() {
    if (!els.toast) return;
    els.toast.classList.remove('show');
    els.toast.hidden = true;
    toastAction = null;
    if (els.toastActionBtn) els.toastActionBtn.hidden = true;
  }

  function showToast(message, action = null) {
    if (!els.toast) return;
    toastAction = action?.onClick || null;
    if (els.toastMessage) els.toastMessage.textContent = message;
    else els.toast.textContent = message;
    if (els.toastActionBtn) {
      els.toastActionBtn.textContent = action?.label || 'Ångra';
      els.toastActionBtn.hidden = !toastAction;
    }
    els.toast.hidden = false;
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, action ? 8000 : 3200);
  }

  els.toastActionBtn?.addEventListener('click', async () => {
    const action = toastAction;
    hideToast();
    if (action) await action();
  });

  function snapshotData() {
    return JSON.parse(JSON.stringify(data));
  }

  async function restoreSnapshot(snapshot, message) {
    data = JSON.parse(JSON.stringify(snapshot));
    historyExpanded = false;
    if (!await saveData()) return;
    render();
    prefillSetsForSelected();
    showToast(message);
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


  function sparklineSvg(exerciseId) {
    const points = progressionPoints(exerciseId, 'maxWeight');
    if (points.length < 2) return '';
    const width = 96;
    const height = 32;
    const pad = 3;
    const values = points.map((point) => point.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const coords = points.map((point, index) => {
      const x = pad + (index / (points.length - 1)) * (width - pad * 2);
      const y = height - pad - ((point.value - min) / span) * (height - pad * 2);
      return [x, y];
    });
    const line = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
    const [lastX, lastY] = coords[coords.length - 1];
    return `<svg class="exercise-sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="display:block;max-width:100%;height:auto" aria-hidden="true" focusable="false">
      <polygon class="sparkline-area" points="${area}"></polygon>
      <polyline class="sparkline-line" points="${line}"></polyline>
      <circle class="sparkline-latest" cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3"></circle>
    </svg>`;
  }

  function trendText(exerciseId) {
    const points = progressionPoints(exerciseId, 'maxWeight');
    if (!points.length) return 'Ingen progression ännu';
    if (points.length === 1) return `Start ${formatKg(points[0].value)}`;
    const change = points[points.length - 1].value - points[0].value;
    const sign = change > 0 ? '+' : '';
    return `${sign}${numberFormat.format(change)} kg sedan start`;
  }

  function exerciseCardHtml(exercise, { showMuscle = true } = {}) {
    const workouts = exerciseWorkouts(exercise.id);
    const latest = workouts[0] || null;
    const active = exercise.id === data.selectedExerciseId;
    const lastText = latest
      ? `Senast ${formatShortDate(latest.date)}: ${formatSets(latest)}`
      : 'Inga pass ännu';
    const meta = showMuscle
      ? `${exercise.muscle || 'Övrigt'} · ${workouts.length} pass`
      : `${workouts.length} pass`;
    return `
        <article class="exercise-item exercise-card${active ? ' active' : ''}">
          <button type="button" class="exercise-select" data-select-id="${escapeHtml(exercise.id)}" aria-pressed="${active}" aria-label="Öppna ${escapeHtml(exercise.name)}">
            <span class="exercise-main exercise-card-main">
              <strong class="exercise-name truncate" title="${escapeHtml(exercise.name)}">${escapeHtml(exercise.name)}</strong>
              <span class="exercise-meta truncate">${escapeHtml(meta)}</span>
              <span class="exercise-last truncate">${escapeHtml(lastText)}</span>
              <span class="exercise-trend truncate">${escapeHtml(trendText(exercise.id))}</span>
              ${sparklineSvg(exercise.id)}
            </span>
            ${active ? '<span class="selected-badge">Vald</span>' : ''}
            <span class="exercise-chevron" aria-hidden="true">›</span>
          </button>
          <button type="button" class="log-workout-btn" data-log-id="${escapeHtml(exercise.id)}" aria-label="Logga pass för ${escapeHtml(exercise.name)}">+ Logga pass</button>
          <button type="button" class="delete-exercise-btn" data-delete-id="${escapeHtml(exercise.id)}" aria-label="Ta bort ${escapeHtml(exercise.name)}">Ta bort</button>
        </article>`;
  }


  function renderCategories() {
    const categoryList = els.categoryList || $('categoryList');
    if (!categoryList) return;
    const categoriesEmpty = els.categoriesEmpty || $('categoriesEmpty');
    if (categoriesEmpty) categoriesEmpty.hidden = data.exercises.length > 0;
    const sorted = sortedExercises();
    categoryList.innerHTML = MUSCLE_GROUPS.map((group) => {
      const exercises = sorted.filter(
        (exercise) => normalizeMuscle(exercise.muscle, exercise.name) === group,
      );
      const countText = exercises.length === 1 ? '1 övning' : `${exercises.length} övningar`;
      const body = exercises.length
        ? `<div class="exercise-list category-exercise-list">${exercises.map((exercise) => exerciseCardHtml(exercise, { showMuscle: false })).join('')}</div>`
        : '<p class="category-empty muted">Inga övningar ännu</p>';
      return `
        <section class="category-section" aria-label="${escapeHtml(group)}">
          <div class="category-heading">
            <h3 class="category-title">${escapeHtml(group)}</h3>
            <span class="category-count">${escapeHtml(countText)}</span>
          </div>
          ${body}
        </section>`;
    }).join('');
  }

  function renderDetail() {
    const exercise = selectedExercise();
    if (els.detailTitle) {
      els.detailTitle.textContent = exercise ? exercise.name : 'Övning';
      els.detailTitle.classList.add('truncate');
      els.detailTitle.title = exercise ? exercise.name : '';
      if (els.detailTitle.tabIndex < 0) els.detailTitle.tabIndex = -1;
    }
    if (els.detailMeta) {
      const latest = exercise ? latestWorkout(exercise.id) : null;
      els.detailMeta.textContent = exercise
        ? `${exercise.muscle || 'Övrigt'} · ${latest ? `Senast ${formatDate(latest.date)}: ${formatSets(latest)}` : 'Inga pass ännu'}`
        : '';
    }
    if (els.editExerciseBtn) els.editExerciseBtn.disabled = !exercise;
    if (els.backBtn) {
      els.backBtn.textContent = returnView === 'categories' ? '‹ Muskelgrupper' : '‹ Ny övning';
    }
  }

  function renderLog() {
    const exercise = selectedExercise();
    if (els.logEmpty) els.logEmpty.hidden = Boolean(exercise);
    if (els.logForm) els.logForm.hidden = !exercise;
    if (els.selectedExerciseName) { els.selectedExerciseName.textContent = exercise ? exercise.name : ''; els.selectedExerciseName.classList.add('truncate'); }
    if (els.workoutDate && !els.workoutDate.value) els.workoutDate.value = localDateString();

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


  function niceStep(rawStep) {
    const power = 10 ** Math.floor(Math.log10(rawStep || 1));
    const normalized = rawStep / power;
    const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
    return nice * power;
  }

  function chartDomain(points) {
    const values = points.map((point) => point.value);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (min === max) {
      const pad = Math.max(2.5, Math.abs(max) * 0.1);
      min -= pad;
      max += pad;
    } else {
      const pad = (max - min) * 0.15;
      min -= pad;
      max += pad;
    }
    min = Math.max(0, min);
    const step = niceStep((max - min) / 3 || 1);
    const domainMin = Math.max(0, Math.floor(min / step) * step);
    const domainMax = Math.ceil(max / step) * step;
    const ticks = [];
    for (let value = domainMin; value <= domainMax + step / 100; value += step) {
      ticks.push(Math.round(value * 1000) / 1000);
    }
    return { min: domainMin, max: domainMax === domainMin ? domainMin + step : domainMax, ticks };
  }

  function formatAxisValue(value) {
    if (value >= 1000) return `${numberFormat.format(value / 1000)}k`;
    return numberFormat.format(value);
  }

  function formatDayMonth(dateString) {
    const [, month, day] = dateString.split('-').map(Number);
    return `${day}/${month}`;
  }

  function smoothPath(coords, minY, maxY) {
    if (coords.length < 3) {
      return coords.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    }
    const clampY = (y) => Math.min(maxY, Math.max(minY, y));
    let path = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const p0 = coords[i - 1] || coords[i];
      const p1 = coords[i];
      const p2 = coords[i + 1];
      const p3 = coords[i + 2] || p2;
      const cp1 = [p1[0] + (p2[0] - p0[0]) / 6, clampY(p1[1] + (p2[1] - p0[1]) / 6)];
      const cp2 = [p2[0] - (p3[0] - p1[0]) / 6, clampY(p2[1] - (p3[1] - p1[1]) / 6)];
      path += ` C${cp1[0].toFixed(1)},${cp1[1].toFixed(1)} ${cp2[0].toFixed(1)},${cp2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return path;
  }

  function renderLineChart(points, exerciseId) {
    const width = 360;
    const height = 220;
    const margin = { left: 38, right: 14, top: 16, bottom: 30 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const baseline = margin.top + plotHeight;
    const domain = chartDomain(points);
    const times = points.map((point) => Date.parse(`${point.date}T00:00:00Z`));
    const minTime = Math.min(...times);
    const maxTime = Math.max(...times);
    const coords = points.map((point, index) => {
      const x = points.length === 1 || minTime === maxTime
        ? margin.left + plotWidth / 2
        : margin.left + ((times[index] - minTime) / (maxTime - minTime)) * plotWidth;
      const y = margin.top + (1 - (point.value - domain.min) / (domain.max - domain.min)) * plotHeight;
      return [x, y];
    });
    const gradientId = `progressionGradient-${String(exerciseId).replace(/[^A-Za-z0-9_-]/g, '')}`;
    const grid = domain.ticks.map((tick) => {
      const y = margin.top + (1 - (tick - domain.min) / (domain.max - domain.min)) * plotHeight;
      return `<line class="chart-gridline" x1="${margin.left}" y1="${y.toFixed(1)}" x2="${width - margin.right}" y2="${y.toFixed(1)}"></line>
        <text class="chart-axis-label chart-y-label" x="${margin.left - 8}" y="${y.toFixed(1)}" text-anchor="end" dominant-baseline="middle">${escapeHtml(formatAxisValue(tick))}</text>`;
    }).join('');
    const labelIndexes = [...new Set(
      Array.from({ length: Math.min(5, points.length) }, (_, i) =>
        Math.round(i * (points.length - 1) / Math.max(1, Math.min(5, points.length) - 1))),
    )];
    const xLabels = labelIndexes.map((index) => {
      const anchor = index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle';
      return `<text class="chart-axis-label chart-x-label" x="${coords[index][0].toFixed(1)}" y="${height - 8}" text-anchor="${anchor}">${escapeHtml(formatDayMonth(points[index].date))}</text>`;
    }).join('');
    const latestIndex = points.length - 1;
    const [latestX, latestY] = coords[latestIndex];
    const latestLabelY = latestY < margin.top + 24 ? latestY + 24 : latestY - 14;
    let body = '';
    if (points.length === 1) {
      body = `<text class="chart-single-text" x="${width / 2}" y="${margin.top + 18}" text-anchor="middle">Logga ett pass till för att se progressionen</text>`;
    } else {
      const line = smoothPath(coords, margin.top, baseline);
      const area = `${line} L${coords[latestIndex][0].toFixed(1)},${baseline} L${coords[0][0].toFixed(1)},${baseline} Z`;
      body = `<path class="chart-area" d="${area}" fill="url(#${gradientId})"></path>
        <path class="chart-line" d="${line}"></path>`;
    }
    const pointRadius = points.length > 24 ? 2.5 : 3;
    const dots = coords.map(([x, y], index) => index === latestIndex ? '' :
      `<circle class="chart-point" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${pointRadius}"></circle>`).join('');
    return `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid meet" style="display:block;width:100%;max-width:100%;height:auto" aria-hidden="true" focusable="false">
      <defs><linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#A6E86B" stop-opacity="0.28"></stop>
        <stop offset="100%" stop-color="#A6E86B" stop-opacity="0"></stop>
      </linearGradient></defs>
      <text class="chart-axis-label chart-unit" x="${margin.left - 8}" y="10" text-anchor="end">kg</text>
      ${grid}${body}${dots}
      <circle class="chart-point-latest chart-latest-ring" cx="${latestX.toFixed(1)}" cy="${latestY.toFixed(1)}" r="7"></circle>
      <circle class="chart-point chart-point-latest-dot" cx="${latestX.toFixed(1)}" cy="${latestY.toFixed(1)}" r="3.5"></circle>
      <text class="chart-latest-value" x="${latestX.toFixed(1)}" y="${latestLabelY.toFixed(1)}" text-anchor="${latestX > width - 44 ? 'end' : 'middle'}">${escapeHtml(formatKg(points[latestIndex].value))}</text>
      ${xLabels}
    </svg>`;
  }

  function renderProgression() {
    renderMetricButtons();
    const exercise = selectedExercise();
    const points = exercise ? progressionPoints(exercise.id, metric) : [];
    const hasData = Boolean(exercise && points.length);
    const metricLabel = metric === 'volume' ? 'Total volym' : 'Maxvikt';

    if (els.progressEmpty) els.progressEmpty.hidden = hasData;
    if (els.progressContent) els.progressContent.hidden = !hasData;
    if (!hasData) {
      if (els.progressionChart) { els.progressionChart.innerHTML = ''; els.progressionChart.setAttribute('role', 'img'); els.progressionChart.setAttribute('aria-label', 'Ingen progression att visa ännu.'); }
      if (els.progressionFill) els.progressionFill.style.width = '0%';
      if (els.progressionText) els.progressionText.textContent = '';
      if (els.kpiLatest) els.kpiLatest.textContent = '–';
      if (els.kpiChange) els.kpiChange.textContent = '–';
      if (els.kpiBest) els.kpiBest.textContent = '–';
      return;
    }

    if (els.progressExerciseName) { els.progressExerciseName.textContent = exercise.name; els.progressExerciseName.classList.add('truncate'); }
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

    if (els.progressionFill) els.progressionFill.style.width = `${best > 0 ? Math.min(100, (latest / best) * 100) : 0}%`;
    if (els.progressionText) els.progressionText.textContent =
      `${metricLabel} för ${exercise.name}: senaste ${formatKg(latest)}, ` +
      `förändring sedan första ${changeText} (${percentText}), bästa ${formatKg(best)}.`;

    els.progressionChart?.setAttribute('role', 'img');
    els.progressionChart?.setAttribute(
      'aria-label',
      `Progression för ${exercise.name}, ${metricLabel.toLocaleLowerCase('sv-SE')}: ` +
      `${points.length} ${points.length === 1 ? 'mätpunkt' : 'mätpunkter'}, ` +
      `från ${formatKg(first)} ${formatDate(points[0].date)} till ${formatKg(latest)} ` +
      `${formatDate(points[points.length - 1].date)}. Bästa är ${formatKg(best)}.`,
    );

    if (els.progressionChart) els.progressionChart.innerHTML = renderLineChart(points, exercise.id);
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
      if (els.historyList) els.historyList.innerHTML = '<p class="muted">Välj en övning för att se historiken.</p>';
      return;
    }
    if (!workouts.length) {
      if (els.historyList) els.historyList.innerHTML = `<p class="muted">Inga pass loggade för ${escapeHtml(exercise.name)} ännu.</p>`;
      return;
    }

    const visible = historyExpanded ? workouts : workouts.slice(0, 5);
    if (!els.historyList) return;
    els.historyList.innerHTML = visible.map((workout) => `
      <article class="history-item">
        <div class="history-main">
          <strong class="history-date truncate">${escapeHtml(formatDate(workout.date))}</strong>
          <span class="history-sets break-words">${escapeHtml(formatSets(workout))}</span>
          <span>Volym: ${escapeHtml(formatKg(workoutVolume(workout)))}</span>
          ${workout.note ? `<span class="history-note break-words">${escapeHtml(workout.note)}</span>` : ''}
        </div>
        <button type="button" class="edit-workout-btn" data-edit-workout-id="${escapeHtml(workout.id)}" aria-label="Redigera pass ${escapeHtml(formatDate(workout.date))}">Redigera</button>
        <button type="button" class="delete-workout-btn" data-delete-workout-id="${escapeHtml(workout.id)}" aria-label="Ta bort pass ${escapeHtml(formatDate(workout.date))}">Ta bort</button>
      </article>`).join('');
  }

  function render() {
    for (const renderPart of [renderCategories, renderDetail, renderLog, renderProgression, renderHistory]) {
      try { renderPart(); } catch { /* keep other views rendering */ }
    }
  }

  function renumberSets(container = els.setsContainer) {
    if (!container) return;
    [...container.querySelectorAll('.set-row')].forEach((row, index) => {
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

  function createSetRow(values = {}, container = els.setsContainer) {
    if (!container) return null;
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
    container.appendChild(row);
    renumberSets(container);
    return row;
  }

  function resetSets(sets = null, container = els.setsContainer) {
    if (!container) return;
    container.innerHTML = '';
    if (sets?.length) sets.forEach((set) => createSetRow(set, container));
    else { createSetRow({}, container); createSetRow({}, container); createSetRow({}, container); }
  }

  function parseSets(container) {
    const sets = [];
    const rows = container ? [...container.querySelectorAll('.set-row')] : [];
    for (const [index, row] of rows.entries()) {
      const repsInput = row.querySelector('.reps');
      const weightInput = row.querySelector('.weight');
      const repsValue = repsInput.value.trim();
      const weightValue = weightInput.value.trim();
      if (!repsValue && !weightValue) continue;
      const reps = /^\d+$/.test(repsValue) ? Number(repsValue) : NaN;
      if (!Number.isInteger(reps) || reps <= 0) {
        markInvalid(repsInput, `Kontrollera reps i set ${index + 1}: minst 1 rep.`);
        return null;
      }
      const weight = parseDecimal(weightValue);
      if (!Number.isFinite(weight) || weight < 0) {
        markInvalid(weightInput, `Kontrollera vikt i set ${index + 1}: minst 0 kg, decimalkomma går bra.`);
        return null;
      }
      repsInput.removeAttribute('aria-invalid');
      weightInput.removeAttribute('aria-invalid');
      sets.push({ reps, weight });
    }
    if (!sets.length) {
      const firstReps = container?.querySelector('.reps');
      if (firstReps) markInvalid(firstReps, 'Fyll i minst ett giltigt set.');
      else showToast('Fyll i minst ett giltigt set.');
      return null;
    }
    return sets;
  }

  function prefillSetsForSelected() {
    const exercise = selectedExercise();
    const latest = exercise ? latestWorkout(exercise.id) : null;
    resetSets(latest?.sets || null);
  }

  function showView(view) {
    currentView = view;
    if (els.overviewView) els.overviewView.hidden = view !== 'overview';
    if (els.categoriesView) els.categoriesView.hidden = view !== 'categories';
    if (els.exerciseView) els.exerciseView.hidden = view !== 'exercise';
    if (els.stopwatchView) els.stopwatchView.hidden = view !== 'stopwatch';
    const activeTab = view === 'exercise' ? returnView : view;
    for (const [el, tab] of [[els.navOverview, 'overview'], [els.navCategories, 'categories'], [els.navStopwatch, 'stopwatch']]) {
      if (!el) continue;
      const isActive = tab === activeTab;
      el.classList.toggle('active', isActive);
      if (isActive) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    }
    if (els.backBtn) {
      els.backBtn.textContent = returnView === 'categories' ? '‹ Muskelgrupper' : '‹ Ny övning';
    }
  }

  function focusDetail() {
    if (pendingDetailFocus === 'reps') {
      els.setsContainer.querySelector('.reps')?.focus({ preventScroll: true });
    } else if (els.detailTitle) {
      if (els.detailTitle.tabIndex < 0) els.detailTitle.tabIndex = -1;
      els.detailTitle.focus({ preventScroll: true });
    }
    pendingDetailFocus = 'heading';
  }

  function handleRoute() {
    const match = window.location.hash.match(/^#\/exercise\/(.+)$/);
    if (match) {
      let id = match[1];
      try { id = decodeURIComponent(id); } catch { /* keep raw id */ }
      if (!data.exercises.some((exercise) => exercise.id === id)) {
        window.history.replaceState(null, '', '#/');
        showView('overview');
        render();
        return;
      }
      if (data.selectedExerciseId !== id) {
        data.selectedExerciseId = id;
        historyExpanded = false;
        saveData();
      }
      render();
      prefillSetsForSelected();
      showView('exercise');
      window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
      window.requestAnimationFrame(focusDetail);
      return;
    }
    if (window.location.hash === '#/stopwatch') {
      showView('stopwatch');
      render();
      renderStopwatch();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        els.stopwatchHeading?.focus({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/categories') {
      showView('categories');
      render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: Math.max(0, categoriesScrollY), behavior: 'instant' });
        els.categoriesHeading?.focus({ preventScroll: true });
      });
      return;
    }
    showView('overview');
    render();
    window.requestAnimationFrame(() => window.scrollTo({ left: 0, top: Math.max(0, overviewScrollY), behavior: 'instant' }));
  }

  async function openExercise(id, { focus = 'heading' } = {}) {
    if (!data.exercises.some((exercise) => exercise.id === id)) return false;
    if (currentView === 'overview' || currentView === 'categories') {
      returnView = currentView;
      if (currentView === 'overview') overviewScrollY = window.scrollY;
      else categoriesScrollY = window.scrollY;
    }
    data.selectedExerciseId = id;
    historyExpanded = false;
    pendingDetailFocus = focus;
    if (!await saveData()) return false;
    const target = `#/exercise/${encodeURIComponent(id)}`;
    if (window.location.hash === target) handleRoute();
    else window.location.hash = target;
    return true;
  }

  function closeExercise() {
    if (window.location.hash.startsWith('#/exercise/')) {
      window.location.hash = returnView === 'categories' ? '#/categories' : '#/';
    } else handleRoute();
  }

  async function selectExercise(id, options = {}) {
    return openExercise(id, options);
  }

  function findExerciseByName(name) {
    return data.exercises.find(
      (exercise) => exercise.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'),
    ) || null;
  }

  async function addOrSelectExercise(name, muscle) {
    const resolvedMuscle = muscle
      ? normalizeMuscle(muscle, name)
      : (inferMuscleFromName(name) || 'Övrigt');
    const existing = findExerciseByName(name);
    const goToCategories = () => {
      categoriesScrollY = 0;
      renderCategories();
      if (window.location.hash === '#/categories') handleRoute();
      else window.location.hash = '#/categories';
      renderCategories();
    };
    if (existing) {
      const previousMuscle = existing.muscle;
      const previousSelected = data.selectedExerciseId;
      if (existing.muscle === 'Övrigt' && resolvedMuscle !== 'Övrigt') {
        existing.muscle = resolvedMuscle;
      }
      data.selectedExerciseId = existing.id;
      if (!await saveData()) {
        existing.muscle = previousMuscle;
        data.selectedExerciseId = previousSelected;
        render();
        return existing;
      }
      render();
      goToCategories();
      showToast(`${existing.name} finns under ${normalizeMuscle(existing.muscle, existing.name)}.`);
      return existing;
    }
    const exercise = { id: uid(), name, muscle: resolvedMuscle, createdAt: new Date().toISOString() };
    const previousSelected = data.selectedExerciseId;
    data.exercises.push(exercise);
    data.selectedExerciseId = exercise.id;
    if (!await saveData()) {
      data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
      data.selectedExerciseId = previousSelected;
      render();
      return exercise;
    }
    render();
    goToCategories();
    showToast(`${name} lades till under ${resolvedMuscle}.`);
    return exercise;
  }

  function markInvalid(input, message) {
    input.setAttribute('aria-invalid', 'true');
    input.focus({ preventScroll: true });
    showToast(message);
  }

  els.exerciseForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = els.exerciseName.value.trim();
    const muscle = els.exerciseMuscle.value.trim();
    if (!name) {
      markInvalid(els.exerciseName, 'Skriv ett namn på övningen.');
      return;
    }
    els.exerciseName.removeAttribute('aria-invalid');
    await addOrSelectExercise(name, muscle);
    els.exerciseForm.reset();
  });


  async function handleExerciseListClick(event) {
    const logButton = event.target.closest('[data-log-id]');
    if (logButton) { openQuickLog(logButton.dataset.logId, logButton); return; }
    const deleteButton = event.target.closest('[data-delete-id]');
    if (deleteButton) {
      const exercise = data.exercises.find((item) => item.id === deleteButton.dataset.deleteId);
      if (!exercise || !window.confirm(`Ta bort ${exercise.name} och alla dess pass?`)) return;
      const snapshot = snapshotData();
      const wasSelected = data.selectedExerciseId === exercise.id;
      data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
      data.workouts = data.workouts.filter((workout) => workout.exerciseId !== exercise.id);
      if (wasSelected) {
        data.selectedExerciseId = sortedExercises()[0]?.id ?? null;
        historyExpanded = false;
      }
      if (!await saveData()) { data = snapshot; render(); return; }
      render();
      if (wasSelected) {
        prefillSetsForSelected();
        if (currentView === 'exercise') closeExercise();
      }
      showToast(`${exercise.name} togs bort.`, {
        label: 'Ångra',
        onClick: () => restoreSnapshot(snapshot, `${exercise.name} återställdes.`),
      });
      return;
    }

    const selectButton = event.target.closest('[data-select-id]');
    if (selectButton) {
      await openExercise(selectButton.dataset.selectId, { focus: 'heading' });
    }
  }

  els.categoryList?.addEventListener('click', handleExerciseListClick);


  els.backBtn?.addEventListener('click', closeExercise);

  function attachSetContainer(container) {
    if (!container) return;
    container.addEventListener('click', (event) => {
      const removeButton = event.target.closest('.remove-set-btn');
      if (removeButton) {
        if (container.querySelectorAll('.set-row').length <= 1) {
          showToast('Minst ett set måste finnas kvar.');
          return;
        }
        removeButton.closest('.set-row').remove();
        renumberSets(container);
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
    container.addEventListener('input', (event) => {
      if (event.target.matches('.reps, .weight')) event.target.removeAttribute('aria-invalid');
    });
  }

  function addSetTo(container) {
    if (!container) return;
    const rows = container.querySelectorAll('.set-row');
    const last = rows[rows.length - 1];
    const row = createSetRow(last ? {
      reps: last.querySelector('.reps').value,
      weight: last.querySelector('.weight').value,
    } : {}, container);
    row?.querySelector('.reps')?.focus({ preventScroll: true });
    row?.querySelector('.reps')?.select?.();
  }

  attachSetContainer(els.setsContainer);
  attachSetContainer(els.quickLogSets);
  attachSetContainer(els.editWorkoutSets);
  els.addSetBtn?.addEventListener('click', () => addSetTo(els.setsContainer));
  els.quickAddSetBtn?.addEventListener('click', () => addSetTo(els.quickLogSets));
  els.editWorkoutAddSetBtn?.addEventListener('click', () => addSetTo(els.editWorkoutSets));

  async function saveWorkout(exercise, date, sets, note = '') {
    const workout = { id: uid(), exerciseId: exercise.id, date, sets };
    const normalizedNote = normalizeNote(note);
    if (normalizedNote) workout.note = normalizedNote;
    data.workouts.push(workout);
    if (!await saveData()) {
      data.workouts = data.workouts.filter((item) => item.id !== workout.id);
      render();
      return false;
    }
    render();
    const maxWeight = Math.max(...sets.map((set) => set.weight));
    showToast(`${exercise.name}: ${sets.length} set sparade · max ${formatKg(maxWeight)}.`);
    return true;
  }

  els.logForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const exercise = selectedExercise();
    if (!exercise) { showToast('Välj en övning först.'); return; }
    const date = els.workoutDate.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      markInvalid(els.workoutDate, 'Välj ett giltigt datum.');
      return;
    }
    els.workoutDate.removeAttribute('aria-invalid');
    const sets = parseSets(els.setsContainer);
    if (!sets) return;
    if (await saveWorkout(exercise, date, sets, els.workoutNote?.value || '')) {
      els.workoutDate.value = date;
      if (els.workoutNote) els.workoutNote.value = '';
      resetSets(sets);
    }
  });

  function openModal(backdrop, dialog) {
    if (backdrop) backdrop.hidden = false;
    if (dialog) dialog.hidden = false;
    document.body?.classList.add('modal-open');
  }

  function closeModal(backdrop, dialog) {
    if (backdrop) backdrop.hidden = true;
    if (dialog) dialog.hidden = true;
    if (![els.quickLogBackdrop, els.editExerciseBackdrop, els.editWorkoutBackdrop]
      .some((el) => el && !el.hidden)) {
      document.body?.classList.remove('modal-open');
    }
  }

  function focusReturn(trigger, fallbackSelector) {
    const target = (trigger && document.contains(trigger))
      ? trigger
      : (fallbackSelector ? document.querySelector(fallbackSelector) : null);
    target?.focus({ preventScroll: true });
  }

  function openQuickLog(exerciseId, trigger = null) {
    const exercise = data.exercises.find((item) => item.id === exerciseId);
    if (!exercise) return;
    if (!els.quickLogBackdrop || !els.quickLogSets) {
      openExercise(exerciseId, { focus: 'reps' });
      return;
    }
    quickLogExerciseId = exercise.id;
    quickLogReturnFocus = trigger;
    const latest = latestWorkout(exercise.id);
    if (els.quickLogTitle) els.quickLogTitle.textContent = exercise.name;
    if (els.quickLogMeta) {
      els.quickLogMeta.textContent = latest
        ? `${normalizeMuscle(exercise.muscle, exercise.name)} · Förra: ${formatDate(latest.date)} · ${formatSets(latest)}`
        : `${normalizeMuscle(exercise.muscle, exercise.name)} · Inga pass ännu`;
    }
    if (els.quickLogDate) {
      els.quickLogDate.value = localDateString();
      els.quickLogDate.removeAttribute('aria-invalid');
    }
    if (els.quickLogNote) els.quickLogNote.value = '';
    resetSets(latest?.sets || null, els.quickLogSets);
    openModal(els.quickLogBackdrop, els.quickLogDialog);
    window.requestAnimationFrame(() => {
      els.quickLogSets.querySelector('.reps')?.focus({ preventScroll: true });
    });
  }

  function closeQuickLog() {
    const exerciseId = quickLogExerciseId;
    const trigger = quickLogReturnFocus;
    quickLogExerciseId = null;
    quickLogReturnFocus = null;
    closeModal(els.quickLogBackdrop, els.quickLogDialog);
    focusReturn(trigger, exerciseId ? `[data-log-id="${CSS.escape(exerciseId)}"]` : null);
  }

  els.quickLogCancel?.addEventListener('click', (event) => {
    event.preventDefault();
    closeQuickLog();
  });
  els.quickLogSave?.addEventListener('click', () => {
    if (els.quickLogSave.type !== 'submit') els.quickLogForm?.requestSubmit();
  });
  els.quickLogBackdrop?.addEventListener('click', (event) => {
    if (event.target === els.quickLogBackdrop) closeQuickLog();
  });
  els.quickLogForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (quickLogSaving) return;
    const exercise = data.exercises.find((item) => item.id === quickLogExerciseId);
    if (!exercise) { closeQuickLog(); return; }
    const date = els.quickLogDate?.value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      if (els.quickLogDate) markInvalid(els.quickLogDate, 'Välj ett giltigt datum.');
      return;
    }
    els.quickLogDate?.removeAttribute('aria-invalid');
    const sets = parseSets(els.quickLogSets);
    if (!sets) return;
    quickLogSaving = true;
    if (els.quickLogSave) els.quickLogSave.disabled = true;
    try {
      if (await saveWorkout(exercise, date, sets, els.quickLogNote?.value || '')) {
        if (els.quickLogNote) els.quickLogNote.value = '';
        closeQuickLog();
      }
    } finally {
      quickLogSaving = false;
      if (els.quickLogSave) els.quickLogSave.disabled = false;
    }
  });

  function openEditExercise(trigger = null) {
    const exercise = selectedExercise();
    if (!exercise || !els.editExerciseBackdrop) return;
    editExerciseReturnFocus = trigger;
    if (els.editExerciseName) {
      els.editExerciseName.value = exercise.name;
      els.editExerciseName.removeAttribute('aria-invalid');
    }
    if (els.editExerciseMuscle) {
      els.editExerciseMuscle.value = normalizeMuscle(exercise.muscle, exercise.name);
    }
    openModal(els.editExerciseBackdrop, els.editExerciseDialog);
    window.requestAnimationFrame(() => {
      els.editExerciseName?.focus({ preventScroll: true });
      els.editExerciseName?.select?.();
    });
  }

  function closeEditExercise() {
    const trigger = editExerciseReturnFocus;
    editExerciseReturnFocus = null;
    closeModal(els.editExerciseBackdrop, els.editExerciseDialog);
    focusReturn(trigger, '#editExerciseBtn');
  }

  els.editExerciseBtn?.addEventListener('click', () => openEditExercise(els.editExerciseBtn));
  els.editExerciseCancel?.addEventListener('click', (event) => {
    event.preventDefault();
    closeEditExercise();
  });
  els.editExerciseSave?.addEventListener('click', () => {
    if (els.editExerciseSave.type !== 'submit') els.editExerciseForm?.requestSubmit();
  });
  els.editExerciseBackdrop?.addEventListener('click', (event) => {
    if (event.target === els.editExerciseBackdrop) closeEditExercise();
  });
  els.editExerciseForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const exercise = selectedExercise();
    if (!exercise) { closeEditExercise(); return; }
    const name = els.editExerciseName?.value.trim() || '';
    if (!name) {
      if (els.editExerciseName) markInvalid(els.editExerciseName, 'Skriv ett namn på övningen.');
      return;
    }
    const duplicate = data.exercises.some((item) => item.id !== exercise.id
      && item.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'));
    if (duplicate) {
      if (els.editExerciseName) markInvalid(els.editExerciseName, 'En annan övning har redan det namnet.');
      return;
    }
    const previous = { name: exercise.name, muscle: exercise.muscle };
    exercise.name = name;
    exercise.muscle = normalizeMuscle(els.editExerciseMuscle?.value || exercise.muscle, name);
    if (!await saveData()) {
      exercise.name = previous.name;
      exercise.muscle = previous.muscle;
      render();
      return;
    }
    render();
    closeEditExercise();
    showToast(`${name} uppdaterades.`);
  });

  function openEditWorkout(workoutId, trigger = null) {
    const workout = data.workouts.find((item) => item.id === workoutId);
    if (!workout || !els.editWorkoutBackdrop) return;
    editWorkoutId = workout.id;
    editWorkoutReturnFocus = trigger;
    const exercise = data.exercises.find((item) => item.id === workout.exerciseId);
    if (els.editWorkoutTitle) {
      els.editWorkoutTitle.textContent = exercise ? `Redigera pass – ${exercise.name}` : 'Redigera pass';
    }
    if (els.editWorkoutDate) {
      els.editWorkoutDate.value = workout.date;
      els.editWorkoutDate.removeAttribute('aria-invalid');
    }
    if (els.editWorkoutNote) els.editWorkoutNote.value = workout.note || '';
    resetSets(workout.sets, els.editWorkoutSets);
    openModal(els.editWorkoutBackdrop, els.editWorkoutDialog);
    window.requestAnimationFrame(() => {
      els.editWorkoutDate?.focus({ preventScroll: true });
    });
  }

  function closeEditWorkout() {
    const workoutId = editWorkoutId;
    const trigger = editWorkoutReturnFocus;
    editWorkoutId = null;
    editWorkoutReturnFocus = null;
    closeModal(els.editWorkoutBackdrop, els.editWorkoutDialog);
    focusReturn(trigger, workoutId ? `[data-edit-workout-id="${CSS.escape(workoutId)}"]` : null);
  }

  els.editWorkoutCancel?.addEventListener('click', (event) => {
    event.preventDefault();
    closeEditWorkout();
  });
  els.editWorkoutSave?.addEventListener('click', () => {
    if (els.editWorkoutSave.type !== 'submit') els.editWorkoutForm?.requestSubmit();
  });
  els.editWorkoutBackdrop?.addEventListener('click', (event) => {
    if (event.target === els.editWorkoutBackdrop) closeEditWorkout();
  });
  els.editWorkoutForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const workout = data.workouts.find((item) => item.id === editWorkoutId);
    if (!workout) { closeEditWorkout(); return; }
    const date = els.editWorkoutDate?.value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      if (els.editWorkoutDate) markInvalid(els.editWorkoutDate, 'Välj ett giltigt datum.');
      return;
    }
    els.editWorkoutDate?.removeAttribute('aria-invalid');
    const sets = parseSets(els.editWorkoutSets);
    if (!sets) return;
    const previous = { date: workout.date, sets: JSON.parse(JSON.stringify(workout.sets)), note: workout.note };
    workout.date = date;
    workout.sets = sets;
    const note = normalizeNote(els.editWorkoutNote?.value || '');
    if (note) workout.note = note;
    else delete workout.note;
    if (!await saveData()) {
      workout.date = previous.date;
      workout.sets = previous.sets;
      if (previous.note) workout.note = previous.note;
      else delete workout.note;
      render();
      return;
    }
    render();
    prefillSetsForSelected();
    closeEditWorkout();
    showToast('Passet uppdaterades.');
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (editWorkoutId) closeEditWorkout();
    else if (editExerciseReturnFocus || (els.editExerciseBackdrop && !els.editExerciseBackdrop.hidden)) closeEditExercise();
    else if (quickLogExerciseId) closeQuickLog();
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

  els.historyList?.addEventListener('click', async (event) => {
    const editButton = event.target.closest('[data-edit-workout-id]');
    if (editButton) { openEditWorkout(editButton.dataset.editWorkoutId, editButton); return; }
    const button = event.target.closest('[data-delete-workout-id]');
    if (!button || !window.confirm('Ta bort det här passet?')) return;
    const snapshot = snapshotData();
    data.workouts = data.workouts.filter((workout) => workout.id !== button.dataset.deleteWorkoutId);
    if (!await saveData()) { data = snapshot; render(); return; }
    render();
    prefillSetsForSelected();
    showToast('Passet togs bort.', {
      label: 'Ångra',
      onClick: () => restoreSnapshot(snapshot, 'Passet återställdes.'),
    });
  });

  function loadStopwatch() {
    try {
      const raw = JSON.parse(localStorage.getItem('gymlogg-stopwatch-v1') || 'null');
      if (!raw || typeof raw !== 'object') throw new Error('empty');
      return {
        running: Boolean(raw.running && Number.isFinite(raw.startedAt)),
        startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
        elapsedBefore: Math.max(0, Number(raw.elapsedBefore) || 0),
        laps: Array.isArray(raw.laps)
          ? raw.laps.map(Number).filter((lap) => Number.isFinite(lap) && lap >= 0)
          : [],
      };
    } catch {
      return { running: false, startedAt: null, elapsedBefore: 0, laps: [] };
    }
  }

  function saveStopwatch() {
    try { localStorage.setItem('gymlogg-stopwatch-v1', JSON.stringify(stopwatch)); } catch { /* best effort */ }
  }

  function stopwatchElapsed() {
    return stopwatch.elapsedBefore
      + (stopwatch.running && stopwatch.startedAt ? Math.max(0, Date.now() - stopwatch.startedAt) : 0);
  }

  function formatStopwatch(ms) {
    const tenths = Math.floor(ms / 100);
    const hours = Math.floor(tenths / 36000);
    const minutes = Math.floor((tenths % 36000) / 600);
    const seconds = Math.floor((tenths % 600) / 10);
    const tenth = tenths % 10;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss},${tenth}` : `${mm}:${ss},${tenth}`;
  }

  function renderStopwatch() {
    const elapsed = stopwatchElapsed();
    if (els.stopwatchDisplay) els.stopwatchDisplay.textContent = formatStopwatch(elapsed);
    if (els.stopwatchStartBtn) {
      els.stopwatchStartBtn.textContent = stopwatch.running
        ? 'Pausa'
        : (elapsed > 0 ? 'Fortsätt' : 'Starta');
    }
    if (els.stopwatchLapBtn) els.stopwatchLapBtn.disabled = !stopwatch.running || elapsed <= 0;
    if (els.stopwatchResetBtn) {
      els.stopwatchResetBtn.disabled = stopwatch.running || (elapsed <= 0 && !stopwatch.laps.length);
    }
    if (els.stopwatchStatus) {
      els.stopwatchStatus.textContent = stopwatch.running ? 'Stoppuret går' : (elapsed > 0 ? 'Pausat' : 'Redo');
    }
    if (els.lapEmpty) els.lapEmpty.hidden = stopwatch.laps.length > 0;
    if (els.lapList) {
      els.lapList.innerHTML = stopwatch.laps.map((total, index) => {
        const split = total - (stopwatch.laps[index - 1] || 0);
        return { total, split, number: index + 1 };
      }).reverse().map((lap) => `
        <li class="lap-item">
          <span>Varv ${lap.number}</span>
          <span>${escapeHtml(formatStopwatch(lap.split))}</span>
          <span>${escapeHtml(formatStopwatch(lap.total))}</span>
        </li>`).join('');
    }
  }

  function syncStopwatchTimer() {
    if (stopwatch.running && !stopwatchTimer) {
      stopwatchTimer = window.setInterval(renderStopwatch, 50);
    } else if (!stopwatch.running && stopwatchTimer) {
      window.clearInterval(stopwatchTimer);
      stopwatchTimer = null;
    }
    renderStopwatch();
  }

  els.stopwatchStartBtn?.addEventListener('click', () => {
    if (stopwatch.running) {
      stopwatch.elapsedBefore = stopwatchElapsed();
      stopwatch.running = false;
      stopwatch.startedAt = null;
    } else {
      stopwatch.running = true;
      stopwatch.startedAt = Date.now();
    }
    saveStopwatch();
    syncStopwatchTimer();
  });

  els.stopwatchLapBtn?.addEventListener('click', () => {
    const elapsed = stopwatchElapsed();
    if (!stopwatch.running || elapsed <= 0) return;
    stopwatch.laps.push(elapsed);
    saveStopwatch();
    renderStopwatch();
  });

  els.stopwatchResetBtn?.addEventListener('click', () => {
    if (stopwatch.running) return;
    stopwatch = { running: false, startedAt: null, elapsedBefore: 0, laps: [] };
    saveStopwatch();
    syncStopwatchTimer();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') renderStopwatch();
  });
  syncStopwatchTimer();


  els.demoBtn?.addEventListener('click', async () => {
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
    if (!await saveData()) return;
    render();
    prefillSetsForSelected();
    showToast('Exempeldata lades till.');
  });

  els.exportBtn?.addEventListener('click', () => {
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

  els.importBtn?.addEventListener('click', () => els.importInput?.click());

  els.importInput?.addEventListener('change', async () => {
    const file = els.importInput.files?.[0];
    if (!file) return;
    try {
      const imported = sanitizeData(JSON.parse(await file.text()));
      if (!window.confirm('Ersätta all nuvarande Gymlogg-data med den importerade filen?')) return;
      data = imported;
      historyExpanded = false;
      if (!await saveData()) return;
      if (els.workoutDate) els.workoutDate.value = localDateString();
      render();
      prefillSetsForSelected();
      if (currentView === 'exercise') closeExercise();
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

  window.addEventListener('hashchange', handleRoute);

  if (els.workoutDate) els.workoutDate.value = localDateString();
  (async () => {
    await initData();
    if (mainEl) { mainEl.inert = false; mainEl.removeAttribute('aria-busy'); }
    render();
    prefillSetsForSelected();
    handleRoute();
  })();
})();
