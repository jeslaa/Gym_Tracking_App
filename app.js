'use strict';

(() => {
  const { t, locale: UI_LOCALE, muscleLabel: uiMuscle, regionLabel: uiRegion, weekdayLabel: uiWeekday } = globalThis.GymloggI18n;
  // One primary local database (legacy + primary account), an isolated guest
  // profile when an account already owns that database, and a separate local
  // profile for another account on the same device. Never expose an owner's
  // saved history or Garmin settings to a guest.
  const ACCOUNT_KEY = 'gymlogg-account-v1';
  const PRIMARY_OWNER_KEY = 'gymlogg-data-owner-v1';
  const GUEST_MODE_KEY = 'gymlogg-guest-mode-v1';
  const RETAINED_PROFILE_KEY = 'gymlogg-retained-local-profile-v1';
  const APP_VERSION='165';
  let accountSession = loadAccountSession();
  let guestMode = !accountSession?.token && readGuestMode();

  function readGuestMode() {
    try { return localStorage.getItem(GUEST_MODE_KEY) === '1'; } catch { return false; }
  }
  function persistGuestMode(enabled) {
    try {
      if (enabled) localStorage.setItem(GUEST_MODE_KEY, '1');
      else localStorage.removeItem(GUEST_MODE_KEY);
      return true;
    } catch { return false; }
  }
  function primaryDataOwner() {
    try {
      const owner = JSON.parse(localStorage.getItem(PRIMARY_OWNER_KEY) || 'null');
      if (isPlainObject(owner) && (owner.id || owner.email)) return owner;
    } catch { /* no verified owner */ }
    return null;
  }
  function profileFor(session, guest) {
    const owner = primaryDataOwner();
    if (session?.token && owner && !ownerMatchesSession(owner, session)) {
      // Email is stable across older sessions that may not yet have a user id.
      return 'account-' + encodeURIComponent(normalizeAccountEmail(session.email) || String(session.userId));
    }
    if (!session?.token && guest) {
      // Only a profile explicitly released by confirmed account deletion is
      // visible as a guest. Rebinding it to another owner invalidates the pointer.
      try {
        const retained = JSON.parse(localStorage.getItem(RETAINED_PROFILE_KEY) || 'null');
        const profile = retained?.profile;
        if (typeof profile === 'string' && (profile === 'primary' || profile.startsWith('account-'))) {
          const key = profile === 'primary' ? PRIMARY_OWNER_KEY : PRIMARY_OWNER_KEY + '@' + profile;
          const marker = JSON.parse(localStorage.getItem(key) || 'null');
          if (marker?.id === retained.id && String(marker.id).startsWith('local-retained-')) return profile;
        }
      } catch { /* ordinary guest isolation still applies */ }
      if (owner) return 'guest';
    }
    return 'primary';
  }
  const DATA_PROFILE = profileFor(accountSession, guestMode);
  const profileKey = key => DATA_PROFILE === 'primary' ? key : key + '@' + DATA_PROFILE;
  const STORAGE_KEY = profileKey('gymlogg-v1');
  const QUICKLOG_DRAFT_KEY = profileKey('gymlogg-quicklog-drafts-v1');
  let durableSessionRevision = 0, durableSessionFingerprint = 'null';
  const sessionFingerprint = session => JSON.stringify(session ?? null);
  function sessionWriteConflict() { const error = new Error('Active workout changed in another tab'); error.sessionConflict = true; return error; }
  function rememberDurableSession(session, revision) { durableSessionFingerprint = sessionFingerprint(session); durableSessionRevision = Number.isSafeInteger(revision) ? revision : 0; }
  function assertDurableSession(session, revision) { if (sessionFingerprint(session) !== durableSessionFingerprint || (Number.isSafeInteger(revision) ? revision : 0) !== durableSessionRevision) throw sessionWriteConflict(); }
  // Marker and workout intent changes must not replace another tab's newer
  // local snapshot; ordinary saves must not erase that metadata. Keep the
  // existing local marker revision counter, also understood by open older
  // tabs. These counters are not cloud data or an IndexedDB upgrade.
  let durableMarkerGuard={writeRevision:0,markerRevision:0}, durableMarkerFingerprint='[]', durableWorkoutIntentFingerprint='[]';
  function markerGuard(value) {
    return {writeRevision:Number.isSafeInteger(value?.writeRevision)&&value.writeRevision>=0?value.writeRevision:0,
      markerRevision:Number.isSafeInteger(value?.markerRevision)&&value.markerRevision>=0?value.markerRevision:0};
  }
  function markerModelFingerprint(exercises,compact=false) {
    return JSON.stringify((exercises||[]).flatMap(exercise=>{
      const markers=normalizeExecutionMarkers(compact?exercise.em:exercise.executionMarkers);
      return markers===undefined?[]:[[String(compact?exercise.i:exercise.id),markers]];
    }).sort(([a],[b])=>a<b?-1:a>b?1:0));
  }
  function workoutIntentFingerprint(workouts,compact=false) {
    return JSON.stringify((workouts||[]).flatMap(workout=>{
      const intent=normalizeIncreaseWeightNext(compact?workout.wn:workout.increaseWeightNext);
      return intent===undefined?[]:[[String(compact?workout.i:workout.id),String(compact?workout.x:workout.exerciseId),intent]];
    }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:a[1]<b[1]?-1:a[1]>b[1]?1:Number(a[2])-Number(b[2])));
  }
  function rememberMarkerGuard(value,exercises,workouts,compact=false) {
    durableMarkerGuard=markerGuard(value);
    durableMarkerFingerprint=markerModelFingerprint(exercises,compact);
    durableWorkoutIntentFingerprint=workoutIntentFingerprint(workouts,compact);
  }
  function assertMarkerGuard(raw,requireWriteRevision=false) {
    const value=markerGuard(raw);
    if(value.markerRevision!==durableMarkerGuard.markerRevision || (requireWriteRevision && value.writeRevision!==durableMarkerGuard.writeRevision)) {
      const error=new Error('Training metadata changed in another tab');error.markerConflict=true;throw error;
    }
  }
  function nextMarkerGuard(fingerprint,intentFingerprint,observedGuard) {
    return {writeRevision:markerGuard(observedGuard).writeRevision+1,
      markerRevision:durableMarkerGuard.markerRevision+Number(fingerprint!==durableMarkerFingerprint||intentFingerprint!==durableWorkoutIntentFingerprint)};
  }
  const DATA_OWNER_KEY = profileKey(PRIMARY_OWNER_KEY);
  const HISTORY_BATCH_SIZE = 20;
  const EXERCISE_HISTORY_PAGE_SIZE = 15;
  const MUSCLE_GROUPS = ['Bröst', 'Rygg', 'Ben', 'Axlar', 'Biceps', 'Triceps', 'Mage', 'Övrigt'];
  const MUSCLE_REGIONS = {
    'Bröst': ['Övre bröst', 'Mellersta bröst', 'Nedre bröst'],
    'Rygg': ['Lats', 'Övre rygg', 'Nedre rygg'],
    'Ben': ['Framsida lår', 'Baksida lår', 'Säte', 'Vader', 'Adduktorer'],
    'Axlar': ['Främre axel', 'Sida axel', 'Bakre axel'],
    'Biceps': ['Biceps', 'Brachialis', 'Brachioradialis'],
    'Triceps': ['Långa huvudet', 'Laterala huvudet', 'Mediala huvudet'],
    'Mage': ['Framsida bål', 'Sida bål'],
    'Övrigt': ['Underarmar', 'Höftböjare', 'Nacke'],
  };
  const DB_NAME = profileKey('gymlogg-db');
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
    categorySearch: $('categorySearch'),
    categorySearchClear: $('categorySearchClear'),
    categorySearchStatus: $('categorySearchStatus'),
    categoryNoResults: $('categoryNoResults'),
    garminView: $('viewGarmin'),
    garminHeading: $('garminHeading'),
    garminProxyUrl: $('garminProxyUrl'),
    garminAppToken: $('garminAppToken'),
    garminSaveSettingsBtn: $('garminSaveSettings'),
    garminRefreshBtn: $('garminRefresh'),
    garminClearBtn: $('garminClearSettings'),
    garminStatus: $('garminStatus'),
    garminOverview: $('garminGrid'),
    garminUpdatedAt: $('garminStatus'),
    prSummary: $('prSummary'),
    prMax: $('prMax'),
    prReps: $('prReps'),
    prVolume: $('prVolume'),
    templatesView: $('templatesView'),
    templatesHeading: $('templatesHeading'),
    newTemplateBtn: $('newTemplateBtn') || $('newTemplateBtn'),
    templatesEmpty: $('templatesEmpty'),
    templateList: $('templateList'),
    templateRunView: $('templateRunView'),
    templateRunHeading: $('templateRunHeading'),
    templateRunMeta: $('templateRunMeta'),
    templateProgressFill: $('templateProgressFill'),
    templateRunList: $('templateRunList'),
    templateAddSwapExerciseBtn: $('templateAddSwapExerciseBtn'),
    templateFinishBtn: $('templateFinishBtn'),
    templateCancelBtn: $('templateCancelBtn'),
    templateEditorBackdrop: $('templateEditorBackdrop'),
    templateEditorDialog: $('templateEditorDialog'),
    templateEditorTitle: $('templateEditorTitle'),
    templateEditorForm: $('templateEditorForm'),
    templateName: $('templateName'),
    templateExercisePicker: $('templateExercisePicker'),
    templateSelectedList: $('templateSelectedList'),
    templateEditorCancel: $('templateEditorCancel'),
    templateEditorSave: $('templateEditorSave'),
    navTemplates: $('navTemplates'),
    bottomNav: $('bottomNav'),
    navOverview: $('navOverview'),
    navCategories: $('navCategories'),
    navGarmin: $('navGarmin'),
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
    editWorkoutRir: $('editWorkoutRir'),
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
    quickLogExerciseNote: $('quickLogExerciseNote') || $('quickExerciseNote'),
    quickLogRir: $('quickLogRir'),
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
    logToggle: $('logToggle'),
    logContent: $('logContent'),
    logHeading: $('logHeading'),
    logEmpty: $('logEmpty'),
    logForm: $('logForm'),
    selectedExerciseName: $('selectedExerciseName'),
    previousResult: $('previousResult'),
    workoutDate: $('workoutDate'),
    workoutNote: $('workoutNote'),
    exerciseNote: $('exerciseNote') || $('workoutExerciseNote') || $('permanentExerciseNote'),
    workoutRir: $('workoutRir'),
    setsContainer: $('setsContainer'),
    addSetBtn: $('addSetBtn'),
    progressEmpty: $('progressEmpty'),
    progressContent: $('progressContent'),
    progressExerciseName: $('progressExerciseName'),
    metricMaxBtn: $('metricMaxBtn'),
    metricRepsBtn: $('metricRepsBtn'),
    metricVolumeBtn: $('metricVolumeBtn'),
    metricStrengthBtn: $('metricStrengthBtn') || $('metricWeightRepsBtn') || $('metricCombinedBtn') || $('metricOneRmBtn'),
    kpiLatest: $('kpiLatest'),
    kpiChange: $('kpiChange'),
    kpiBest: $('kpiBest'),
    progressionFill: $('progressionFill'),
    progressionText: $('progressionText'),
    progressionChart: $('progressionChart'),
    progressionLegend: $('progressionLegend'),
    progressionInsight: $('progressionInsight'),
    exerciseNoteDisplay: $('exerciseNoteDisplay'),
    exerciseNoteDisplayText: $('exerciseNoteDisplayText'),
    historyList: $('historyList'),
    historyToggle: $('historyToggle'),
    historyCount: $('historyCount'),
    historyLatestSummary: $('historyLatestSummary'),
    historyStatus: $('historyStatus'),
    historyMoreBtn: $('historyMoreBtn'),
    historyPrevBtn: $('historyPrevBtn'),
    historyCollapseBtn: $('historyCollapseBtn'),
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
    accountStatus: $('accountStatus'),
    accountEmail: $('accountEmail'),
    accountPassword: $('accountPassword'),
    accountLoginBtn: $('accountLoginBtn'),
    accountLogoutBtn: $('accountLogoutBtn'),
    accountSyncBtn: $('accountSyncBtn'),
    accountForm: $('accountForm'),
    accountLoggedIn: $('accountLoggedIn'),
    accountUserEmail: $('accountUserEmail'),
    accountNavBtn: $('accountNavBtn'),
    homeDate: $('homeDate'),
    homeNextPass: $('homeNextPass'),
    homeWeekStats: $('homeWeekStats'),
    homeLatestProgress: $('homeLatestProgress'),
    analysisView: $('analysisView'),
    analysisContent: $('analysisContent'),
    accountView: $('accountView'),
    accountContent: $('accountContent'),
  };

  const numberFormat = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 1 });
  const weightFormat = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 2 });
  const integerFormat = new Intl.NumberFormat(UI_LOCALE, { maximumFractionDigits: 0 });
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let historyExpanded = false;
  let logExpanded = false; // logg-dropdown inne på övningen, gömd initiellt (v90)
  let historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
  let historyExerciseId = null;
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
  // Setborttagning är lokal i det öppna formuläret, inte en databas-undo.
  let setToastContainer = null;
  const setFormEpochs = new WeakMap();
  const setSavingContainers = new WeakSet();
  let scheduleAccountSync = () => {}; // sätts av kontomodulen nedan
  let quickLogExerciseId = null;
  let quickLogReturnFocus = null;
  let quickLogSaving = false;
  let quickLogDraftContext = null;
  let quickLogOnSaved = null;
  let exerciseLogPanel = null; // klonad logg-dropdown (ett kort i taget)
  let openExerciseLogId = null; // null = alla dropdowns gömda initiellt
  let exerciseLogSaving = false;
  let categorySearchQuery = '';
  let openCategoryGroup = null;
  let searchCategoryGroup; // undefined = auto-open first hit, null = closed by user
  let exerciseDrag = null;
  let suppressExerciseClickUntil = 0;
  let editingTemplateId = null;
  let templateDraftExercises = [];
  let templateEditorDirty = false;
  let templateEditorSaving = false;
  let templateDraftExerciseIds = [];
  let templateEditorEpoch = 0;
  let templateDraftSetCounts = Object.create(null);
  let templateEditorReturnFocus = null;
  let templatesScrollY = 0;
  let templateSessionEditorReturnFocus = null;
  let templateSessionEditorMode = 'add'; // 'add' | 'swap' | 'remove' (bara pågående pass)
  let templateSessionRemoveBusy = false;
  let templateSessionEditorSource = 'existing'; // 'existing' | 'new'
  let editExerciseReturnFocus = null;
  let editExerciseCopySource = null, editExerciseCopySaving = false;
  let editWorkoutId = null;
  let editWorkoutReturnFocus = null;
  let stopwatchTimer = null;
  let stopwatch = loadStopwatch();
  const REST_CLOCK_KEY = profileKey('gymlogg-rest-clock-v1');
  let restClock = loadRestClock();
  let restCountdownInterval = null;
  const inlineStopwatches = []; // exakt en stoppurklocka per loggyta (snabblogg, mall)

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
      ['Triceps', ['triceps', 'fransk press', 'pushdown', 'skull crusher', 'skullcrusher', 'skull', 'dips', 'overhead extension', 'extension över huvud', 'triceps extension', 'kabel extension']],
      ['Biceps', ['biceps', 'hammercurl', 'hammer curl', 'preacher', 'underarm', 'curl']],
      ['Mage', ['mage', 'core', 'abs', 'bål']],
      ['Ben', ['ben', 'lår', 'vad', 'rumpa', 'glute']],
      ['Rygg', ['rygg', 'lats']],
      ['Bröst', ['bröst']],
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
        ['Triceps', ['triceps']],
        ['Biceps', ['biceps', 'underarmar', 'underarm', 'forearms', 'forearm']],
      ];
      for (const [group, keywords] of synonyms) {
        if (keywords.some((keyword) => key.includes(keyword))) return group;
      }
    }
    // Legacy 'Armar'/'arms' migrates by exercise name; unknown stays visible under Övrigt.
    return inferMuscleFromName(exerciseName) || 'Övrigt';
  }

  function normalizeMuscleRegion(value, muscle) {
    return typeof value === 'string' && (MUSCLE_REGIONS[muscle] || []).includes(value) ? value : '';
  }

  function refreshMuscleRegionSelect(regionSelect, muscleSelect, nameInput, selected = regionSelect?.value) {
    if (!regionSelect) return;
    const group = normalizeMuscle(muscleSelect?.value, nameInput?.value);
    const previous = normalizeMuscleRegion(selected, group);
    regionSelect.replaceChildren(new Option(t('Ej angivet', 'Not specified'), ''),
      ...(MUSCLE_REGIONS[group] || []).map(region => new Option(uiRegion(region), region)));
    regionSelect.value = previous;
  }

  function bindMuscleRegionSelect(regionSelect, muscleSelect, nameInput) {
    const refresh = () => refreshMuscleRegionSelect(regionSelect, muscleSelect, nameInput);
    muscleSelect?.addEventListener('change', refresh);
    nameInput?.addEventListener('input', refresh);
    refresh();
  }

  function normalizeSecondaryMuscles(value, primary) {
    return Array.isArray(value) ? MUSCLE_GROUPS.filter(group => group !== primary && value.includes(group)) : [];
  }

  function workoutMuscleContext(value) {
    if (!MUSCLE_GROUPS.includes(value?.primaryMuscle)) return {};
    const primaryMuscle = value.primaryMuscle;
    const primaryMuscleRegion = normalizeMuscleRegion(value.primaryMuscleRegion, primaryMuscle);
    return {primaryMuscle, ...(primaryMuscleRegion ? {primaryMuscleRegion} : {}),
      secondaryMuscles: normalizeSecondaryMuscles(value.secondaryMuscles, primaryMuscle)};
  }

  function snapshotExerciseMuscles(exercise) {
    const primaryMuscle = normalizeMuscle(exercise.muscle, exercise.name);
    return workoutMuscleContext({primaryMuscle, primaryMuscleRegion: exercise.muscleRegion, secondaryMuscles: exercise.secondaryMuscles});
  }

  // Optional selector is generated in all three exercise editors. Native
  // details/checkboxes stay collapsed and do not open the keyboard.
  function readSecondaryMuscles(id) {
    return Array.from($(id)?.querySelectorAll('input:checked') || []).map(input => input.value);
  }
  function refreshSecondaryMuscles(id, muscleSelect, nameInput, selected = readSecondaryMuscles(id), reset = false) {
    const host = $(id);
    if (!host) return;
    if (reset) host.open = false;
    const primary = normalizeMuscle(muscleSelect?.value, nameInput?.value);
    const chosen = normalizeSecondaryMuscles(selected, primary);
    host.querySelector('summary').textContent = t('Sekundära muskler (valfritt)', 'Secondary muscles (optional)') + (chosen.length ? ` · ${chosen.length}` : '');
    const list = host.querySelector('.secondary-muscle-list');
    list.replaceChildren(...MUSCLE_GROUPS.filter(group => group !== primary).map(group => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox'; input.value = group; input.checked = chosen.includes(group);
      input.addEventListener('change', () => {
        const count = readSecondaryMuscles(id).length;
        host.querySelector('summary').textContent = t('Sekundära muskler (valfritt)', 'Secondary muscles (optional)') + (count ? ` · ${count}` : '');
      });
      label.append(input, document.createTextNode(uiMuscle(group)));
      return label;
    }));
  }
  function bindSecondaryMuscles(id, anchor, muscleSelect, nameInput) {
    if (!anchor || $(id)) return;
    const host = document.createElement('details');
    host.id = id; host.className = 'secondary-muscle-picker';
    host.innerHTML = `<summary></summary><p class="muted">${t('Välj muskler som arbetar sekundärt. Äldre pass utan sparade muskler kan visas med dagens val.', 'Select secondary muscles. Older workouts without a muscle snapshot may be shown with the current selection.')}</p><div class="secondary-muscle-list"></div>`;
    anchor.closest('.field')?.after(host);
    const refresh = () => refreshSecondaryMuscles(id, muscleSelect, nameInput);
    muscleSelect?.addEventListener('change', refresh);
    nameInput?.addEventListener('input', refresh);
    refresh();
  }

  function normalizeRestSeconds(value) {
    return Number.isInteger(value) && value >= 0 && value <= 86400 ? value : null;
  }

  function normalizeNote(value) {
    return String(value ?? '').trim().slice(0, 500);
  }

  // Optional RIR (reps in reserve) per workout: 0-10 in half steps, null = not logged.
  function normalizeRir(value) {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const parsed = Number(String(value).trim().replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) return null;
    return Math.round(parsed * 2) / 2;
  }

  function formatRir(value) {
    const rir = normalizeRir(value);
    return rir === null ? '' : `RIR ${numberFormat.format(rir)}`;
  }

  // Inject RIR selects + strength metric button if the HTML does not provide them,
  // so the features work regardless of markup.
  function ensureRirField(noteEl, id) {
    let field = $(id);
    if (!field && noteEl) {
      const wrap = document.createElement('div');
      wrap.className = 'field rir-field';
      wrap.innerHTML = `<label for="${id}">${t('RIR för övningen · valfritt', 'Exercise RIR · optional')}</label>
        <select id="${id}" name="${id}" class="rir-select" aria-label="${t('RIR för övningen, valfritt', 'Exercise RIR, optional')}">
          <option value="">${t('Ej angiven', 'Not specified')}</option>
          ${[0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5].map((v) =>
            `<option value="${v}">${formatWeightInput(v)}${v === 5 ? '+' : ''}</option>`).join('')}
        </select>`;
      const noteWrap = noteEl.closest('.field') || noteEl;
      noteWrap.parentNode?.insertBefore(wrap, noteWrap);
      field = $(id);
    }
    if (field) {
      const current=normalizeRir(field.value);
      field.replaceChildren(new Option(t('Ej angiven', 'Not specified'),''), ...Array.from({length:21},(_,i)=>new Option(formatWeightInput(i/2),String(i/2))));
      field.value=current===null?'':String(current);
    }
    return field;
  }


  // Permanent per-exercise note (e.g. seat/machine settings): shown and
  // editable while logging, in both the detail view and quick log.
  function ensureExerciseNoteField(existing, commentEl, id) {
    let field = existing || $(id);
    if (!field && commentEl) {
      const wrap = document.createElement('div');
      wrap.className = 'field exercise-note-field';
      wrap.innerHTML = `<label for="${id}">${t('Övningsanteckning · permanent', 'Exercise note · permanent')}</label>
        <textarea id="${id}" name="${id}" rows="2" maxlength="500"
          placeholder="${t('T.ex. sätesinställning, grepp eller maskininställning', 'E.g. seat setting, grip or machine setting')}"></textarea>`;
      const anchor = commentEl.closest('.field') || commentEl;
      // Sit above RIR/comment so the setting is seen before logging sets.
      const rirWrap = anchor.parentNode?.querySelector('.rir-field');
      anchor.parentNode?.insertBefore(wrap, rirWrap || anchor);
      field = $(id);
    }
    if (field) {
      if (!field.getAttribute('maxlength')) field.setAttribute('maxlength', '500');
      if (!field.getAttribute('placeholder')) {
        field.setAttribute('placeholder', t('T.ex. sätesinställning, grepp eller maskininställning', 'E.g. seat setting, grip or machine setting'));
      }
    }
    return field;
  }

  function syncExerciseNoteFields(exercise) {
    const value = exercise ? normalizeNote(exercise.note) : '';
    const fields = [];
    if (exercise && exercise.id === data.selectedExerciseId) fields.push(els.exerciseNote);
    if (exercise && exercise.id === quickLogExerciseId && !quickLogOnSaved) fields.push(els.quickLogExerciseNote);
    for (const field of fields) {
      if (field && document.activeElement !== field) field.value = value;
    }
    // v86: håll visningen under "Läs beskrivning" i synk när den
    // valda övningens anteckning ändras (loggformulär/snabblogg/dropdown).
    if (exercise && exercise.id === data.selectedExerciseId) {
      syncExerciseNoteDisplay(exercise);
    }
  }

  // v86: övningsanteckningen synlig på övningssidan, direkt under
  // "Läs beskrivning" i progressionskortet. Bara visning – redigering
  // sker som förut i loggformulärets Övningsanteckning-fält. Dold när
  // övningen saknar anteckning. Elementet skapas om cachad HTML saknar det.
  function syncExerciseNoteDisplay(exercise) {
    let display = els.exerciseNoteDisplay || $('exerciseNoteDisplay');
    if (!display) {
      const anchor = $('progressContent')
        || els.progressionInsight?.closest?.('.progression-read-body')
        || els.progressionText?.parentNode;
      if (!anchor?.parentNode) return;
      display = document.createElement('p');
      display.id = 'exerciseNoteDisplay';
      display.className = 'exercise-note-display';
      display.innerHTML = `<span class="exercise-note-display-label">${t('Övningsanteckning', 'Exercise note')}</span>`
        + '<span id="exerciseNoteDisplayText" class="exercise-note-display-text"></span>';
      anchor.after(display);
      els.exerciseNoteDisplay = display;
      els.exerciseNoteDisplayText = $('exerciseNoteDisplayText');
    }
    const note = exercise ? normalizeNote(exercise.note) : '';
    const textEl = els.exerciseNoteDisplayText || $('exerciseNoteDisplayText');
    if (textEl) textEl.textContent = note;
    display.hidden = !note;
  }

  async function persistExerciseNote(exercise, value) {
    if (!exercise) return true;
    const note = normalizeNote(value);
    if (normalizeNote(exercise.note) === note) { syncExerciseNoteFields(exercise); return true; }
    const previous = exercise.note;
    if (note) exercise.note = note;
    else delete exercise.note;
    if (!await saveData()) {
      if (previous) exercise.note = previous;
      else delete exercise.note;
      syncExerciseNoteFields(exercise);
      return false;
    }
    syncExerciseNoteFields(exercise);
    return true;
  }

  function ensureAnalysisUi() {
    els.workoutRir = ensureRirField(els.workoutNote, 'workoutRir') || els.workoutRir;
    els.quickLogRir = ensureRirField(els.quickLogNote, 'quickLogRir') || els.quickLogRir;
    els.editWorkoutRir = ensureRirField(els.editWorkoutNote, 'editWorkoutRir') || els.editWorkoutRir;
    els.exerciseNote = ensureExerciseNoteField(els.exerciseNote, els.workoutNote, 'exerciseNote');
    els.quickLogExerciseNote = ensureExerciseNoteField(els.quickLogExerciseNote, els.quickLogNote, 'quickLogExerciseNote');
  }
  ensureAnalysisUi();

  function normalizeExerciseOrder(exercises, workouts = []) {
    const latestById = new Map();
    for (const workout of workouts) {
      const previous = latestById.get(workout.exerciseId);
      if (!previous || workout.date > previous) latestById.set(workout.exerciseId, workout.date);
    }
    const groups = new Map();
    exercises.forEach((exercise, index) => {
      const group = normalizeMuscle(exercise.muscle, exercise.name);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push({ exercise, index });
    });
    for (const list of groups.values()) {
      list.sort((a, b) => {
        const aHas = Number.isFinite(a.exercise.order);
        const bHas = Number.isFinite(b.exercise.order);
        if (aHas && bHas && a.exercise.order !== b.exercise.order) return a.exercise.order - b.exercise.order;
        if (aHas !== bHas) return aHas ? -1 : 1;
        if (aHas && bHas) return a.index - b.index;
        // Migration for data without manual order: keep the previous display order once.
        const favoriteOrder = Number(Boolean(b.exercise.favorite)) - Number(Boolean(a.exercise.favorite));
        if (favoriteOrder) return favoriteOrder;
        const aLatest = latestById.get(a.exercise.id) || String(a.exercise.createdAt || '').slice(0, 10);
        const bLatest = latestById.get(b.exercise.id) || String(b.exercise.createdAt || '').slice(0, 10);
        return bLatest.localeCompare(aLatest)
          || String(b.exercise.createdAt || '').localeCompare(String(a.exercise.createdAt || ''))
          || a.exercise.name.localeCompare(b.exercise.name, 'sv-SE');
      });
      list.forEach(({ exercise }, index) => { exercise.order = index; });
    }
    return exercises;
  }

  // One pass per exercise and date, however many sets it has. Re-entering
  // logging during a pass edits that pass instead of adding another one.
  function setsArePrefix(prefix, sets) {
    return prefix.length <= sets.length
      && prefix.every((set, index) => set.reps === sets[index].reps && set.weight === sets[index].weight);
  }

  function mergeDuplicateWorkouts(workouts) {
    const byExerciseDate = new Map();
    const merged = [];
    for (const workout of workouts) {
      const key = `${workout.exerciseId}\u0000${workout.date}`;
      const existing = byExerciseDate.get(key);
      if (!existing) {
        const copy = { ...workout, sets: workout.sets.map((set) => ({ ...set })) };
        byExerciseDate.set(key, copy);
        merged.push(copy);
        continue;
      }
      // A re-save from the prefilled form repeats the earlier sets (maybe
      // with sets added/removed): the latest snapshot is the whole pass.
      // Otherwise two partial logs the same day are one pass with all sets.
      const sameSnapshot = setsArePrefix(existing.sets, workout.sets) || setsArePrefix(workout.sets, existing.sets);
      existing.sets = sameSnapshot ? workout.sets.map((set,index)=>{
        const prior=existing.sets[index];
        return {...set,...(prior && prior.reps===set.reps && prior.weight===set.weight && set.rir===undefined && prior.rir!==undefined?{rir:prior.rir}:{}),...(prior && prior.reps===set.reps && prior.weight===set.weight && set.restSeconds===undefined && prior.restSeconds!==undefined?{restSeconds:prior.restSeconds}:{})};
      }) : [...existing.sets, ...workout.sets.map((set) => ({ ...set }))];
      if (sameSnapshot && workout.templateId) {
        if (existing.templateId !== workout.templateId) {
          delete existing.templateName;
          delete existing.exerciseIndex;
        }
        Object.assign(existing, workoutTemplateContext(workout));
      } else if (!sameSnapshot && existing.templateId !== workout.templateId) {
        delete existing.templateId; delete existing.templateName; delete existing.exerciseIndex;
      } else if (!sameSnapshot && existing.exerciseIndex !== workout.exerciseIndex) {
        delete existing.exerciseIndex;
      }
      if (sameSnapshot) {
        if (normalizeLoadType(workout.loadType)) existing.loadType = workout.loadType;
      } else if (existing.loadType !== workout.loadType) {
        // Two partial logs with different load semantics cannot be identified
        // as a single known type. Keep every actual set but do not mislabel it.
        existing.loadType = 'unknown';
      }
      const previousMuscles = workoutMuscleContext(existing), nextMuscles = workoutMuscleContext(workout);
      if (sameSnapshot && nextMuscles.primaryMuscle) {
        delete existing.primaryMuscleRegion;
        Object.assign(existing, nextMuscles);
      } else if (!sameSnapshot && JSON.stringify(previousMuscles) !== JSON.stringify(nextMuscles)) {
        // A single historical snapshot cannot describe contradictory partial logs.
        delete existing.primaryMuscle; delete existing.primaryMuscleRegion; delete existing.secondaryMuscles;
      }
      Object.assign(existing,increaseWeightNextContext(workout)); // latest explicitly authored value wins; legacy absence is not a clear
      if (normalizeNote(workout.note)) existing.note = normalizeNote(workout.note);
      if (normalizeRir(workout.rir) !== null) existing.rir = normalizeRir(workout.rir);
    }
    return merged;
  }

  // Optional per-exercise set targets. Missing (Auto) uses the last workout.
  const MAX_TEMPLATE_SETS = 100;
  function templateSetCounts(raw, ids) {
    return Object.fromEntries(ids.flatMap(id => {
      const count = isPlainObject(raw) && Object.hasOwn(raw, id) ? raw[id] : null;
      return Number.isInteger(count) && count >= 1 && count <= MAX_TEMPLATE_SETS ? [[id, count]] : [];
    }));
  }
  function plannedSets(plan, id) {
    return plan?.setCounts && Object.hasOwn(plan.setCounts, id) ? plan.setCounts[id] : null;
  }

  function sanitizeSet(set) {
    const rir=normalizeRir(set.rir);
    const restSeconds = normalizeRestSeconds(set.restSeconds);
    return {reps:Number(set.reps),weight:Number(set.weight),...(rir!==null?{rir}:{}),...(restSeconds!==null?{restSeconds}:{})};
  }

  const LOAD_TYPES = new Set(['external', 'bodyweight', 'assisted', 'unknown']);
  function normalizeLoadType(value) {
    return LOAD_TYPES.has(value) ? value : null;
  }

  function knownLoadType(value) {
    const loadType = normalizeLoadType(value);
    return loadType && loadType !== 'unknown' ? loadType : null;
  }

  // The maximum matches the Worker template-size allowance. Unknown values
  // stay absent; zero is a genuine first exercise position.
  function normalizeExerciseIndex(value) {
    return Number.isInteger(value) && value >= 0 && value < 500 ? value : null;
  }

  // A reminder is an authored boolean on a workout. Missing legacy metadata
  // is different from explicitly leaving the checkbox unchecked.
  function normalizeIncreaseWeightNext(value) { return typeof value==='boolean'?value:undefined; }
  function increaseWeightNextContext(workout) {
    const value=normalizeIncreaseWeightNext(workout?.increaseWeightNext);
    return value===undefined?{}:{increaseWeightNext:value};
  }

  function workoutLoadContext(value) {
    const loadType = normalizeLoadType(value?.loadType);
    return loadType ? { loadType } : {};
  }

  function workoutTemplateContext(value) {
    // Mallen kan ha raderats senare; historiska pass behåller sitt id.
    const id=typeof value?.templateId==='string' && value.templateId.length<=128?value.templateId:'';
    const name=typeof value?.templateName==='string'?value.templateName.trim().slice(0,80):'';
    const index = normalizeExerciseIndex(value?.exerciseIndex);
    return id ? { templateId: id, ...(name ? { templateName: name } : {}),
      ...(index !== null ? { exerciseIndex: index } : {}) } : {};
  }

  const MAX_TRAINING_PHASES = 500;
  const MAX_CARDIO_ENTRIES = 20000;
  const MAX_CARDIO_PLANS = 500;
  const CARDIO_ACTIVITY_IDS = Object.freeze(['treadmill_walk','treadmill_run','bike','stair_climber','elliptical','rower','outdoor_walk','outdoor_run','other']);
  const CARDIO_NUMERIC_FIELDS = Object.freeze({speedKmh:[0,100], inclinePercent:[-30,100], level:[0,1000], distanceKm:[0,1000]});

  function validRecordDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
  }
  function validRecordTimestamp(value) {
    return typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));
  }
  function validRecordId(value) {
    return typeof value === 'string' && value.length >= 1 && value.length <= 128;
  }
  function validOptionalRecordText(value,max) {
    return value === undefined || (typeof value === 'string' && value.length <= max);
  }

  // Whitelist the new data locally as well as in the sync Worker. Optional
  // numbers are kept only when explicitly supplied (zero is a real value).
  function sanitizeTrainingPhases(raw) {
    const phases = [], ids = new Set();
    if (!Array.isArray(raw)) return phases;
    for (const item of raw) {
      if (phases.length >= MAX_TRAINING_PHASES) break;
      if (!isPlainObject(item) || !validRecordId(item.id) || ids.has(item.id)
          || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80
          || !validRecordDate(item.startDate)
          || (item.endDate !== undefined && (!validRecordDate(item.endDate) || item.endDate < item.startDate))
          || !validOptionalRecordText(item.description,500)
          || !validRecordTimestamp(item.createdAt) || !validRecordTimestamp(item.updatedAt)) continue;
      ids.add(item.id);
      phases.push({id:item.id,name:item.name.trim(),startDate:item.startDate,
        ...(item.endDate !== undefined ? {endDate:item.endDate} : {}),
        ...(item.description?.trim() ? {description:item.description.trim()} : {}),
        createdAt:item.createdAt,updatedAt:item.updatedAt});
    }
    return phases;
  }

  function sanitizeCardioEntries(raw) {
    const entries = [], ids = new Set();
    if (!Array.isArray(raw)) return entries;
    for (const item of raw) {
      if (entries.length >= MAX_CARDIO_ENTRIES) break;
      if (!isPlainObject(item) || !validRecordId(item.id) || ids.has(item.id)
          || !validRecordDate(item.date) || !CARDIO_ACTIVITY_IDS.includes(item.activity)
          || (item.customName !== undefined && (item.activity !== 'other' || !validOptionalRecordText(item.customName,80)))
          || !Number.isInteger(item.durationMinutes) || item.durationMinutes < 1 || item.durationMinutes > 1440
          || !validOptionalRecordText(item.note,500)
          || !validRecordTimestamp(item.createdAt) || !validRecordTimestamp(item.updatedAt)) continue;
      const fields = {};
      let invalid = false;
      for (const [field,[min,max]] of Object.entries(CARDIO_NUMERIC_FIELDS)) {
        if (item[field] === undefined) continue;
        if (!Number.isFinite(item[field]) || item[field] < min || item[field] > max) { invalid = true; break; }
        fields[field] = item[field];
      }
      if (invalid) continue;
      ids.add(item.id);
      entries.push({id:item.id,date:item.date,activity:item.activity,
        ...(item.customName?.trim() ? {customName:item.customName.trim()} : {}),durationMinutes:item.durationMinutes,
        ...fields,...(item.note?.trim() ? {note:item.note.trim()} : {}),...cardioEntryLinks(item),createdAt:item.createdAt,updatedAt:item.updatedAt});
    }
    return entries;
  }

  function cardioEntryLinks(item) {
    const planId=validRecordId(item?.planId) ? item.planId : null;
    const templateId=validRecordId(item?.templateId) ? item.templateId : null;
    const templateName=templateId && typeof item?.templateName==='string' && item.templateName.length<=80 ? item.templateName.trim() : '';
    return {...(planId ? {planId} : {}),...(templateId ? {templateId} : {}),...(templateName ? {templateName} : {})};
  }
  // Omitted rule (including canonical all seven days) means this template
  // is eligible on every day. Standalone weekdays are a separate schedule.
  function sanitizeTemplateDays(raw,templateIds) {
    if (raw===undefined) return [];
    if (!Array.isArray(raw) || raw.length>templateIds.length) return null;
    const seen=new Set(), result=[];
    for (const item of raw) {
      if (!isPlainObject(item) || !validRecordId(item.templateId) || !templateIds.includes(item.templateId) || seen.has(item.templateId)
          || !Array.isArray(item.weekdays) || item.weekdays.length<1 || item.weekdays.length>7
          || new Set(item.weekdays).size!==item.weekdays.length
          || !item.weekdays.every(day=>Number.isInteger(day)&&day>=0&&day<=6)) return null;
      seen.add(item.templateId);
      if (item.weekdays.length<7) result.push({templateId:item.templateId,weekdays:[...item.weekdays].sort((a,b)=>a-b)});
    }
    return result;
  }
  function sanitizeCardioPlans(raw) {
    const plans=[], ids=new Set();
    if (!Array.isArray(raw)) return plans;
    for (const item of raw) {
      if (plans.length>=MAX_CARDIO_PLANS) break;
      if (!isPlainObject(item) || !validRecordId(item.id) || ids.has(item.id)
          || !CARDIO_ACTIVITY_IDS.includes(item.activity)
          || (item.customName !== undefined && (item.activity !== 'other' || !validOptionalRecordText(item.customName,80)))
          || (item.durationMinutes !== undefined && (!Number.isInteger(item.durationMinutes) || item.durationMinutes<1 || item.durationMinutes>1440))
          || !Array.isArray(item.weekdays) || item.weekdays.length>7 || new Set(item.weekdays).size!==item.weekdays.length
          || !item.weekdays.every(day=>Number.isInteger(day)&&day>=0&&day<=6)
          || !Array.isArray(item.templateIds) || item.templateIds.length>500 || new Set(item.templateIds).size!==item.templateIds.length
          || !item.templateIds.every(validRecordId)
          || !validRecordTimestamp(item.createdAt) || !validRecordTimestamp(item.updatedAt)) continue;
      const fields={}; let invalid=false;
      for (const [field,[min,max]] of Object.entries(CARDIO_NUMERIC_FIELDS)) {
        if (item[field]===undefined) continue;
        if (!Number.isFinite(item[field]) || item[field]<min || item[field]>max) { invalid=true; break; }
        fields[field]=item[field];
      }
      if (invalid) continue;
      const templateDays=sanitizeTemplateDays(item.templateDays,item.templateIds);
      if (!templateDays) continue;
      ids.add(item.id);
      plans.push({id:item.id,activity:item.activity,
        ...(item.customName?.trim()?{customName:item.customName.trim()}:{}),
        ...(item.durationMinutes!==undefined?{durationMinutes:item.durationMinutes}:{}),
        ...fields,weekdays:[...item.weekdays],templateIds:[...item.templateIds],
        ...(templateDays.length?{templateDays}:{}),createdAt:item.createdAt,updatedAt:item.updatedAt});
    }
    return plans;
  }

  const DEFAULT_WEIGHT_STEP_KG = 2.5;
  // Missing (older client/record) and explicitly reset (null) are distinct.
  function normalizeWeightStep(value) {
    if (value === null) return null;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.01 || value > 2000
        || Math.abs(value * 100 - Math.round(value * 100)) > 1e-8) return undefined;
    return Math.round(value * 100) / 100;
  }

  function weightStepContext(exercise) {
    const value = normalizeWeightStep(exercise?.weightStepKg);
    return value !== undefined ? {weightStepKg:value} : {};
  }

  const EXECUTION_MARKER_TYPES = Object.freeze(['machine','technique','rom','grip','seat','foot','break','custom']);
  const MAX_EXECUTION_MARKERS = 200;
  // Undefined is not a deletion: older clients may not know this field.
  // Empty arrays are explicit; reject the whole malformed array rather than
  // accidentally dropping a valid historical marker or sending partial data.
  function normalizeExecutionMarkers(value) {
    if (!Array.isArray(value) || value.length > MAX_EXECUTION_MARKERS) return undefined;
    const ids = new Set(), markers = [];
    for (const item of value) {
      if (!isPlainObject(item) || !Object.keys(item).every(key=>['id','date','type','note'].includes(key))
          || !validRecordId(item.id) || ids.has(item.id)
          || !validRecordDate(item.date) || !EXECUTION_MARKER_TYPES.includes(item.type)
          || !validOptionalRecordText(item.note,500)) return undefined;
      ids.add(item.id);
      const note=item.note?.trim();
      markers.push({id:item.id,date:item.date,type:item.type,...(note ? {note} : {})});
    }
    const compare=(a,b)=>a<b?-1:a>b?1:0;
    return markers.sort((a,b)=>compare(a.date,b.date)||compare(a.id,b.id));
  }
  function executionMarkerContext(exercise) {
    const markers=normalizeExecutionMarkers(exercise?.executionMarkers);
    return markers!==undefined?{executionMarkers:markers}:{};
  }
  const executionMarkersFingerprint=value=>JSON.stringify(normalizeExecutionMarkers(value)??null);

  // The dialog supplies its original array to reject a stale edit. Another
  // profile or a replacement of the exercise must never receive this edit.
  async function commitExerciseMarkers(exerciseId, markers, expectedMarkers=undefined) {
    const next=normalizeExecutionMarkers(markers);
    if (next===undefined) return false;
    const model=data, exercise=model.exercises.find(item=>item.id===exerciseId);
    if (!exercise || pendingLocalWrites || accountSyncing || accountMaintenance
        || (arguments.length>=3 && executionMarkersFingerprint(exercise.executionMarkers)!==executionMarkersFingerprint(expectedMarkers))) {
      showToast(t('Övningens data har ändrats eller sparas. Kontrollera förändringarna igen.', 'Exercise data changed or is being saved. Check the changes again.'));
      return false;
    }
    if (executionMarkersFingerprint(exercise.executionMarkers)===executionMarkersFingerprint(next)) return true;
    const previous=exercise.executionMarkers;
    exercise.executionMarkers=next;
    const saved=await saveData({requireMarkerSnapshot:true,expectedMarker:{exerciseId,prior:executionMarkersFingerprint(previous)}});
    const current=data===model && model.exercises.find(item=>item.id===exerciseId)===exercise && exercise.executionMarkers===next;
    if (!saved && current) {
      if(previous===undefined) delete exercise.executionMarkers;
      else exercise.executionMarkers=previous;
    }
    return saved && current;
  }

  function readWeightStep(input) {
    const raw = input?.value.trim() || '';
    if (!raw) { input?.removeAttribute('aria-invalid'); return {ok:true,value:null}; }
    const value = /^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(raw)
      ? normalizeWeightStep(Number(raw.replace(',', '.'))) : undefined;
    if (value === undefined) {
      markInvalid(input,t('Ange ett viktsteg på 0,01–2000 kg med högst två decimaler.', 'Enter a weight step of 0.01–2000 kg with at most two decimal places.'));
      return {ok:false};
    }
    input.removeAttribute('aria-invalid');
    return {ok:true,value};
  }

  function exerciseWeightStep(exercise) {
    return normalizeWeightStep(exercise?.weightStepKg) ?? DEFAULT_WEIGHT_STEP_KG;
  }

  // Decimal input may contain finer manual precision than the configured step.
  // Use integer decimal arithmetic, not binary floating-point or one-decimal
  // rounding: repeatedly pressing + and − must return exactly to the start.
  function steppedWeight(raw, signedStep) {
    const normalized = String(raw ?? '').trim().replace(/\s+/g,'').replace(',','.');
    // Keep absurd pasted strings unchanged for the existing validation path;
    // never allocate a huge integer or quietly reset an extreme manual value.
    if (normalized.length > 128) return raw;
    const current = Number.isFinite(parseDecimal(normalized)) ? normalized : '0';
    const [whole,fraction=''] = current.split('.');
    const digits = Math.max(2,fraction.length);
    const scale = 10n ** BigInt(digits);
    const base = BigInt(whole) * scale + BigInt(fraction.padEnd(digits,'0'));
    const delta = BigInt(Math.round(signedStep*100)) * (scale/100n);
    const next = base+delta > 0n ? base+delta : 0n;
    const decimal = String(next % scale).padStart(digits,'0').replace(/0+$/,'');
    return formatWeightInput(String(next/scale)+(decimal?'.'+decimal:''));
  }

  function sanitizeData(raw) {
    if (!isPlainObject(raw) || !Array.isArray(raw.exercises) || !Array.isArray(raw.workouts)) {
      throw new Error(t('Ogiltig data', 'Invalid data'));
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
      const exerciseNote = normalizeNote(item.note ?? item.exerciseNote ?? item.permanentNote);
      const muscle = normalizeMuscle(item.muscle, name);
      const muscleRegion = normalizeMuscleRegion(item.muscleRegion, muscle);
      exercises.push({
        id,
        name,
        muscle,
        ...(muscleRegion ? { muscleRegion } : {}),
        ...workoutLoadContext(item),
        ...weightStepContext(item),
        ...executionMarkerContext(item),
        ...(Array.isArray(item.secondaryMuscles) ? {secondaryMuscles: normalizeSecondaryMuscles(item.secondaryMuscles, muscle)} : {}),
        favorite: item.favorite === true,
        order: item.order === null || item.order === undefined || item.order === ''
          ? null : (Number.isFinite(Number(item.order)) ? Number(item.order) : null),
        createdAt: String(item.createdAt || new Date().toISOString()),
        ...(exerciseNote ? { note: exerciseNote } : {}),
      });
    }

    const workouts = [];
    for (const item of raw.workouts) {
      if (!isPlainObject(item) || !exerciseIds.has(String(item.exerciseId))) continue;
      const date = String(item.date ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Array.isArray(item.sets)) continue;
      const sets = item.sets
        .filter(isPlainObject)
        .map(sanitizeSet)
        .filter((set) => Number.isInteger(set.reps) && set.reps > 0 && Number.isFinite(set.weight) && set.weight >= 0);
      if (!sets.length) continue;
      const workout = { id: String(item.id || uid()), exerciseId: String(item.exerciseId), date, sets, ...workoutTemplateContext(item), ...workoutLoadContext(item), ...workoutMuscleContext(item), ...increaseWeightNextContext(item) };
      const note = normalizeNote(item.note);
      if (note) workout.note = note;
      const rir = normalizeRir(item.rir);
      if (rir !== null) workout.rir = rir;
      workouts.push(workout);
    }

    const templates = [];
    const templateIds = new Set();
    if (Array.isArray(raw.templates)) {
      for (const item of raw.templates) {
        if (!isPlainObject(item)) continue;
        const name = String(item.name ?? '').trim().slice(0, 80);
        const id = String(item.id || uid());
        if (!name || templateIds.has(id)) continue;
        const seen = new Set();
        const exerciseIdsForTemplate = (Array.isArray(item.exerciseIds) ? item.exerciseIds : [])
          .map(String).filter((exerciseId) => exerciseIds.has(exerciseId) && !seen.has(exerciseId) && seen.add(exerciseId));
        if (!exerciseIdsForTemplate.length) continue;
        templateIds.add(id);
        templates.push({
          id, name, exerciseIds: exerciseIdsForTemplate,
          setCounts: templateSetCounts(item.setCounts, exerciseIdsForTemplate),
          createdAt: String(item.createdAt || new Date().toISOString()),
          updatedAt: String(item.updatedAt || item.createdAt || new Date().toISOString()),
        });
      }
    }
    let activeTemplateSession = null;
    if (isPlainObject(raw.activeTemplateSession) && templateIds.has(String(raw.activeTemplateSession.templateId))) {
      const template = templates.find((item) => item.id === String(raw.activeTemplateSession.templateId));
      const seen = new Set();
      // Pågående pass har en egen övningslista (snapshot av mallen vid start),
      // så övningar kan läggas till/bytas ut i passet utan att mallen ändras.
      // Äldre sparade pass saknar listan och faller tillbaka på mallens.
      const sessionSeen = new Set();
      // Utkast är lokal data och skickas aldrig som träningshistorik till molnet.
      const rawDraft = raw.activeTemplateSession;
      const draftExercises = sanitizeData({
        exercises: Array.isArray(rawDraft.draftExercises) ? rawDraft.draftExercises : [],
        workouts: [],
      }).exercises.filter(exercise => !exerciseIds.has(exercise.id));
      const draftIds = new Set([...exerciseIds, ...draftExercises.map(exercise => exercise.id)]);
      const draftWorkouts = [];
      const draftSeen = new Set();
      for (const item of Array.isArray(rawDraft.draftWorkouts) ? rawDraft.draftWorkouts : []) {
        if (!isPlainObject(item) || !draftIds.has(String(item.exerciseId)) || draftSeen.has(String(item.exerciseId))) continue;
        const sets = (Array.isArray(item.sets) ? item.sets : []).filter(isPlainObject)
          .map(sanitizeSet)
          .filter(set => Number.isInteger(set.reps) && set.reps > 0 && set.reps <= 1000 && Number.isFinite(set.weight) && set.weight >= 0 && set.weight <= 2000).slice(0,100);
        if (!sets.length) continue;
        draftSeen.add(String(item.exerciseId));
        const exerciseIndex = normalizeExerciseIndex(item.exerciseIndex);
        draftWorkouts.push({ exerciseId: String(item.exerciseId), sets, note: normalizeNote(item.note),
          rir: normalizeRir(item.rir), exerciseNote: normalizeNote(item.exerciseNote), ...workoutLoadContext(item), ...workoutMuscleContext(item), ...increaseWeightNextContext(item),
          ...(exerciseIndex !== null ? { exerciseIndex } : {}) });
      }
      const sessionExerciseIds = (Array.isArray(raw.activeTemplateSession.exerciseIds)
        ? raw.activeTemplateSession.exerciseIds : []).map(String)
        .filter((id) => draftIds.has(id) && !sessionSeen.has(id) && sessionSeen.add(id));
      // An explicitly empty snapshot is authoritative: removing the last
      // exercise must not resurrect the template on import/reload. Only
      // pre-snapshot legacy sessions fall back to the template.
      const exerciseIdsForSession = Array.isArray(rawDraft.exerciseIds)
        ? sessionExerciseIds : [...template.exerciseIds];
      activeTemplateSession = {
        templateId: template.id,
        templateName: typeof rawDraft.templateName === 'string' && rawDraft.templateName.trim()
          ? rawDraft.templateName.trim().slice(0, 80) : template.name,
        exerciseIds: exerciseIdsForSession,
        setCounts: templateSetCounts(rawDraft.setCounts, exerciseIdsForSession),
        date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.activeTemplateSession.date || ''))
          ? String(raw.activeTemplateSession.date) : localDateString(),
        completedExerciseIds: (Array.isArray(raw.activeTemplateSession.completedExerciseIds)
          ? raw.activeTemplateSession.completedExerciseIds : []).map(String)
          .filter((id) => exerciseIdsForSession.includes(id) && !seen.has(id) && seen.add(id)),
        startedAt: String(raw.activeTemplateSession.startedAt || new Date().toISOString()),
        ...(typeof rawDraft.editorSessionId==='string' && rawDraft.editorSessionId.length<=100 ? {editorSessionId:rawDraft.editorSessionId} : {}),
        editorRevisions:Object.fromEntries(Object.entries(isPlainObject(rawDraft.editorRevisions)?rawDraft.editorRevisions:{}).filter(([id,value])=>draftIds.has(id)&&typeof value==='string'&&value.length<=100)),
        draftWorkouts, draftExercises,
      };
    }
    const bodyWeights = [];
    const bodyWeightIds = new Set();
    const bodyWeightDates = new Set();
    if (Array.isArray(raw.bodyWeights)) {
      for (const item of raw.bodyWeights) {
        if (!isPlainObject(item)) continue;
        const date = String(item.date ?? '');
        const weight = typeof item.weight === 'string'
          ? Number(item.weight.trim().replace(',', '.')) : Number(item.weight);
        const id = String(item.id || uid());
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || bodyWeightDates.has(date)
            || bodyWeightIds.has(id) || !Number.isFinite(weight) || weight < 10 || weight > 500) continue;
        const parsed = new Date(`${date}T00:00:00`);
        if (Number.isNaN(parsed.getTime()) || localDateString(parsed) !== date) continue;
        bodyWeightIds.add(id); bodyWeightDates.add(date);
        bodyWeights.push({ id, date, weight });
      }
      bodyWeights.sort((a, b) => a.date.localeCompare(b.date));
    }
    const mergedWorkouts = mergeDuplicateWorkouts(workouts);
    normalizeExerciseOrder(exercises, mergedWorkouts);
    const selectedExerciseId = exerciseIds.has(String(raw.selectedExerciseId))
      ? String(raw.selectedExerciseId)
      : (exercises[0]?.id ?? null);

    return { exercises, workouts: mergedWorkouts, templates, activeTemplateSession, selectedExerciseId, bodyWeights,
      trainingPhases: sanitizeTrainingPhases(raw.trainingPhases), cardioEntries: sanitizeCardioEntries(raw.cardioEntries), cardioPlans: sanitizeCardioPlans(raw.cardioPlans) };
  }

  let homeTemplateId = null;
  let homeDate = '';
  const weekdays = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'];
  // Enhetens schema hålls utanför synkserverns fasta mallformat.
  function trainingDays(id) {
    if (!id) return [];
    try {
      const days = JSON.parse(localStorage.getItem(profileKey('gymlogg-days-' + id)));
      return weekdays.map((_, i) => i).filter(i => Array.isArray(days) && days.includes(i));
    } catch { return []; }
  }

  // Enhetens visningsval följer lokal profil, men skickas aldrig till molnet.
  const HOME_PASS_SETTING = profileKey('gymlogg-show-home-pass');
  function showHomePass() {
    try { return localStorage.getItem(HOME_PASS_SETTING) !== 'false'; }
    catch { return true; }
  }

  function homePasses() {
    const day = (new Date().getDay() + 6) % 7;
    const today = [], other = [];
    for (const template of data.templates || []) {
      (trainingDays(template.id).includes(day) ? today : other).push(template);
    }
    return { list: today.concat(other), today };
  }
  let analysisDataRevision = 0;
  let analysisQuickCache = null;
  let data = { exercises: [], workouts: [], templates: [], activeTemplateSession: null, selectedExerciseId: null, bodyWeights: [], trainingPhases: [], cardioEntries: [], cardioPlans: [] };

  function compactExercise(exercise) {
    const created = Date.parse(exercise.createdAt);
    const record = { i: exercise.id, n: exercise.name, m: normalizeMuscle(exercise.muscle, exercise.name) };
    const region = normalizeMuscleRegion(exercise.muscleRegion, record.m);
    if (region) record.g = region;
    const loadType = normalizeLoadType(exercise.loadType);
    if (loadType) record.l = loadType;
    const weightStep = normalizeWeightStep(exercise.weightStepKg);
    if (weightStep !== undefined) record.ws = weightStep;
    const markers = normalizeExecutionMarkers(exercise.executionMarkers);
    if (markers !== undefined) record.em = markers;
    if (Array.isArray(exercise.secondaryMuscles)) record.h = normalizeSecondaryMuscles(exercise.secondaryMuscles, record.m);
    if (exercise.favorite) record.f = 1;
    if (Number.isFinite(exercise.order)) record.o = exercise.order;
    if (Number.isFinite(created)) record.c = created;
    const note = normalizeNote(exercise.note);
    if (note) record.p = note;
    return record;
  }

  function compactWorkout(workout) {
    const record = {
      i: workout.id,
      x: workout.exerciseId,
      d: workout.date,
      s: workout.sets.map((set) => {
        const rir = normalizeRir(set.rir), rest = normalizeRestSeconds(set.restSeconds);
        return rest !== null ? [set.reps,set.weight,rir,rest] : rir === null ? [set.reps,set.weight] : [set.reps,set.weight,rir];
      }),
    };
    const note = normalizeNote(workout.note);
    if (note) record.n = note;
    const rir = normalizeRir(workout.rir);
    if (rir !== null) record.r = rir;
    const increase=normalizeIncreaseWeightNext(workout.increaseWeightNext);
    if(increase!==undefined)record.wn=increase;
    if (workout.templateId) record.t = workout.templateId;
    if (workout.templateName) record.q = workout.templateName;
    const loadType = normalizeLoadType(workout.loadType);
    if (loadType) record.l = loadType;
    const index = normalizeExerciseIndex(workout.exerciseIndex);
    if (workout.templateId && index !== null) record.z = index;
    const muscles = workoutMuscleContext(workout);
    if (muscles.primaryMuscle) {
      record.m = muscles.primaryMuscle; record.h = muscles.secondaryMuscles;
      if (muscles.primaryMuscleRegion) record.g = muscles.primaryMuscleRegion;
    }
    return record;
  }

  function compactTemplate(template) {
    const created = Date.parse(template.createdAt);
    const updated = Date.parse(template.updatedAt);
    const record = { i: template.id, n: template.name, x: [...template.exerciseIds] };
    const counts = templateSetCounts(template.setCounts, template.exerciseIds);
    if (Object.keys(counts).length) record.s = counts;
    if (Number.isFinite(created)) record.c = created;
    if (Number.isFinite(updated)) record.u = updated;
    return record;
  }

  function compactBodyWeight(entry) { return { i: entry.id, d: entry.date, w: entry.weight }; }
  function expandData(exercises, workouts, selectedExerciseId, templates = [], activeTemplateSession = null, bodyWeights = [], trainingPhases = [], cardioEntries = [], cardioPlans = []) {
    return sanitizeData({
      exercises: exercises.map((item) => ({
        id: item.i,
        name: item.n,
        muscle: item.m || '',
        muscleRegion: item.g,
        loadType: item.l, secondaryMuscles: item.h, weightStepKg: item.ws, executionMarkers: item.em,
        favorite: item.f === 1,
        order: item.o,
        note: item.p,
        createdAt: item.c ? new Date(item.c).toISOString() : new Date().toISOString(),
      })),
      workouts: workouts.map((item) => ({
        id: item.i,
        exerciseId: item.x,
        date: item.d,
        note: item.n,
        rir: item.r,
        templateId: item.t, templateName: item.q,
        loadType: item.l, exerciseIndex: item.z, primaryMuscle: item.m, primaryMuscleRegion: item.g, secondaryMuscles: item.h, increaseWeightNext:item.wn,
        sets: Array.isArray(item.s)
          ? item.s.map((set) => Array.isArray(set)
            ? { reps: set[0], weight: set[1], rir: set[2], restSeconds: set[3] }
            : set)
          : [],
      })),
      templates: (Array.isArray(templates) ? templates : []).map((item) => isPlainObject(item) && item.i ? ({
        id: item.i, name: item.n, exerciseIds: item.x, setCounts: item.s,
        createdAt: item.c ? new Date(item.c).toISOString() : new Date().toISOString(),
        updatedAt: item.u ? new Date(item.u).toISOString() : new Date().toISOString(),
      }) : item),
      activeTemplateSession,
      selectedExerciseId,
      bodyWeights: (Array.isArray(bodyWeights) ? bodyWeights : []).map((item) =>
        isPlainObject(item) && item.i ? { id: item.i, date: item.d, weight: item.w } : item),
      trainingPhases, cardioEntries, cardioPlans,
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
      return { exercises: [], workouts: [], templates: [], activeTemplateSession: null, selectedExerciseId: null, bodyWeights: [], trainingPhases: [], cardioEntries: [], cardioPlans: [] };
    }
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error(t('IndexedDB saknas', 'IndexedDB unavailable')));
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
      request.onerror = () => reject(request.error || new Error(t('IndexedDB-fel', 'IndexedDB error')));
      request.onblocked = () => reject(new Error(t('IndexedDB blockerad', 'IndexedDB blocked')));
    });
  }

  function idbRequest(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error(t('IndexedDB-fel', 'IndexedDB error')));
    });
  }

  // Legacy v129 writes clear the entire main meta store. Store schema-5
  // collections in their own profile-scoped database, with a revisioned
  // main-meta mirror for recovery. An explicit empty collection is a record,
  // not "missing"; it must win over any older nonempty mirror.
  const METADATA_DB_NAME = profileKey('gymlogg-metadata-db');
  const METADATA_FALLBACK_KEY = profileKey('gymlogg-metadata-v1');
  const METADATA_MARKER_KEY = profileKey('gymlogg-metadata-revision-v1');
  const PLANNING_KEY = 'planning-v6';
  const PLANNING_FALLBACK_KEY = profileKey('gymlogg-cardio-planning-v6');
  const PLANNING_MARKER_KEY = profileKey('gymlogg-cardio-planning-revision-v6');
  const DAYS_KEY='planning-days-v7';
  const DAYS_FALLBACK_KEY=profileKey('gymlogg-cardio-days-v7');
  const DAYS_MARKER_KEY=profileKey('gymlogg-cardio-days-revision-v7');
  let metadataDb = null, metadataState = null, metadataUnavailable = false;

  function metadataRecord(value, revision = 0, planningRevision = value?.planningRevision ?? 0, daysRevision=value?.daysRevision??0) {
    return {k:'data', revision:Number.isSafeInteger(revision) && revision >= 0 ? revision : 0,
      planningRevision:Number.isSafeInteger(planningRevision) && planningRevision >= 0 ? planningRevision : 0,
      daysRevision:Number.isSafeInteger(daysRevision)&&daysRevision>=0?daysRevision:0,
      trainingPhases:sanitizeTrainingPhases(value?.trainingPhases),
      cardioEntries:sanitizeCardioEntries(value?.cardioEntries),cardioPlans:sanitizeCardioPlans(value?.cardioPlans)};
  }
  // Old v130/131 clients write only the 'data' record. A separate v6 key
  // therefore keeps reusable plans and links safe without changing DB version.
  function planningRecord(value,revision=0) {
    return {k:PLANNING_KEY,revision:Number.isSafeInteger(revision)&&revision>=0?revision:0,
      daysRevision:Number.isSafeInteger(value?.daysRevision)&&value.daysRevision>=0?value.daysRevision:0,
      cardioPlans:sanitizeCardioPlans(value?.cardioPlans),
      links:sanitizeCardioEntries(value?.cardioEntries).flatMap(entry=>{
        const links=cardioEntryLinks(entry);
        return Object.keys(links).length?[{id:entry.id,date:entry.date,...links}]:[];
      })};
  }
  function validPlanningRecord(row) {
    return isPlainObject(row) && Number.isSafeInteger(row.revision) && row.revision>=0
      && Array.isArray(row.cardioPlans) && Array.isArray(row.links);
  }
  function sanitizePlanningRecord(row) {
    const links=[], seen=new Set();
    for (const item of row.links) {
      if (links.length>=MAX_CARDIO_ENTRIES) break;
      if (!isPlainObject(item) || !validRecordId(item.id) || !validRecordDate(item.date) || seen.has(item.id)) continue;
      const fields=cardioEntryLinks(item);
      if (!Object.keys(fields).length) continue;
      seen.add(item.id); links.push({id:item.id,date:item.date,...fields});
    }
    return {k:PLANNING_KEY,revision:row.revision,daysRevision:Number.isSafeInteger(row.daysRevision)&&row.daysRevision>=0?row.daysRevision:0,cardioPlans:sanitizeCardioPlans(row.cardioPlans),links};
  }
  function planningMirror(record) {
    return record?.planningRevision>0 ? planningRecord(record,record.planningRevision) : null;
  }
  function applyPlanning(record,planning) {
    const links=new Map(planning.links.map(link=>[link.id,link]));
    // Never resurrect entries, never copy a link onto an entry that a legacy
    // client moved to a different date. Empty planning record clears all links.
    record.cardioEntries=record.cardioEntries.map(entry=>{
      const {planId,templateId,templateName,...base}=entry;
      const old=links.get(entry.id);
      return old?.date===entry.date?{...base,...cardioEntryLinks(old)}:base;
    });
    record.cardioPlans=sanitizeCardioPlans(planning.cardioPlans);
    record.planningRevision=planning.revision;
  }
  // v132 can update the v6 planning record but cannot touch this key.
  // Empty restrictions are represented by a committed empty record.
  function daysRecord(value,revision=0) {
    return {k:DAYS_KEY,revision:Number.isSafeInteger(revision)&&revision>=0?revision:0,
      restrictions:sanitizeCardioPlans(value?.cardioPlans).flatMap(plan=>plan.templateDays?.length
        ?[{planId:plan.id,templateDays:plan.templateDays}]:[])};
  }
  function validDaysRecord(row) {
    return isPlainObject(row)&&Number.isSafeInteger(row.revision)&&row.revision>=0&&Array.isArray(row.restrictions);
  }
  function sanitizeDaysRecord(row) {
    const restrictions=[], seen=new Set();
    for (const item of row.restrictions) {
      if (restrictions.length>=MAX_CARDIO_PLANS) break;
      if (!isPlainObject(item)||!validRecordId(item.planId)||seen.has(item.planId)||!Array.isArray(item.templateDays)||item.templateDays.length>500) continue;
      const templateIds=item.templateDays.map(rule=>rule?.templateId);
      if (!templateIds.every(validRecordId)) continue;
      const templateDays=sanitizeTemplateDays(item.templateDays,templateIds);
      if (!templateDays?.length) continue;
      seen.add(item.planId); restrictions.push({planId:item.planId,templateDays});
    }
    return {k:DAYS_KEY,revision:row.revision,restrictions};
  }
  function daysMirror(record) {
    return record?.daysRevision>0?daysRecord(record,record.daysRevision):null;
  }
  function applyTemplateDays(record,days) {
    const restrictions=new Map(days.restrictions.map(row=>[row.planId,row.templateDays]));
    record.cardioPlans=record.cardioPlans.map(plan=>{
      const {templateDays,...base}=plan;
      const templateIds=new Set(plan.templateIds);
      const retained=(restrictions.get(plan.id)||[]).filter(rule=>templateIds.has(rule.templateId));
      return retained.length?{...base,templateDays:retained}:base;
    });
    record.daysRevision=days.revision;
  }
  function validMetadataRecord(value) {
    return isPlainObject(value) && Number.isSafeInteger(value.revision) && value.revision >= 0
      && Array.isArray(value.trainingPhases) && Array.isArray(value.cardioEntries);
  }
  function openMetadataDatabase() {
    return new Promise((resolve,reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const request = indexedDB.open(METADATA_DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('records')) request.result.createObjectStore('records',{keyPath:'k'});
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Metadata database unavailable'));
      request.onblocked = () => reject(new Error('Metadata database blocked'));
    });
  }
  function metadataLocalFallback() {
    try {
      const row = JSON.parse(localStorage.getItem(METADATA_FALLBACK_KEY) || 'null');
      return validMetadataRecord(row) ? metadataRecord(row,row.revision) : null;
    } catch { return null; }
  }
  function planningLocalFallback() {
    try {
      const row=JSON.parse(localStorage.getItem(PLANNING_FALLBACK_KEY)||'null');
      return validPlanningRecord(row)?sanitizePlanningRecord(row):null;
    } catch { return null; }
  }
  function daysLocalFallback() {
    try {
      const row=JSON.parse(localStorage.getItem(DAYS_FALLBACK_KEY)||'null');
      return validDaysRecord(row)?sanitizeDaysRecord(row):null;
    } catch { return null; }
  }
  function metadataMarker(key=METADATA_MARKER_KEY) {
    try {
      const revision = Number(localStorage.getItem(key) || 0);
      return Number.isSafeInteger(revision) && revision > 0 ? revision : 0;
    } catch { return 0; }
  }
  async function writeMetadataRecord(record) {
    if (metadataDb) {
      // Do not fall back on quota/write failure: old authoritative data must
      // remain intact, and the caller reports that the operation failed.
      await new Promise((resolve,reject) => {
        const tx = metadataDb.transaction('records','readwrite');
        tx.objectStore('records').put(record);
        tx.objectStore('records').put(planningRecord(record,record.planningRevision));
        tx.objectStore('records').put(daysRecord(record,record.daysRevision));
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('Metadata write failed'));
      });
      // A stale local fallback must never win over the current revision.
      try { localStorage.removeItem(METADATA_FALLBACK_KEY); localStorage.removeItem(PLANNING_FALLBACK_KEY); localStorage.removeItem(DAYS_FALLBACK_KEY); } catch { /* revision wins */ }
    } else {
      const old=localStorage.getItem(METADATA_FALLBACK_KEY), oldPlanning=localStorage.getItem(PLANNING_FALLBACK_KEY), oldDays=localStorage.getItem(DAYS_FALLBACK_KEY);
      try {
        localStorage.setItem(METADATA_FALLBACK_KEY,JSON.stringify(record));
        localStorage.setItem(PLANNING_FALLBACK_KEY,JSON.stringify(planningRecord(record,record.planningRevision)));
        localStorage.setItem(DAYS_FALLBACK_KEY,JSON.stringify(daysRecord(record,record.daysRevision)));
      } catch (error) {
        if (old===null) localStorage.removeItem(METADATA_FALLBACK_KEY); else localStorage.setItem(METADATA_FALLBACK_KEY,old);
        if (oldPlanning===null) localStorage.removeItem(PLANNING_FALLBACK_KEY); else localStorage.setItem(PLANNING_FALLBACK_KEY,oldPlanning);
        if (oldDays===null) localStorage.removeItem(DAYS_FALLBACK_KEY); else localStorage.setItem(DAYS_FALLBACK_KEY,oldDays);
        throw error;
      }
    }
    try { localStorage.setItem(METADATA_MARKER_KEY,String(record.revision)); localStorage.setItem(PLANNING_MARKER_KEY,String(record.planningRevision)); localStorage.setItem(DAYS_MARKER_KEY,String(record.daysRevision)); } catch { /* authoritative record already saved */ }
  }
  async function initMetadata(mirror) {
    const fallback=metadataLocalFallback(), planningFallback=planningLocalFallback(), daysFallback=daysLocalFallback();
    let sidecar=null, planningSidecar=null, daysSidecar=null;
    try {
      metadataDb=await openMetadataDatabase();
      const store=metadataDb.transaction('records','readonly').objectStore('records');
      const [row,planning,days]=await Promise.all([idbRequest(store.get('data')),idbRequest(store.get(PLANNING_KEY)),idbRequest(store.get(DAYS_KEY))]);
      if (validMetadataRecord(row)) sidecar=metadataRecord(row,row.revision);
      if (validPlanningRecord(planning)) planningSidecar=sanitizePlanningRecord(planning);
      if (validDaysRecord(days)) daysSidecar=sanitizeDaysRecord(days);
    } catch {
      try { metadataDb?.close(); } catch { /* unavailable */ }
      metadataDb=null;
    }
    // Base and v6 revisions are separate: an old client's more recent cardio
    // save is authoritative for entries, but cannot supersede the planning key.
    const candidates=[sidecar,fallback,mirror].filter(validMetadataRecord);
    candidates.sort((a,b)=>b.revision-a.revision);
    const latest=candidates[0] || metadataRecord(data);
    metadataState=metadataRecord(latest,latest.revision);
    const planningCandidates=[planningSidecar,planningFallback,planningMirror(sidecar),planningMirror(fallback),planningMirror(mirror)].filter(validPlanningRecord);
    planningCandidates.sort((a,b)=>b.revision-a.revision);
    let planning=planningCandidates[0];
    if (!planning) {
      // Before v6 there are no links. A legacy JSON migration may nevertheless
      // already include a v6 export; preserve its explicitly supplied metadata.
      planning=planningRecord(latest,0);
    }
    const daysCandidates=[daysSidecar,daysFallback,daysMirror(sidecar),daysMirror(fallback),daysMirror(mirror),
      daysMirror(planningSidecar),daysMirror(planningFallback)].filter(validDaysRecord);
    daysCandidates.sort((a,b)=>b.revision-a.revision);
    const days=daysCandidates[0]||daysRecord(planning,0);
    if (metadataMarker()>metadataState.revision || metadataMarker(PLANNING_MARKER_KEY)>planning.revision || metadataMarker(DAYS_MARKER_KEY)>days.revision) {
      metadataUnavailable=true;
      showToast(t('Träningsfaser och kondition kunde inte läsas. Ladda om innan du sparar eller synkar.','Training phases and cardio could not be loaded. Reload before saving or syncing.'));
      return;
    }
    if (metadataState.revision===0) metadataState.revision=Math.max(1,Date.now());
    if (planning.revision===0) planning.revision=Math.max(1,Date.now());
    applyPlanning(metadataState,planning);
    if (days.revision===0) days.revision=Math.max(1,Date.now());
    applyTemplateDays(metadataState,days);
    // Prune stale links to deleted/moved entries before migrating, so a later
    // write cannot resurrect old associations from a detached record.
    const pruned=planningRecord(metadataState,planning.revision);
    const planningChanged=JSON.stringify(pruned.links)!==JSON.stringify(planning.links);
    if (planningChanged) metadataState.planningRevision=Math.max(Date.now(),planning.revision+1);
    // If v132 removed a plan/template association, retire its old rule now.
    // Re-linking later cannot resurrect a rule that was already pruned.
    const prunedDays=daysRecord(metadataState,days.revision);
    if (JSON.stringify(prunedDays.restrictions)!==JSON.stringify(days.restrictions)) metadataState.daysRevision=Math.max(Date.now(),days.revision+1);
    if (!sidecar || sidecar.revision<metadataState.revision || !planningSidecar
        || planningSidecar.revision<metadataState.planningRevision || !daysSidecar || daysSidecar.revision<metadataState.daysRevision
        || (!metadataDb&&(!fallback||!planningFallback||!daysFallback))) {
      try { await writeMetadataRecord(metadataState); }
      catch { metadataUnavailable=true; }
    }
    data.trainingPhases=sanitizeTrainingPhases(metadataState.trainingPhases);
    data.cardioEntries=sanitizeCardioEntries(metadataState.cardioEntries);
    data.cardioPlans=sanitizeCardioPlans(metadataState.cardioPlans);
  }

  async function backupMainDatabase() {
    const tx = db.transaction(['exercises','workouts','meta'],'readonly');
    return Promise.all(['exercises','workouts','meta'].map(name=>idbRequest(tx.objectStore(name).getAll())));
  }
  function restoreMainDatabase(records) {
    return new Promise((resolve,reject) => {
      const tx = db.transaction(['exercises','workouts','meta'],'readwrite');
      const meta=tx.objectStore('meta');
      const active=meta.get('activeTemplateSession'), revision=meta.get('activeSessionRevision'), guard=meta.get('executionMarkerGuard');
      let failed;
      guard.onsuccess=()=>{
        try {
          assertDurableSession(active.result?.v, revision.result?.v);
          assertMarkerGuard(guard.result?.v,true);
          ['exercises','workouts','meta'].forEach((name,index)=>{
            const store=tx.objectStore(name); store.clear(); records[index].forEach(row=>store.put(row));
          });
        } catch(error) { failed=error; try{tx.abort();}catch{} }
      };
      tx.oncomplete=()=>{rememberDurableSession(records[2].find(row=>row.k==='activeTemplateSession')?.v,records[2].find(row=>row.k==='activeSessionRevision')?.v);rememberMarkerGuard(records[2].find(row=>row.k==='executionMarkerGuard')?.v,records[0],records[1],true);resolve();};
      tx.onerror=tx.onabort=()=>reject(failed || tx.error || new Error('Local rollback failed'));
    });
  }

  async function readDatabase() {
    const tx = db.transaction(['exercises', 'workouts', 'meta'], 'readonly');
    const [exercises, workouts, selected, templates, activeTemplateSession, bodyWeights, trainingPhases, cardioEntries, metadataRevision, cardioPlans, planningRevision, daysRevision, activeSessionRevision, executionMarkerGuard] = await Promise.all([
      idbRequest(tx.objectStore('exercises').getAll()),
      idbRequest(tx.objectStore('workouts').getAll()),
      idbRequest(tx.objectStore('meta').get('selected')),
      idbRequest(tx.objectStore('meta').get('templates')),
      idbRequest(tx.objectStore('meta').get('activeTemplateSession')),
      idbRequest(tx.objectStore('meta').get('bodyWeights')),
      idbRequest(tx.objectStore('meta').get('trainingPhases')),
      idbRequest(tx.objectStore('meta').get('cardioEntries')),
      idbRequest(tx.objectStore('meta').get('metadataRevision')),
      idbRequest(tx.objectStore('meta').get('cardioPlans')),
      idbRequest(tx.objectStore('meta').get('planningRevision')),
      idbRequest(tx.objectStore('meta').get('daysRevision')),
      idbRequest(tx.objectStore('meta').get('activeSessionRevision')),
      idbRequest(tx.objectStore('meta').get('executionMarkerGuard')),
    ]);
    return {
      exercises, workouts, selectedExerciseId: selected?.v ?? null,
      executionMarkerGuard:executionMarkerGuard?.v, templates: templates?.v ?? [], activeTemplateSession: activeTemplateSession?.v ?? null, activeSessionRevision:activeSessionRevision?.v ?? 0, bodyWeights: bodyWeights?.v ?? [],
      trainingPhases: trainingPhases?.v ?? [], cardioEntries: cardioEntries?.v ?? [],
      cardioPlans:cardioPlans?.v ?? [], planningRevision:planningRevision?.v ?? 0, daysRevision:daysRevision?.v ?? 0,
      metadataPresent: Boolean(trainingPhases || cardioEntries || metadataRevision || cardioPlans || planningRevision || daysRevision), metadataRevision:metadataRevision?.v ?? 0,
    };
  }

  function writeDatabase(metadata = metadataState || metadataRecord(data), expectedDraftRaw=undefined, requireMarkerSnapshot=false,expectedMarker=null) {
    const exercisesSnapshot = data.exercises.map(compactExercise);
    const workoutsSnapshot = data.workouts.map(compactWorkout);
    const sessionSnapshot = JSON.parse(sessionFingerprint(data.activeTemplateSession));
    const intentFingerprint=workoutIntentFingerprint(workoutsSnapshot,true);
    const metaSnapshot = [
      {k:'selected',v:data.selectedExerciseId}, {k:'templates',v:(data.templates||[]).map(compactTemplate)},
      {k:'activeTemplateSession',v:sessionSnapshot}, {k:'bodyWeights',v:(data.bodyWeights||[]).map(compactBodyWeight)},
      {k:'trainingPhases',v:metadata.trainingPhases}, {k:'cardioEntries',v:metadata.cardioEntries},
      {k:'metadataRevision',v:metadata.revision}, {k:'cardioPlans',v:metadata.cardioPlans},
      {k:'planningRevision',v:metadata.planningRevision}, {k:'daysRevision',v:metadata.daysRevision}
    ];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['exercises', 'workouts', 'meta'], 'readwrite');
      const exercises = tx.objectStore('exercises'), workouts = tx.objectStore('workouts'), meta = tx.objectStore('meta');
      let failed, revision, markerGuardNext;
      const active = meta.get('activeTemplateSession'), revisionRequest = meta.get('activeSessionRevision'), guardRequest=meta.get('executionMarkerGuard');
      const priorRequest=expectedMarker?exercises.get(expectedMarker.exerciseId):null;
      (priorRequest||guardRequest).onsuccess = () => {
        try {
          assertDurableSession(active.result?.v, revisionRequest.result?.v);
          assertMarkerGuard(guardRequest.result?.v,requireMarkerSnapshot||intentFingerprint!==durableWorkoutIntentFingerprint);
          if (expectedMarker && (!priorRequest.result || executionMarkersFingerprint(priorRequest.result.em)!==expectedMarker.prior)) {
            const error=new Error('Execution marker snapshot changed');error.markerConflict=true;throw error;
          }
          markerGuardNext=nextMarkerGuard(markerModelFingerprint(exercisesSnapshot,true),intentFingerprint,guardRequest.result?.v);
          assertQuickDraftRaw(expectedDraftRaw);
          revision = durableSessionRevision + Number(sessionFingerprint(sessionSnapshot) !== durableSessionFingerprint);
          exercises.clear(); workouts.clear(); meta.clear();
          exercisesSnapshot.forEach(row=>exercises.put(row));
          workoutsSnapshot.forEach(row=>workouts.put(row));
          metaSnapshot.forEach(row=>meta.put(row));
          meta.put({k:'activeSessionRevision',v:revision});
          meta.put({k:'executionMarkerGuard',v:markerGuardNext});
        } catch (error) { failed=error; try { tx.abort(); } catch { /* already aborted */ } }
      };
      tx.oncomplete = () => { rememberDurableSession(sessionSnapshot, revision); rememberMarkerGuard(markerGuardNext,exercisesSnapshot,workoutsSnapshot,true); resolve(true); };
      tx.onerror = () => reject(failed || tx.error || new Error(t('IndexedDB-fel', 'IndexedDB error')));
      tx.onabort = () => reject(failed || tx.error || new Error(t('IndexedDB avbruten', 'IndexedDB aborted')));
    });
  }

  async function updateStorageInfo() {
    if (!els.storageInfo) return;
    const compact = {
      e: data.exercises.map(compactExercise),
      w: data.workouts.map(compactWorkout),
      t: (data.templates || []).map(compactTemplate),
      a: data.activeTemplateSession || null,
      s: data.selectedExerciseId,
      b: (data.bodyWeights || []).map(compactBodyWeight),
      p: data.trainingPhases || [], c: data.cardioEntries || [], cp:data.cardioPlans || [],
    };
    const bytes = new Blob([JSON.stringify(compact)]).size;
    const kb = bytes / 1024;
    let text = t(`Data: ca ${numberFormat.format(kb)} KB lokalt i ${usingIndexedDb ? 'databasen' : 'webbläsaren'}`, `Data: approx. ${numberFormat.format(kb)} KB locally in the ${usingIndexedDb ? 'database' : 'browser'}`);
    try {
      const estimate = await navigator.storage?.estimate?.();
      if (estimate?.usage) {
        text += t(` · totalt ca ${numberFormat.format(estimate.usage / 1024)} KB använt av appen`, ` · approx. ${numberFormat.format(estimate.usage / 1024)} KB used by the app in total`);
      }
    } catch { /* estimate is optional */ }
    els.storageInfo.textContent = text;
  }

  let localWriteEpoch = 0, pendingLocalWrites = 0;
  async function saveData({ sync = true, expectedDraftRaw = undefined, requireMarkerSnapshot = false, expectedMarker = null } = {}) {
    localWriteEpoch++; pendingLocalWrites++;
    try {
      if (metadataUnavailable) throw new Error('Metadata unavailable');
      const current = metadataState || metadataRecord(data);
      const next = metadataRecord(data,current.revision,current.planningRevision,current.daysRevision);
      const changed = JSON.stringify(next.trainingPhases) !== JSON.stringify(current.trainingPhases)
        || JSON.stringify(next.cardioEntries) !== JSON.stringify(current.cardioEntries)
        || JSON.stringify(next.cardioPlans) !== JSON.stringify(current.cardioPlans);
      if (changed) {
        next.revision=Math.max(Date.now(),current.revision+1);
        next.planningRevision=Math.max(next.revision,current.planningRevision+1);
        next.daysRevision=Math.max(next.revision,current.daysRevision+1);
      }
      // The main DB and sidecar cannot share an IndexedDB transaction. Keep
      // the previous raw local stores only for metadata-changing operations;
      // commit the main mirror, then the authoritative record. On failure
      // restore the previous main transaction and do not schedule sync.
      let backup = null;
      if (changed) backup = usingIndexedDb && db ? await backupMainDatabase() : localStorage.getItem(STORAGE_KEY);
      if (usingIndexedDb && db) await writeDatabase(next,expectedDraftRaw,requireMarkerSnapshot,expectedMarker);
      else {
        const previous = JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
        assertDurableSession(previous?.activeTemplateSession,previous?.activeSessionRevision);
        const normalized = sanitizeData(data);
        const intentFingerprint=workoutIntentFingerprint(normalized.workouts);
        assertMarkerGuard(previous?.executionMarkerGuard,requireMarkerSnapshot||intentFingerprint!==durableWorkoutIntentFingerprint);
        if(expectedMarker) {
          const prior=previous?.exercises?.find(exercise=>exercise.id===expectedMarker.exerciseId);
          if(!prior||executionMarkersFingerprint(prior.executionMarkers)!==expectedMarker.prior){
            const error=new Error('Execution marker snapshot changed');error.markerConflict=true;throw error;
          }
        }
        assertQuickDraftRaw(expectedDraftRaw);
        const revision = durableSessionRevision + Number(sessionFingerprint(normalized.activeTemplateSession)!==durableSessionFingerprint);
        const guard=nextMarkerGuard(markerModelFingerprint(normalized.exercises),intentFingerprint,previous?.executionMarkerGuard);
        localStorage.setItem(STORAGE_KEY,JSON.stringify({...normalized,executionMarkerGuard:guard,activeSessionRevision:revision,metadataRevision:next.revision,planningRevision:next.planningRevision,daysRevision:next.daysRevision}));
        rememberDurableSession(normalized.activeTemplateSession,revision);
        rememberMarkerGuard(guard,normalized.exercises,normalized.workouts);
      }
      if (changed) {
        try { await writeMetadataRecord(next); }
        catch (error) {
          if (usingIndexedDb && db) await restoreMainDatabase(backup);
          else {
            const previous=JSON.parse(backup||'null');
            if (backup===null) localStorage.removeItem(STORAGE_KEY); else localStorage.setItem(STORAGE_KEY,backup);
            rememberDurableSession(previous?.activeTemplateSession,previous?.activeSessionRevision);
            rememberMarkerGuard(previous?.executionMarkerGuard,previous?.exercises,previous?.workouts);
          }
          throw error;
        }
      }
      metadataState = metadataRecord(next,next.revision);
      analysisDataRevision++;
      analysisQuickCache=null;
      updateStorageInfo();
      try { if (sync) scheduleAccountSync(); } catch { /* synk får aldrig blockera lokal sparning */ }
      return true;
    } catch(error) {
      if (error?.markerConflict) showToast(t('Data har ändrats i en annan flik. Ladda om innan du sparar.', 'Data changed in another tab. Reload before saving.'));
      else if (error?.sessionConflict) showToast(t('Passet har ändrats i en annan flik. Ladda om innan du sparar.', 'The workout changed in another tab. Reload before saving.'));
      else showLocalSaveError();
      return false;
    } finally { pendingLocalWrites--; }
  }

  async function initData() {
    try { await navigator.storage?.persist?.(); } catch { /* best effort */ }
    let mirror = null, migrateLegacy = false;
    try {
      db = await openDatabase();
      usingIndexedDb = true;
      const stored = await readDatabase();
      rememberDurableSession(stored.activeTemplateSession, stored.activeSessionRevision);
      rememberMarkerGuard(stored.executionMarkerGuard,stored.exercises,stored.workouts,true);
      if (stored.exercises.length || stored.workouts.length || stored.selectedExerciseId
          || stored.templates?.length || stored.activeTemplateSession || stored.bodyWeights?.length || stored.metadataPresent) {
        data = expandData(stored.exercises,stored.workouts,stored.selectedExerciseId,
          stored.templates,stored.activeTemplateSession,stored.bodyWeights,stored.trainingPhases,stored.cardioEntries,stored.cardioPlans);
        if (stored.metadataPresent) mirror = metadataRecord(data,stored.metadataRevision,stored.planningRevision,stored.daysRevision);
      } else {
        const legacy = parseLegacyData();
        if (legacy) { data=legacy; migrateLegacy=true; }
      }
    } catch {
      usingIndexedDb=false; db=null;
      data=parseLegacyData() || {exercises:[],workouts:[],templates:[],activeTemplateSession:null,selectedExerciseId:null,bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
    }
    if (!mirror) {
      let revision=0, planningRevision=0, daysRevision=0;
      try {
        const raw=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');
        revision=raw?.metadataRevision??0; planningRevision=raw?.planningRevision??0; daysRevision=raw?.daysRevision??0;
      } catch { /* legacy */ }
      mirror=metadataRecord(data,revision,planningRevision,daysRevision);
    }
    await initMetadata(mirror);
    if (migrateLegacy && !metadataUnavailable) {
      try {
        await writeDatabase(metadataState);
        const verified=await readDatabase();
        if (verified.exercises.length !== data.exercises.length || verified.workouts.length !== data.workouts.length
            || workoutIntentFingerprint(verified.workouts,true)!==workoutIntentFingerprint(data.workouts)
            || verified.trainingPhases.length !== data.trainingPhases.length || verified.cardioEntries.length !== data.cardioEntries.length || verified.cardioPlans.length!==data.cardioPlans.length) {
          throw new Error(t('Migreringen kunde inte verifieras','Could not verify migration'));
        }
        try { localStorage.removeItem(STORAGE_KEY); } catch { /* migrated */ }
      } catch {
        // Original localStorage copy remains available if migration fails.
        usingIndexedDb=false; db=null;
      }
    }
    if (!usingIndexedDb) {
      try { const raw=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null'); rememberDurableSession(raw?.activeTemplateSession,raw?.activeSessionRevision); rememberMarkerGuard(raw?.executionMarkerGuard,raw?.exercises,raw?.workouts); }
      catch { rememberDurableSession(null,0); rememberMarkerGuard(null,[],[]); }
    }
    updateStorageInfo();
  }

  function releaseSetFormToast() {
    setToastContainer = null;
    if (els.toast?.dataset.setUndoModal === 'true') {
      delete els.toast.dataset.setUndoModal;
      document.body.appendChild(els.toast);
    }
  }

  function hideToast() {
    releaseSetFormToast();
    window.clearTimeout(toastTimer);
    toastTimer = null;
    if (!els.toast) return;
    els.toast.classList.remove('show');
    els.toast.hidden = true;
    els.toast.style.display = 'none';
    els.toast.setAttribute('aria-hidden', 'true');
    if (els.toastMessage) els.toastMessage.textContent = '';
    toastAction = null;
    if (els.toastActionBtn) els.toastActionBtn.hidden = true;
  }

  function showToast(message, action = null) {
    if (!els.toast) return;
    releaseSetFormToast();
    const text = String(message ?? '').trim();
    if (!text) { hideToast(); return; }
    toastAction = action?.onClick || null;
    if (els.toastMessage) els.toastMessage.textContent = text;
    else els.toast.textContent = text;
    if (els.toastActionBtn) {
      els.toastActionBtn.textContent = action?.label || t('Ångra', 'Undo');
      els.toastActionBtn.hidden = !toastAction;
    }
    els.toast.hidden = false;
    els.toast.style.display = '';
    els.toast.removeAttribute('aria-hidden');
    els.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(hideToast, action ? 8000 : 3200);
  }

  hideToast();

  els.toastActionBtn?.addEventListener('click', async () => {
    const action = toastAction;
    hideToast();
    if (action) await action();
  });

  function snapshotData() {
    return JSON.parse(JSON.stringify(data));
  }

  // Multi-record deletions may affect workout history, templates and active
  // drafts together. Only restore their changed fields, and only if no newer
  // write attempt or profile/model replacement occurred since the deletion.
  // Never apply an old whole-data snapshot over subsequent changes.
  function deletionUndo(snapshot, message) {
    const model = data;
    const epoch = localWriteEpoch + 1;
    const keys = ['exercises','workouts','templates','activeTemplateSession','selectedExerciseId']
      .filter(key => JSON.stringify(snapshot[key]) !== JSON.stringify(model[key]));
    const after = keys.map(key => JSON.stringify(model[key]));
    const hadPendingWrite = pendingLocalWrites !== 0;
    return async () => {
      if (hadPendingWrite || pendingLocalWrites || data !== model || localWriteEpoch !== epoch
          || document.body.classList.contains('account-required')
          || keys.some((key,i) => JSON.stringify(model[key]) !== after[i])) {
        showToast(t('Kan inte ångra: data har ändrats.', 'Cannot undo: data has changed.'));
        return;
      }
      const before = keys.map(key => model[key]);
      const restored = keys.map(key => snapshot[key]);
      keys.forEach((key,i) => { model[key] = restored[i]; });
      if (!await saveData()) {
        // A failed undo must leave the deleted state intact in memory too.
        if (data === model) keys.forEach((key,i) => {
          if (model[key] === restored[i]) model[key] = before[i];
        });
        render(); prefillSetsForSelected(); return;
      }
      historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
      render(); prefillSetsForSelected(); showToast(message);
    };
  }

  function feedbackHaptic(duration = 12) {
    // Best effort, never imply that saving occurred merely from a tap.
    if (document.visibilityState !== 'visible' ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    try { navigator.vibrate?.(duration); } catch { /* not supported */ }
  }

  function showLocalSaveError() {
    const message = t('Kunde inte spara lokalt. Kontrollera lagringsutrymmet.', 'Could not save locally. Check available storage.');
    const actions = document.querySelector('.modal-backdrop:not([hidden]) .modal-dialog:not([hidden]) form .modal-actions');
    const form = actions?.closest('form');
    if (form) showSetFormToast(form.querySelector('.sets-container') || form, message);
    else showToast(message);
  }

  function localDateString(date = new Date()) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function formatDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })
      .format(new Date(year, month - 1, day));
  }

  function formatShortDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);
    return new Intl.DateTimeFormat(UI_LOCALE, { day: 'numeric', month: 'short' })
      .format(new Date(year, month - 1, day));
  }

  function formatKg(value, exact = true) {
    return `${(exact?weightFormat:numberFormat).format(value)} kg`;
  }

  function formatWeightInput(value) {
    if (value === '' || value === null || value === undefined) return '';
    return t(String(value).replace('.', ','), String(value).replace(',', '.'));
  }

  function parseDecimal(value) {
    const normalized = String(value ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(normalized)) return NaN;
    return Number(normalized);
  }

  document.addEventListener('gymlogg:before-language-change', (event) => {
    if (data.activeTemplateSession || document.querySelector('dialog[open]')) {
      event.preventDefault();
      alert(t('Avsluta pågående pass eller dialog innan du byter språk.', 'Finish the active workout or close the dialog before changing language.'));
    }
  });

  function selectedExercise() {
    return data.exercises.find((exercise) => exercise.id === data.selectedExerciseId) || null;
  }

  // Dela ett sorterat träningsindex i en renderpassage i stället för att
  // filtrera/sortera hela historiken på nytt för varje övning och vy.
  let renderWorkoutIndex = null;
  let renderDateIndex = null;
  let renderExerciseIndex = null;
  let renderRecordEventCache = null;
  function makeRenderIndexes() {
    renderWorkoutIndex = new Map(); renderDateIndex = new Map();
    renderExerciseIndex = new Map(data.exercises.map(exercise=>[exercise.id,exercise]));
    renderRecordEventCache = new Map();
    for (let i=0;i<data.workouts.length;i++) {
      const workout=data.workouts[i];
      if (!renderWorkoutIndex.has(workout.exerciseId)) renderWorkoutIndex.set(workout.exerciseId, []);
      renderWorkoutIndex.get(workout.exerciseId).push({workout,index:i});
      if (!renderDateIndex.has(workout.exerciseId)) renderDateIndex.set(workout.exerciseId,new Map());
      const dates=renderDateIndex.get(workout.exerciseId);
      if (!dates.has(workout.date)) dates.set(workout.date,workout);
    }
    for (const [id,rows] of renderWorkoutIndex) renderWorkoutIndex.set(id,rows.sort((a,b)=>b.workout.date.localeCompare(a.workout.date)||b.index-a.index).map(row=>row.workout));
  }
  function exerciseWorkouts(exerciseId) {
    if (renderWorkoutIndex) return renderWorkoutIndex.get(exerciseId) || [];
    return data.workouts.map((workout, index) => ({ workout, index }))
      .filter(({ workout }) => workout.exerciseId === exerciseId)
      .sort((a, b) => b.workout.date.localeCompare(a.workout.date) || b.index - a.index)
      .map(({ workout }) => workout);
  }
  function latestWorkout(exerciseId) {
    return exerciseWorkouts(exerciseId)[0] || null;
  }
  // The user's last saved exercise, not the last flagged exercise or a
  // template-specific performance reference, controls this manual reminder.
  function renderWeightNextReminder(element, exerciseId, date) {
    if (!element) return;
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date || '');
    const previous = exerciseId && validDate
      ? exerciseWorkouts(exerciseId).find(workout => workout.date < date)
      : null;
    const marked = previous?.increaseWeightNext === true;
    element.hidden = !marked;
    element.textContent = marked
      ? t("Du markerade förra passet: Öka vikten", "You marked last workout: Increase weight")
      : '';
  }
  function resetWeightNextInput(checkbox, reminder, exerciseId, date, currentWorkout = null) {
    // A previous mark never pre-checks the next session. Reopening the exact
    // saved record (or an existing session draft) retains its own selection.
    if (checkbox) checkbox.checked = currentWorkout?.increaseWeightNext === true;
    renderWeightNextReminder(reminder, exerciseId, date);
  }

  function analysisLoadType(workout) {
    // Historical records require their own recorded snapshot; the current
    // exercise setting is only a default for a future workout.
    return knownLoadType(workout?.loadType) || 'unknown';
  }
  function comparisonReasonText(reason) {
    return ({
      'unknown-load-type':t('Belastningstyp saknas','Load type missing'),
      'different-exercise':t('Annan övning','Different exercise'),
      'different-load-type':t('Annan belastningstyp','Different load type'),
      'different-template':t('Annan passmall','Different template'),
      'different-execution':t('Ändrat utförande','Changed execution'),
      'different-set':t('Setnumret saknas','Set number missing'),
      'different-load':t('Annan belastning','Different load'),
      'missing':t('Ingen tidigare loggning','No earlier log'),
      'missing-rir':t('Individuell RIR saknas','Individual RIR missing'),
      'missing-metric':t('Mätvärde saknas','Metric unavailable'),
      'incompatible-metric':t('Mätvärdet kräver annan belastningstyp','Metric requires a different load type'),
      'no-matching-set':t('Inget set matchar filtret','No set matches filter')
    })[reason] || t('Matchar inte valt urval','Does not match selection');
  }
  function comparableWorkout(exerciseId, beforeDate, templateId=null, currentType=null) {
    const candidates=exerciseWorkouts(exerciseId).filter(w=>!beforeDate||w.date<beforeDate);
    const exercise=renderExerciseIndex?.get(exerciseId)||data.exercises.find(item=>item.id===exerciseId);
    const type=knownLoadType(currentType===null?exercise?.loadType:currentType)||'unknown';
    const target={exerciseId,templateId:templateId||null,loadType:type,date:beforeDate||localDateString()};
    // A prefill has no confirmed new set load yet; compare only the saved context.
    const reason=w=>globalThis.GymloggAnalysis.comparisonReason({...target,weight:w.sets?.[0]?.weight},{exerciseId:w.exerciseId,templateId:w.templateId||null,loadType:analysisLoadType(w),weight:w.sets?.[0]?.weight,date:w.date},{sameTemplate:true,exercise});
    const match=candidates.find(w=>!reason(w));
    // Keep useful numeric prefill even if no safe match. Mark the raw
    // fallback explicitly and never attach comparative semantics to it.
    const raw=match||candidates[0]||null;
    const why=raw?reason(raw):'missing';
    return {workout:raw?{...raw,referenceReason:why}:null,sameTemplate:!!raw&&!why&&!!templateId,reason:why};
  }
  function setRir(set,workout) {
    return normalizeRir(set?.rir) ?? normalizeRir(workout?.rir);
  }
  function setResultText(set,workout) {
    if (!set) return '–';
    const rir=normalizeRir(set.rir), legacy=normalizeRir(workout?.rir);
    const label=analysisLoadType(workout)==='assisted'?t(" assistans"," assistance"):analysisLoadType(workout)==='bodyweight'?t(" extra"," added"):'';
    return `${formatKg(set.weight)}${label} × ${set.reps}${rir!==null?' · '+formatRir(rir):legacy!==null?' · '+formatRir(legacy)+t(" (pass)"," (workout)"):''}`;
  }
  function workoutForDate(exerciseId, date) {
    if (renderDateIndex) return renderDateIndex.get(exerciseId)?.get(date)||null;
    return data.workouts.find((workout) => workout.exerciseId === exerciseId && workout.date === date) || null;
  }
  function workoutVolume(workout) {
    return workout.sets.reduce((sum, set) => sum + set.reps * set.weight, 0);
  }
  // Enhetlöst prestationsindex för faktiskt utförd vikt + reps. Ingen
  // uppskattad 1RM och ingen automatisk RIR-justering i standardvyerna.
  function progressionScore(weight, reps) {
    if (!(reps > 0) || !(weight >= 0)) return 0;
    return globalThis.GymloggAnalysis?.rawPerformance({weight,reps},'external') ?? (weight + 1) * (1 + reps / 30) - 1;
  }
  function bestSetByOneRm(workout, weight = null) {
    if (!workout) return null;
    const exercise=renderExerciseIndex?.get(workout.exerciseId)||data.exercises.find(item=>item.id===workout.exerciseId);
    const best=globalThis.GymloggAnalysis?.bestSetForWorkout(workout,exercise,{weight});
    if(best) return {...best,estimate:best.value,effectiveRir:best.rir};
    const raw=workout.sets?.[0];
    return raw?{...raw,date:workout.date,setIndex:1,loadType:analysisLoadType(workout),estimate:null,effectiveRir:normalizeRir(raw.rir)}:null;
  }

  // "60 kg × 8 reps" — the indication always shows weight and reps together.
  function formatWeightReps(point) {
    if (!point || !Number.isFinite(point.weight) || !Number.isFinite(point.reps)) return '–';
    return `${formatKg(point.weight)}${point.loadType==='assisted'?t(" assistans"," assistance"):point.loadType==='bodyweight'?t(" extra"," added"):''} × ${point.reps} reps`;
  }

  function formatSigned(value, unit) {
    return `${value > 0 ? '+' : ''}${(unit==='kg'?weightFormat:numberFormat).format(value)} ${unit}`;
  }

  // Change in both dimensions, e.g. "+2,5 kg · +1 rep".
  function formatWeightRepsChange(from, to) {
    if (!from || !to) return '–';
    const repsChange = to.reps - from.reps;
    return `${formatSigned(to.weight - from.weight, 'kg')} · `
      + `${repsChange > 0 ? '+' : ''}${repsChange} ${Math.abs(repsChange) === 1 ? 'rep' : 'reps'}`;
  }

  function formatSets(workout) {
    return workout.sets
      .map((set) => `${set.reps}×${weightFormat.format(set.weight)} kg${normalizeRir(set.rir)!==null?' ('+formatRir(set.rir)+')':''}`)
      .join(' · ');
  }

  function exercisesInGroup(group) {
    return data.exercises
      .filter((exercise) => normalizeMuscle(exercise.muscle, exercise.name) === group)
      .sort((a, b) => (Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER)
        - (Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER)
        || a.name.localeCompare(b.name, UI_LOCALE));
  }

  function nextExerciseOrder(group) {
    const orders = exercisesInGroup(group).map((exercise) => exercise.order).filter(Number.isFinite);
    return orders.length ? Math.max(...orders) + 1 : 0;
  }

  function sortedExercises() {
    // Manual order within each muscle group; favorites never reorder exercises.
    return [...data.exercises].sort((a, b) => {
      const groupOrder = MUSCLE_GROUPS.indexOf(normalizeMuscle(a.muscle, a.name))
        - MUSCLE_GROUPS.indexOf(normalizeMuscle(b.muscle, b.name));
      if (groupOrder) return groupOrder;
      return (Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER)
        - (Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER)
        || a.name.localeCompare(b.name, UI_LOCALE);
    });
  }


  function chronologicalWorkouts(exerciseId) {
    return [...exerciseWorkouts(exerciseId)].reverse();
  }

  // All record badges, even the older compact category rows, use the
  // same chronological record engine as the new PR panel.
  function prEventsByWorkout(exerciseId) {
    if (renderRecordEventCache?.has(exerciseId)) return renderRecordEventCache.get(exerciseId);
    const exercise=renderExerciseIndex?.get(exerciseId)||data.exercises.find(item=>item.id===exerciseId);
    const records=globalThis.GymloggAnalysis?.recordEventsByWorkout({exercise,workouts:exerciseWorkouts(exerciseId)}) || new Map();
    const events=new Map();
    for (const [id,items] of records) {
      const labels=new Set();
      for (const item of items) {
        const key=item.category||item.key||'';
        if (key==='weight') labels.add(item.loadType==='assisted'?t("PR mindre assistans","Less assistance PR"):item.loadType==='bodyweight'?t("PR extra vikt","Additional weight PR"):t("PR vikt","Weight PR"));
        else if (key==='repsAtWeight'||key.startsWith('repsWeight:')) labels.add(t("PR reps vid samma vikt","Reps PR at same weight"));
        else if (key==='volume') labels.add(t("PR volym","Volume PR"));
        else if (key==='e1rm') labels.add(t("PR uppskattat 1RM","Estimated 1RM PR"));
        else if (key.startsWith('rep:')) labels.add('PR '+key.slice(4)+' reps');
      }
      if (labels.size) events.set(id,[...labels]);
    }
    if (renderRecordEventCache) renderRecordEventCache.set(exerciseId,events);
    return events;
  }

  function latestHoldsPr(exerciseId) {
    const latest=latestWorkout(exerciseId);
    return Boolean(latest && prEventsByWorkout(exerciseId).get(latest.id)?.length);
  }

  function searchKey(value) {
    return String(value ?? '').toLocaleLowerCase('sv-SE').normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/æ/g, 'ae').trim();
  }

  const GROUP_SEARCH_ALIASES = {
    'Bröst': 'chest pecs', 'Rygg': 'back lats', 'Ben': 'legs quads hamstrings vader',
    'Axlar': 'shoulders delts', 'Biceps': 'arms armar', 'Triceps': 'arms armar',
    'Mage': 'core abs bal buk', 'Övrigt': 'other'
  };

  function groupMatchesSearch(group) {
    const query = searchKey(categorySearchQuery);
    if (!query) return false;
    const haystack = searchKey(`${group} ${uiMuscle(group)} ${GROUP_SEARCH_ALIASES[group] || ''}`);
    return query.split(/\s+/).every((word) => haystack.includes(word));
  }

  function exerciseMatchesSearch(exercise, group) {
    const query = searchKey(categorySearchQuery);
    if (!query) return true;
    if (groupMatchesSearch(group)) return true;
    const haystack = searchKey(`${exercise.name} ${group} ${uiMuscle(group)}`);
    return query.split(/\s+/).every((word) => haystack.includes(word));
  }

  function weeklyGroupTotals() {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const sunday = new Date(monday); sunday.setDate(sunday.getDate() + 6);
    const start = localDateString(monday); const end = localDateString(sunday);
    const totals = new Map(MUSCLE_GROUPS.map((group) => [group, { sets: 0, volume: 0, regions: new Map() }]));
    const byId = new Map(data.exercises.map((exercise) => [exercise.id, exercise]));
    for (const workout of data.workouts) {
      if (workout.date < start || workout.date > end) continue;
      const exercise = byId.get(workout.exerciseId);
      if (!exercise) continue;
      const hasSnapshot = MUSCLE_GROUPS.includes(workout.primaryMuscle);
      const group = hasSnapshot ? workout.primaryMuscle : normalizeMuscle(exercise.muscle, exercise.name);
      const total = totals.get(group);
      const volume = workoutVolume(workout);
      total.sets += workout.sets.length;
      total.volume += volume;
      const region = normalizeMuscleRegion(hasSnapshot ? workout.primaryMuscleRegion : exercise.muscleRegion, group);
      const detail = total.regions.get(region) || { sets: 0, volume: 0 };
      detail.sets += workout.sets.length;
      detail.volume += volume;
      total.regions.set(region, detail);
    }
    return totals;
  }

  function mondayOf(date) {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    return monday;
  }

  function templateById(id) { return (data.templates || []).find((item) => item.id === id) || null; }

  // Övningarna i det pågående passet. Faller tillbaka på mallens lista för
  // pass som startades innan sessionen fick en egen lista.
  function newTemplateSession(template) {
    return { templateId: template.id, templateName: template.name, exerciseIds: [...template.exerciseIds],
      setCounts: templateSetCounts(template.setCounts, template.exerciseIds), date: localDateString(),
      completedExerciseIds: [], startedAt: new Date().toISOString(), editorSessionId:uid(), editorRevisions:{}, draftWorkouts: [], draftExercises: [] };
  }

  function sessionExercises(session = data.activeTemplateSession) {
    return [...data.exercises, ...(session?.draftExercises || [])];
  }

  function draftWorkout(exerciseId, session = data.activeTemplateSession) {
    return session?.draftWorkouts?.find(item => item.exerciseId === exerciseId) || null;
  }

  function sessionExerciseIds(session = data.activeTemplateSession,
    template = session ? templateById(session.templateId) : null) {
    const known = new Set(sessionExercises(session).map((exercise) => exercise.id));
    const seen = new Set();
    const ids = (Array.isArray(session?.exerciseIds) ? session.exerciseIds : [])
      .map(String).filter((id) => known.has(id) && !seen.has(id) && seen.add(id));
    return Array.isArray(session?.exerciseIds) ? ids : [...(template?.exerciseIds || [])];
  }

  function renderTemplates() {
    const list = els.templateList || $('templateList');
    if (!list) return;
    const templates = data.templates || [];
    const empty = els.templatesEmpty || $('templatesEmpty');
    if (empty) empty.hidden = templates.length > 0;
    const byId = new Map(data.exercises.map((exercise) => [exercise.id, exercise]));
    list.innerHTML = templates.map((template) => {
      const days = trainingDays(template.id);
      const names = template.exerciseIds.map((id) => byId.get(id)?.name).filter(Boolean);
      const isActive = data.activeTemplateSession?.templateId === template.id;
      return `<article class="template-card">
        <span class="plan-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g transform="rotate(-45 12 12)"><path d="M7 12h10M2 12h2m16 0h2"/><rect x="4" y="6" width="3" height="12" rx="1"/><rect x="17" y="6" width="3" height="12" rx="1"/></g></svg></span><div class="template-card-main">
          <strong class="template-name truncate" title="${escapeHtml(template.name)}">${escapeHtml(template.name)}</strong>
          <span class="template-meta">${names.length} ${names.length === 1 ? t("övning","exercise") : t("övningar","exercises")}${isActive ? t(" · pågående pass"," · workout in progress") : ''}</span>
          ${days.length ? `<span class="scheduled-days">${days.length === 7 ? t("Varje dag","Every day") : days.map(i => uiWeekday(weekdays[i]).slice(0,3)).join(' · ')}</span>` : ''}
        </div>
        <div class="template-actions">
          <button type="button" class="ghost" data-edit-template-id="${escapeHtml(template.id)}" aria-label="${t("Redigera","Edit")} ${escapeHtml(template.name)}" title="${t("Redigera","Edit")}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg>
          </button>
          <button type="button" class="primary" data-start-template-id="${escapeHtml(template.id)}" aria-label="${isActive ? t("Fortsätt pass","Resume workout") : t("Starta pass","Start workout")} – ${escapeHtml(template.name)}" title="${isActive ? t("Fortsätt pass","Resume workout") : t("Starta pass","Start workout")}">
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.8a1 1 0 0 1 1.53-.85l11.3 7.2a1 1 0 0 1 0 1.7l-11.3 7.2A1 1 0 0 1 7 19.2Z"/></svg>
          </button>
        </div>
      </article>`;
    }).join('');
  }

  function renderTemplateRun() {
    const list = els.templateRunList || $('templateRunList');
    if (!list) return;
    const session = data.activeTemplateSession;
    const template = session ? templateById(session.templateId) : null;
    const addSwapBtn = ensureTemplateAddSwapButton();
    if (addSwapBtn) addSwapBtn.hidden = !template;
    if (els.templateFinishBtn) els.templateFinishBtn.disabled = !template;
    if (!template) {
      if (els.templateRunHeading) els.templateRunHeading.textContent = t("Mallar","Templates");
      if (els.templateRunMeta) els.templateRunMeta.textContent = t("Inget pågående pass.","No workout in progress.");
      if (els.templateProgressFill) els.templateProgressFill.style.width = '0%';
      list.innerHTML = t("<p class=\"empty\">Starta en mall för att börja passet.</p>","<p class=\"empty\">Start a template to begin the workout.</p>");
      return;
    }
    const exerciseIds = sessionExerciseIds(session, template);
    const completed = new Set(session.completedExerciseIds || []);
    const doneCount = exerciseIds.filter((id) => completed.has(id)).length;
    const nextId = exerciseIds.find((id) => !completed.has(id));
    if (els.templateRunHeading) { els.templateRunHeading.textContent = template.name; els.templateRunHeading.classList.remove('truncate'); }
    if (els.templateRunMeta) {
      els.templateRunMeta.textContent = t(`${formatDate(session.date)} · ${doneCount} av ${exerciseIds.length} klara`,`${formatDate(session.date)} · ${doneCount} of ${exerciseIds.length} done`)
        + (exerciseIds.length && doneCount === exerciseIds.length ? t(" · Redo att spara"," · Ready to save") : '') + t(" · Utkast"," · Draft");
    }
    if (els.templateProgressFill) {
      els.templateProgressFill.style.width = `${exerciseIds.length ? (doneCount / exerciseIds.length) * 100 : 0}%`;
    }
    const pending = new Set(pendingQuickDrafts(session).map(item=>item.exerciseId));
    const byId = new Map(sessionExercises(session).map((exercise) => [exercise.id, exercise]));
    list.innerHTML = exerciseIds.length ? exerciseIds.map((id) => {
      const exercise = byId.get(id);
      if (!exercise) return '';
      const done = completed.has(id);
      const draft = draftWorkout(id, session);
      const targetSets = plannedSets(session, id);
      return `<article class="template-run-item${done ? ' done' : ''}${id === nextId ? ' next' : ''}">
        <label class="template-done-label">
          <input type="checkbox" data-template-done-id="${escapeHtml(id)}" ${done ? 'checked' : ''} aria-label="${t(`Markera ${escapeHtml(exercise.name)} som klar`,`Mark ${escapeHtml(exercise.name)} as done`)}">
        </label>
        <span class="template-run-main">
          <strong>${escapeHtml(exercise.name)}</strong>
          <span>${escapeHtml(uiMuscle(normalizeMuscle(exercise.muscle, exercise.name)))}${pending.has(id) ? t(' · Osparade ändringar',' · Unsaved edits') : draft ? ' · ' + draft.sets.length + t(" set i utkast"," sets in draft") : targetSets ? ' · ' + targetSets + t(' set',targetSets===1?' set':' sets') : ''}${done ? t(" · Klar"," · Done") : id === nextId ? t(" · Nästa"," · Next") : ''}</span>
        </span>
        <button type="button" class="primary ${draft ? 'btn-edit' : 'btn-primary'}" data-template-log-id="${escapeHtml(id)}">${pending.has(id) ? t('Fortsätt','Resume') : draft ? t("Redigera","Edit") : t("Logga","Log")}</button>
      </article>`;
    }).join('') : t('<p class="empty">Inga övningar kvar. Lägg till en övning eller avsluta passet.</p>','<p class="empty">No exercises left. Add an exercise or finish the workout.</p>');
  }

  function renderTemplateSelected() {
    const target = els.templateSelectedList || $('templateSelectedList');
    if (!target) return;
    const byId = new Map([...data.exercises, ...templateDraftExercises].map((exercise) => [exercise.id, exercise]));
    target.innerHTML = templateDraftExerciseIds.length ? templateDraftExerciseIds.map((id, index) => {
      const exercise = byId.get(id);
      if (!exercise) return '';
      const count = plannedSets({setCounts: templateDraftSetCounts}, id);
      return `<div class="template-selected-item">
        <button type="button" class="ghost small-btn" data-template-remove-id="${escapeHtml(id)}" aria-label="${t("Ta bort","Remove")} ${escapeHtml(exercise.name)}">×</button>
        <span>${index + 1}. ${escapeHtml(exercise.name)}</span>
        <button type="button" class="ghost small-btn" data-template-move-id="${escapeHtml(id)}" data-direction="-1" ${index === 0 ? 'disabled' : ''} aria-label="${t("Flytta upp","Move up")} ${escapeHtml(exercise.name)}">↑</button>
        <button type="button" class="ghost small-btn" data-template-move-id="${escapeHtml(id)}" data-direction="1" ${index === templateDraftExerciseIds.length - 1 ? 'disabled' : ''} aria-label="${t("Flytta ned","Move down")} ${escapeHtml(exercise.name)}">↓</button>
        <div class="template-set-target" role="group" aria-label="${t("Antal set för","Number of sets for")} ${escapeHtml(exercise.name)}">
          <span>Set</span>
          <div class="template-set-stepper">
            <button type="button" class="ghost" data-template-set-id="${escapeHtml(id)}" data-set-step="-1" ${count === null ? 'disabled' : ''} aria-label="${t("Minska antal set för","Decrease sets for")} ${escapeHtml(exercise.name)}">−</button>
            <output aria-live="polite">${count ?? 'Auto'}</output>
            <button type="button" class="ghost" data-template-set-id="${escapeHtml(id)}" data-set-step="1" ${count === MAX_TEMPLATE_SETS ? 'disabled' : ''} aria-label="${t("Öka antal set för","Increase sets for")} ${escapeHtml(exercise.name)}">+</button>
          </div>
        </div>
      </div>`;
    }).join('') : t("<p class=\"empty\">Inga övningar valda ännu.</p>","<p class=\"empty\">No exercises selected yet.</p>");
  }

  function renderTemplatePicker() {
    const target = els.templateExercisePicker || $('templateExercisePicker');
    if (!target) return;
    if (!data.exercises.length && !templateDraftExercises.length) {
      target.innerHTML = t("<p class=\"empty\">Lägg till övningar under Ny övning först.</p>","<p class=\"empty\">Add exercises under New exercise first.</p>");
      renderTemplateSelected();
      return;
    }
    const sorted = [...sortedExercises(), ...templateDraftExercises];
    target.innerHTML = MUSCLE_GROUPS.map((group) => {
      const exercises = sorted.filter((exercise) => normalizeMuscle(exercise.muscle, exercise.name) === group);
      if (!exercises.length) return '';
      return `<section class="template-picker-group" aria-label="${escapeHtml(uiMuscle(group))}">
        <h3>${escapeHtml(uiMuscle(group))}</h3>
        ${exercises.map((exercise) => `<label class="template-picker-item">
          <input type="checkbox" data-template-pick-id="${escapeHtml(exercise.id)}" ${templateDraftExerciseIds.includes(exercise.id) ? 'checked' : ''}>
          <span>${escapeHtml(exercise.name)}</span>
        </label>`).join('')}
      </section>`;
    }).join('');
    renderTemplateSelected();
  }


  function sparklineSvg(exerciseId) {
    const points = progressionPoints(exerciseId, 'strength');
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
    const sparkGradientId = `sparklineGradient-${String(exerciseId).replace(/[^A-Za-z0-9_-]/g, '')}`;
    return `<svg class="exercise-sparkline" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="display:block;max-width:100%;height:auto" aria-hidden="true" focusable="false">
      <defs><linearGradient id="${sparkGradientId}" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#A3E635"></stop>
        <stop offset="55%" stop-color="#22D3EE"></stop>
        <stop offset="100%" stop-color="#A78BFA"></stop>
      </linearGradient></defs>
      <polygon class="sparkline-area" points="${area}" fill="#22D3EE" fill-opacity="0.14"></polygon>
      <polyline class="sparkline-line" points="${line}" fill="none" stroke="url(#${sparkGradientId})" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"></polyline>
      <circle class="sparkline-latest" cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3" fill="#111113" stroke="#A78BFA" stroke-width="2"></circle>
    </svg>`;
  }

  function trendText(exerciseId) {
    const points = progressionPoints(exerciseId, 'strength');
    if (!points.length) return t("Ingen progression ännu","No progression yet");
    if (points.length === 1) return `Start ${formatWeightReps(points[0])}`;
    return t(`${formatWeightRepsChange(points[0], points[points.length - 1])} sedan start`,`${formatWeightRepsChange(points[0], points[points.length - 1])} since start`);
  }

  function exerciseCardHtml(exercise, { canReorder = false, showLogDropdown = false } = {}) {
    const latest = latestWorkout(exercise.id);
    const active = exercise.id === data.selectedExerciseId;
    const setCount = latest?.sets?.length || 0;
    const loadType = latest ? analysisLoadType(latest) : null;
    const preview = setCount ? latest.sets.slice(0,2).map(set => {
      if(loadType==='bodyweight' && set.weight===0) return set.reps+' reps '+t('KV','BW');
      const qualifier=loadType==='assisted'?t(' assistans',' assistance'):loadType==='bodyweight'?t(' extra',' added'):'';
      return formatKg(set.weight)+qualifier+' × '+set.reps;
    }).join(' · ') : t("Inga pass ännu","No workouts yet");
    const more = setCount>2 ? ' +'+(setCount-2)+' '+t('set',setCount===3?'set':'sets') : '';
    return `
        <article class="exercise-item exercise-card exercise-compact-row${active ? ' active' : ''}${exercise.favorite ? ' is-favorite' : ''}" data-exercise-card-id="${escapeHtml(exercise.id)}"${canReorder ? t(' data-can-reorder="true" title="Håll ned och dra för att rangordna"',' data-can-reorder="true" title="Press and drag to reorder"') : ''}>
          <button type="button" class="exercise-select" data-select-id="${escapeHtml(exercise.id)}" aria-pressed="${active}" aria-label="${t("Öppna","Open")} ${escapeHtml(exercise.name)}${canReorder ? t(". Håll ned och dra för att rangordna",". Press and drag to reorder") : ''}">
            <span class="exercise-main exercise-card-main">
              <strong class="exercise-name" title="${escapeHtml(exercise.name)}">${escapeHtml(exercise.name)}</strong>
              <span class="exercise-last">${escapeHtml(preview)}${more ? '<span class="exercise-extra">'+escapeHtml(more)+'</span>' : ''}</span>
            </span>
            <span class="exercise-compact-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M9 6 15 12 9 18"/></svg></span>
          </button>
          <button type="button" class="favorite-exercise-btn${exercise.favorite ? ' is-favorite' : ''}" data-favorite-id="${escapeHtml(exercise.id)}" aria-pressed="${Boolean(exercise.favorite)}" aria-label="${exercise.favorite ? t("Ta bort","Remove") : t("Markera","Mark")} ${escapeHtml(exercise.name)} ${t("som favorit","as favorite")}"><svg viewBox="0 0 24 24" fill="${exercise.favorite?'currentColor':'none'}" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3 14.8 8.7 21.1 9.6 16.6 14 17.7 20.3 12 17.3 6.3 20.3 7.4 14 2.9 9.6 9.2 8.7Z"/></svg></button>
          ${showLogDropdown ? `<button type="button" class="log-workout-btn" data-log-id="${escapeHtml(exercise.id)}" aria-expanded="false" aria-label="${t("Logga pass för","Log workout for")} ${escapeHtml(exercise.name)}">+ ${t("Logga pass","Log workout")}</button>` : ''}
        </article>`;
  }


  const MUSCLE_TILE_STYLE = {
    'Bröst': ['#fb7185', '#f97316', 'M4 15c3-5 13-5 16 0M12 5v4'],
    'Rygg': ['#38bdf8', '#6366f1', 'M12 4v16M6 7l6 3 6-3M6 17l6-3 6 3'],
    'Ben': ['#a3e635', '#14b8a6', 'M8 4v7l-2 9M16 4v7l2 9M8 11h8'],
    'Axlar': ['#fbbf24', '#fb7185', 'M4 16c1-6 4-9 8-9s7 3 8 9M12 7V4'],
    'Biceps': ['#a78bfa', '#ec4899', 'M6 20v-6a6 6 0 1 1 6-6h6M18 8l2-3'],
    'Triceps': ['#22d3ee', '#3b82f6', 'M6 4v6a6 6 0 0 0 6 6h6M18 16l2 4'],
    'Mage': ['#2dd4bf', '#84cc16', 'M7 5h10v14H7zM7 12h10M12 5v14'],
    'Övrigt': ['#94a3b8', '#64748b', 'M6 12h.01M12 12h.01M18 12h.01'],
  };

  function muscleTileIcon(group) {
    const path = (MUSCLE_TILE_STYLE[group] || MUSCLE_TILE_STYLE['Övrigt'])[2];
    return `<svg class="muscle-tile-icon-svg category-tile-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${path}"></path></svg>`;
  }

  function renderCategories() {
    const categoryList = els.categoryList || $('categoryList');
    if (!categoryList) return;
    if (els.categorySearch && els.categorySearch.value !== categorySearchQuery) {
      categorySearchQuery = els.categorySearch.value;
      searchCategoryGroup = undefined;
    }
    const searching = Boolean(searchKey(categorySearchQuery));
    const categoriesEmpty = els.categoriesEmpty || $('categoriesEmpty');
    if (categoriesEmpty) categoriesEmpty.hidden = data.exercises.length > 0;
    const sorted = sortedExercises();
    const favorites = sorted.filter(item => item.favorite && !searching);
    $('favoriteList').innerHTML = favorites.length ? t("<h3 class=\"subhead\">Favoriter</h3>","<h3 class=\"subhead\">Favorites</h3>") + favorites.map(item =>
      `<button class="favorite-link" type="button" data-select-id="${escapeHtml(item.id)}"><span>★</span>${escapeHtml(item.name)}${circleChevron('category-chevron')}</button>`).join('') : '';
    const weeklyTotals = weeklyGroupTotals();
    const groups = MUSCLE_GROUPS.map((group) => {
      const all = sorted.filter((exercise) => normalizeMuscle(exercise.muscle, exercise.name) === group);
      const groupMatch = searching && groupMatchesSearch(group);
      const exercises = searching
        ? (groupMatch ? all : all.filter((exercise) => exerciseMatchesSearch(exercise, group)))
        : all;
      return { group, all, exercises, groupMatch, weeklySets: weeklyTotals.get(group)?.sets || 0 };
    });
    const visibleGroups = searching
      ? groups.filter((item) => item.groupMatch || item.exercises.length > 0)
      : groups;
    const matchCount = visibleGroups.reduce(
      (sum, item) => sum + Math.max(item.exercises.length, item.groupMatch ? 1 : 0), 0);
    let openGroup = null;
    if (searching) {
      if (searchCategoryGroup === undefined) {
        openGroup = visibleGroups[0]?.group || null;
      } else if (searchCategoryGroup
        && visibleGroups.some((item) => item.group === searchCategoryGroup)) {
        openGroup = searchCategoryGroup;
      }
    } else if (MUSCLE_GROUPS.includes(openCategoryGroup)) {
      openGroup = openCategoryGroup;
    }
    const rows = visibleGroups.map(({ group, all, exercises, groupMatch, weeklySets }) => {
      const isOpen = group === openGroup;
      const [accent, accent2] = MUSCLE_TILE_STYLE[group] || MUSCLE_TILE_STYLE['Övrigt'];
      const shown = searching ? exercises : all;
      const countText = searching && !groupMatch
        ? t(`${exercises.length} av ${all.length} övningar`,`${exercises.length} of ${all.length} exercises`)
        : (all.length === 1 ? t("1 övning","1 exercise") : t(`${all.length} övningar`,`${all.length} exercises`));
      const countLabel = searching && !groupMatch
        ? t(`${exercises.length} av ${all.length} övningar`,`${exercises.length} of ${all.length} exercises`)
        : (all.length === 1 ? t("1 övning","1 exercise") : t(`${all.length} övningar`,`${all.length} exercises`));
      const weekText = t(`${weeklySets} set denna vecka`,`${weeklySets} ${weeklySets===1?"set":"sets"} this week`);
      const panelId = `categoryPanel-${group}`;
      const body = shown.length
        ? `<div class="exercise-list category-exercise-list exercise-compact-list">${shown.map((exercise) => exerciseCardHtml(exercise, { canReorder: shown.length > 1, showLogDropdown: false })).join('')}</div>`
        : t("<p class=\"category-empty muted\">Inga övningar ännu</p>","<p class=\"category-empty muted\">No exercises yet</p>");
      return `
        <section class="category-section muscle-group-row${isOpen ? ' is-open' : ''}${all.length ? '' : ' is-empty'}${searching && (groupMatch || exercises.length) ? ' has-matches' : ''}"
          data-muscle-group="${escapeHtml(group)}"
          style="--tile-accent:${accent};--tile-accent-2:${accent2};--group-accent:${accent}">
          <button type="button" class="category-row muscle-group-toggle${isOpen ? ' is-open' : ''}"
            data-category-toggle="${escapeHtml(group)}" data-category-tile="${escapeHtml(group)}"
            aria-expanded="${isOpen}" aria-controls="${escapeHtml(panelId)}"
            aria-label="${escapeHtml(uiMuscle(group))}, ${escapeHtml(countLabel)}, ${escapeHtml(weekText)}. ${isOpen ? t("Fäll ihop","Collapse") : t("Visa övningar","Show exercises")}">
            <span class="category-dot muscle-group-dot" aria-hidden="true"></span>
            <span class="category-row-main muscle-group-main">
              <span class="category-title-row muscle-group-title-row">
                <span class="category-title muscle-group-name">${escapeHtml(uiMuscle(group))}</span>
                <span class="category-count muscle-group-count" aria-hidden="true">${escapeHtml(countText)}</span>
              </span>
              <span class="category-week muscle-group-week">${escapeHtml(weekText)}</span>
            </span>
            <span class="category-chevron muscle-group-chevron" style="display:grid;place-items:center" aria-hidden="true"><svg viewBox="0 0 24 24" style="display:block;margin:auto" focusable="false"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
          </button>
          ${isOpen ? `<div id="${escapeHtml(panelId)}" class="category-body category-panel muscle-group-panel" aria-label="${t("Övningar","Exercises")}: ${escapeHtml(uiMuscle(group))}">${body}</div>` : ''}
        </section>`;
    }).join('');
    categoryList.innerHTML = `<div class="category-dropdown-list muscle-group-list">${rows}</div>`;
    syncExerciseLogPanel(categoryList);
    const noResults = els.categoryNoResults || $('categoryNoResults');
    if (noResults) noResults.hidden = !(searching && matchCount === 0);
    const clear = els.categorySearchClear || $('categorySearchClear');
    if (clear) clear.hidden = !categorySearchQuery;
    const status = els.categorySearchStatus || $('categorySearchStatus');
    if (status) status.textContent = searching ? `${matchCount} ${matchCount === 1 ? t("träff","result") : t("träffar","results")}` : '';
  }

  function renderExerciseBack() {
    if (els.backBtn) {
      const destination=['analysis','analysisDetail','periodCompare'].includes(returnView)?t('Analys','Analysis'):returnView==='categories'?t('Övningar','Exercises'):['templates','templateRun'].includes(returnView)?t('Pass','Workouts'):t('Hem','Home');
      els.backBtn.innerHTML='<span class="back-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" focusable="false"><path d="M15 6 9 12 15 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="detail-back-label">'+escapeHtml(destination)+'</span>';
      els.backBtn.setAttribute('aria-label',t('Tillbaka till ','Back to ')+destination);
      els.backBtn.title=t('Tillbaka till ','Back to ')+destination;
    }
  }

  function renderDetail() {
    const exercise = selectedExercise();
    syncExerciseNoteDisplay(exercise);
    if (els.detailTitle) {
      els.detailTitle.textContent = exercise ? exercise.name : t("Övning","Exercise");
      els.detailTitle.classList.remove('truncate');
      els.detailTitle.title = exercise ? exercise.name : '';
      if (els.detailTitle.tabIndex < 0) els.detailTitle.tabIndex = -1;
    }
    if (els.detailMeta) {
      const latest = exercise ? latestWorkout(exercise.id) : null;
      if(!exercise){els.detailMeta.replaceChildren();els.detailMeta.removeAttribute('title');}
      else {
        const group=uiMuscle(exercise.muscle||'Övrigt');
        const context=latest?group+' · '+t("Senast","Latest")+' '+formatDate(latest.date)+' · '+latest.sets.length+' '+t('set',latest.sets.length===1?'set':'sets'):group+' · '+t("Inga pass ännu","No workouts yet");
        const preview=latest?latest.sets.slice(0,2).map(set=>setProgressRaw(set,analysisLoadType(latest))+(normalizeRir(set.rir)!==null?' ('+formatRir(set.rir)+')':'')).join('  ·  ')+(latest.sets.length>2?' · +'+(latest.sets.length-2)+' '+t('set','sets'):''):'';
        els.detailMeta.innerHTML='<span class="detail-context-line">'+escapeHtml(context)+'</span>'+(preview?'<span class="detail-sets-preview">'+escapeHtml(preview)+'</span>':'');
        els.detailMeta.title=latest?formatSets(latest):'';
      }
    }
    if (els.editExerciseBtn) els.editExerciseBtn.disabled = !exercise;
    let deleteExerciseBtn = document.getElementById('deleteExerciseBtn');
    if (!deleteExerciseBtn && els.editExerciseBtn) {
      deleteExerciseBtn = document.createElement('button');
      deleteExerciseBtn.id = 'deleteExerciseBtn';
      deleteExerciseBtn.type = 'button';
      deleteExerciseBtn.className = 'ghost delete-exercise-detail-btn';
      deleteExerciseBtn.textContent = t("Ta bort övning","Delete exercise");
      els.editExerciseBtn.after(deleteExerciseBtn);
    }
    if (deleteExerciseBtn && !deleteExerciseBtn.dataset.bound) {
      deleteExerciseBtn.dataset.bound = '1';
      deleteExerciseBtn.addEventListener('click', () => deleteExerciseById(deleteExerciseBtn.dataset.deleteId));
    }
    if (deleteExerciseBtn) {
      deleteExerciseBtn.disabled = !exercise;
      deleteExerciseBtn.dataset.deleteId = exercise ? exercise.id : '';
      deleteExerciseBtn.setAttribute('aria-label', exercise ? t(`Ta bort ${exercise.name}`,`Delete ${exercise.name}`) : t("Ta bort övning","Delete exercise"));
    }
    renderExerciseBack();
  }

  // v90: loggning som dropdown inne på övningssidan (#logToggle/#logContent),
  // gömd initiellt; muskelgrupp-listan har ingen loggknapp/dropdown.
  function setLogExpanded(expanded) {
    if (!expanded && logExpanded) invalidateSetUndo(els.setsContainer);
    logExpanded = Boolean(expanded);
    const toggle = els.logToggle || $('logToggle');
    const content = els.logContent || $('logContent');
    if (toggle) toggle.setAttribute('aria-expanded', String(logExpanded));
    if (content) content.hidden = !logExpanded;
    els.logSection?.classList.toggle('is-log-open', logExpanded);
  }

  function renderLog() {
    setLogExpanded(logExpanded);
    const exercise = selectedExercise();
    if (els.logEmpty) els.logEmpty.hidden = Boolean(exercise);
    if (els.logForm) els.logForm.hidden = !exercise;
    if (els.selectedExerciseName) { els.selectedExerciseName.textContent = exercise ? exercise.name : ''; els.selectedExerciseName.classList.remove('truncate'); }
    if (els.workoutDate && !els.workoutDate.value) els.workoutDate.value = localDateString();
    renderWeightNextReminder($('logWeightReminder'), exercise?.id, els.workoutDate?.value || localDateString());

    if (els.previousResult) {
      const latest = exercise ? latestWorkout(exercise.id) : null;
      const changed=latest&&globalThis.GymloggAnalysis.executionSegment(exercise,latest.date)!==globalThis.GymloggAnalysis.executionSegment(exercise,els.workoutDate?.value||localDateString());
      els.previousResult.textContent = latest
        ? `${changed?t("Tidigare loggat","Previously logged"):t("Förra","Previous")}: ${formatDate(latest.date)} · ${formatSets(latest)}${normalizeRir(latest.rir) !== null ? ` · ${formatRir(latest.rir)}` : ''}${changed?' · '+comparisonReasonText('different-execution'):''}`
        : '';
      els.previousResult.hidden = !latest;
    }
  }

  // One point per date. Every point carries the weight AND reps of the set
  // behind it, so the single line and its indication show both together.
  function progressionPoints(exerciseId, currentMetric) {
    const byDate = new Map();
    const latest=latestWorkout(exerciseId), type=analysisLoadType(latest), anchor=bestSetByOneRm(latest);
    const exercise=renderExerciseIndex?.get(exerciseId)||data.exercises.find(item=>item.id===exerciseId),api=globalThis.GymloggAnalysis;
    const segment=api.executionSegment(exercise,localDateString());
    if(type==='unknown'||!anchor||api.executionSegment(exercise,latest.date)!==segment)return [];
    for (const workout of chronologicalWorkouts(exerciseId)) {
      if((workout.templateId||null)!==(latest.templateId||null)||analysisLoadType(workout)!==type||api.executionSegment(exercise,workout.date)!==segment)continue;
      const best = bestSetByOneRm(workout,['assisted','bodyweight'].includes(type)?anchor.weight:null);
      if (!best||!Number.isFinite(best.estimate)) continue;
      let point;
      if (currentMetric === 'volume') {
        point = { date: workout.date, value: workoutVolume(workout), weight: best.weight, reps: best.reps, score: best.estimate, rir:best.effectiveRir, loadType:best.loadType };
      } else { // 'strength' (Vikt + reps): combined score of the best set
        point = { date: workout.date, value: best.estimate, weight: best.weight, reps: best.reps, score: best.estimate, rir:best.effectiveRir, loadType:best.loadType };
      }
      const previous = byDate.get(workout.date);
      if (!previous) {
        byDate.set(workout.date, point);
      } else if (currentMetric === 'volume') {
        byDate.set(workout.date, {
          ...previous, value: previous.value + point.value,
          ...(point.score > previous.score ? { weight: point.weight, reps: point.reps, score: point.score, rir:point.rir } : {}),
        });
      } else if (point.value > previous.value
        || (point.value === previous.value && point.score > previous.score)) {
        byDate.set(workout.date, point);
      }
    }
    return [...byDate.values()].sort((x, y) => x.date.localeCompare(y.date));
  }

  function niceStep(rawStep) {
    const power = 10 ** Math.floor(Math.log10(rawStep || 1));
    const normalized = rawStep / power;
    const nice = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : 10;
    return nice * power;
  }

  function formatDayMonth(dateString) {
    const [, month, day] = dateString.split('-').map(Number);
    return UI_LOCALE.startsWith('sv') ? `${day}/${month}` : new Intl.DateTimeFormat(UI_LOCALE,{day:'numeric',month:'numeric',timeZone:'UTC'}).format(new Date(dateString+'T00:00:00Z'));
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

  function setProgressDelta(current,previous,type) {
    if(!current||!previous||type==='unknown')return {text:'–',tone:''};
    if(['bodyweight','assisted'].includes(type)&&current.weight!==previous.weight)return {text:t('Olika belastning','Different load'),tone:''};
    const weight=Number((current.weight-previous.weight).toFixed(6)),reps=current.reps-previous.reps;
    const sign=n=>n>0?'+':n<0?'−':'';
    const wt=sign(weight)+formatKg(Math.abs(weight));
    const rt=sign(reps)+String(Math.abs(reps))+' '+t(Math.abs(reps)===1?'rep':'reps',Math.abs(reps)===1?'rep':'reps');
    const text=weight&&reps?wt+' / '+rt:weight?wt:reps?rt:t('Samma','Same');
    const a=normalizeRir(current.rir),b=normalizeRir(previous.rir);
    const tone=a!==null&&b!==null&&a===b?(weight>=0&&reps>=0&&(weight||reps)?'positive':weight<=0&&reps<=0&&(weight||reps)?'negative':''):'';
    return {text,tone};
  }

  const analysisDisclosureChevron='<svg class="exercise-analysis-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9 12 15 18 9"/></svg>';

  function setProgressRaw(set,type) {
    if(!set)return '–';
    if(type==='bodyweight'&&set.weight===0)return set.reps+' reps · '+t('KV','BW');
    const suffix=type==='assisted'?t(' assistans',' assistance'):type==='bodyweight'?t(' extra',' added'):'';
    return formatKg(set.weight)+suffix+' × '+set.reps;
  }

  function renderIndividualSetProgress(exercise) {
    const section=$('setProgressComparison'),content=$('setProgressContent');
    if(!section||!content)return;
    const selectedTemplate=phaseSettings.templateId;
    const all=(exercise?exerciseWorkouts(exercise.id):[]).filter(w=>selectedTemplate==='all'||(selectedTemplate==='none'?!w.templateId:w.templateId===selectedTemplate));
    const latest=all[0];
    section.hidden=!latest;
    if(!latest){content.replaceChildren();return;}
    const type=analysisLoadType(latest),templateId=latest.templateId||null;
    // Keep the latest actual sets in the selected template (or all logs).
    // Missing optional metadata is not evidence that the exercise changed.
    // The period filter remains independent: this table shows recent logs.
    // Two explicitly different templates/types, however, are not paired.
    const execution=globalThis.GymloggAnalysis;
    const latestSegment=execution.executionSegment(exercise,latest.date);
    const currentSegment=execution.executionSegment(exercise,localDateString());
    const changedSinceLast=latestSegment!==currentSegment;
    const earlier=all.slice(1).filter(w=>w.date<latest.date);
    const matchesTemplate=w=>!templateId||!w.templateId||w.templateId===templateId;
    const matchesType=w=>type==='unknown'||analysisLoadType(w)==='unknown'||analysisLoadType(w)===type;
    const visibleHistory=[latest,...(changedSinceLast?[]:earlier.filter(w=>matchesTemplate(w)&&matchesType(w)&&execution.executionSegment(exercise,w.date)===latestSegment))];
    const previous=visibleHistory[1]||null;
    const previousType=analysisLoadType(previous);
    // Factual differences remain useful when context is unspecified. Keep
    // them neutral and do not infer missing saved types or template IDs.
    const rawOnly=!!previous&&(type==='unknown'||previousType==='unknown'||(previous.templateId||null)!==templateId);
    const skipped=previous?earlier.slice(0,earlier.indexOf(previous)):earlier;
    const executionSkipped=skipped.some(w=>execution.executionSegment(exercise,w.date)!==latestSegment);
    const contextSkipped=skipped.some(w=>!matchesTemplate(w)||!matchesType(w));
    const templateName=templateId?(latest.templateName||data.templates.find(x=>x.id===templateId)?.name||t('Tidigare passmall','Historical template')):t('Utan mall','No template');
    const count=Math.max(latest.sets.length,previous?.sets.length||0);
    const historyCount=visibleHistory.reduce((n,w)=>Math.max(n,w.sets.length),count);
    const previousState=content.dataset.exercise===exercise.id;
    const oldOpen=previousState?Number(content.querySelector('.set-progress-item[open]')?.dataset.setProgressIndex)||0:0;
    const olderOpen=previousState&&content.querySelector('.set-older-history')?.open;
    content.dataset.exercise=exercise.id;
    if(!previousState)section.open=false;
    const cell=(set,cls,recordedType)=>{
      const rir=normalizeRir(set?.rir),rest=normalizeRestSeconds(set?.restSeconds);
      const extras=[rir!==null?formatRir(rir):'',rest!==null?t('Vila ','Rest ')+Math.floor(rest/60)+':'+String(rest%60).padStart(2,'0'):''].filter(Boolean).join(' · ');
      return '<span class="'+cls+'"><strong>'+escapeHtml(setProgressRaw(set,recordedType))+'</strong>'+(extras?'<small>'+escapeHtml(extras)+'</small>':'')+'</span>';
    };
    const loggedDelta=(now,before)=>{
      if(!now||!before)return {text:t('Set saknas','Set missing'),tone:''};
      const recordedType=type==='unknown'?previousType:type;
      // Assistance/added load cannot be interpreted as ordinary lifted kg
      // when the recorded type is uncertain; same numeric load is fine
      // for a factual rep difference. Ordinary/unspecified weights can show
      // both raw numeric changes, without claiming improved strength.
      const detail=setProgressDelta(now,before,recordedType==='unknown'?'external':recordedType);
      return {...detail,tone:''};
    };
    const row=(index,historicalOnly=false)=>{
      const now=latest.sets[index],before=previous?.sets[index];
      const d=rawOnly?loggedDelta(now,before):previous&&(!now||!before)?{text:t('Set saknas','Set missing'),tone:''}:setProgressDelta(now,before,type);
      return '<details class="set-progress-item" data-set-progress-index="'+(index+1)+'"'+(oldOpen===index+1?' open':'')+'><summary class="set-progress-row"><span class="set-progress-index">'+(index+1)+'</span>'+cell(before,'set-progress-before',analysisLoadType(previous))+cell(now,'set-progress-after',type)+
        '<span class="set-progress-delta '+d.tone+'">'+escapeHtml(historicalOnly?t('Historik','History'):d.text)+'</span><span class="set-progress-chevron">'+analysisDisclosureChevron+'</span></summary><div class="set-history-list"></div></details>';
    };
    const legacyRir=(workout)=>workout&&workout.sets.every(set=>normalizeRir(set.rir)===null)?normalizeRir(workout.rir):null;
    const oldRir=legacyRir(previous),newRir=legacyRir(latest);
    const legacyNote=oldRir!==null||newRir!==null?'<p class="set-progress-help">'+t('Pass-RIR (inte individuell):','Workout RIR (not individual):')+' '+escapeHtml(oldRir===null?'–':String(oldRir))+' → '+escapeHtml(newRir===null?'–':String(newRir))+'</p>':'';
    const typeLabel=({bodyweight:t('Kroppsvikt','Bodyweight'),assisted:t('Assistans','Assistance')})[type];
    // Use one short context line. Unknown type is ordinary missing metadata,
    // not a warning to repeat above every value.
    const contextTemplate=previous&&(previous.templateId||null)!==templateId?t('Alla pass','All workouts'):templateName;
    const context=[contextTemplate,typeLabel,rawOnly?t('Loggad skillnad','Logged difference'):null].filter(Boolean).join(' · ');
    const explanation=[
      changedSinceLast?t('Inget pass sedan senaste förändringen. Senaste tidigare loggning visas utan jämförelse.','No workout since the latest change. Showing the most recent earlier log without comparison.'):'',
      !changedSinceLast&&executionSkipped?t('Pass med annat utförande ingår inte.','Workouts with different execution are excluded.'):'',
      !changedSinceLast&&contextSkipped?t('Pass med annan passmall eller belastningstyp ingår inte.','Workouts with a different template or load type are excluded.'):''
    ].filter(Boolean).join(' ');
    content.innerHTML='<p class="set-progress-context'+(rawOnly?' set-raw-comparison-label':'')+'">'+escapeHtml(context)+'</p>'+
      (explanation?'<p class="set-progress-help set-comparison-explanation">'+escapeHtml(explanation)+'</p>':'')+
      '<div class="set-progress-row set-progress-head"><span>Set</span><span>'+t('Förra','Previous')+(previous?'<small>'+escapeHtml(formatDayMonth(previous.date))+'</small>':'')+'</span><span>'+t('Senast','Latest')+'<small>'+escapeHtml(formatDayMonth(latest.date))+'</small></span><span>'+t('Skillnad','Change')+'</span><span></span></div>'+
      Array.from({length:count},(_,i)=>row(i)).join('')+
      (!previous&&!changedSinceLast?'<p class="set-progress-help">'+t('Inget tidigare pass i samma sammanhang.','No earlier workout in the same context.')+'</p>':'')+
      legacyNote+
      (historyCount>count?'<details class="set-older-history"'+(olderOpen?' open':'')+'><summary class="exercise-analysis-more">'+t('Äldre set','Older sets')+' ('+(historyCount-count)+')'+analysisDisclosureChevron+'</summary>'+Array.from({length:historyCount-count},(_,i)=>row(count+i,true)).join('')+'</details>':'')+
      '<p class="set-progress-help">'+t('Tryck på ett set för de senaste fem loggningarna.','Tap a set for its last five logs.')+'</p>';
    const fill=detail=>{
      const index=Number(detail.dataset.setProgressIndex)-1,list=detail.querySelector('.set-history-list');
      const points=[];for(const w of visibleHistory){if(w.sets[index])points.push(w);if(points.length===5)break;}
      list.innerHTML='<p class="set-progress-help">'+t('Senaste loggningarna · Set ','Latest logs · Set ')+(index+1)+'</p>'+
        (points.map(w=>'<div class="set-history-row"><span>'+escapeHtml(formatDate(w.date))+'</span><strong>'+escapeHtml(setResultText(w.sets[index],w)+(normalizeRestSeconds(w.sets[index].restSeconds)!==null?' · '+t('Vila ','Rest ')+normalizeRestSeconds(w.sets[index].restSeconds)+' s':''))+'</strong></div>').join('')||t('<p class="muted">Inga loggningar.</p>','<p class="muted">No logs.</p>'));
    };
    for(const detail of content.querySelectorAll('.set-progress-item')){
      if(detail.open)fill(detail);
      detail.addEventListener('toggle',()=>{
        if(detail.open){for(const other of content.querySelectorAll('.set-progress-item[open]'))if(other!==detail)other.open=false;fill(detail);}
        else detail.querySelector('.set-history-list').replaceChildren();
      });
    }
  }

  // Phase 1 exercise analysis: calculations live in analysis-engine.js, this
  // controller owns only interaction, presentation, and bounded DOM drawing.
  const PHASE_DEFAULTS = { period: '3', from: '', to: '', templateId: 'all', set: 'best', metric: 'performance', weight: null, trend: 0, rirAdjusted: false, loadType: 'all', prCategory: 'weight' };
  // Analysis preferences are convenience-only, profile-scoped, and never
  // included in training data, exports, backups or cloud sync.
  const ANALYSIS_FILTER_KEY=profileKey('gymlogg-analysis-filters-v1');
  const ANALYSIS_PERIOD_DEFAULT={period:'3',from:'',to:''};
  const ANALYSIS_PROGRESS_DEFAULT={templateId:'all',set:'best'};
  const ANALYSIS_CHART_LIMIT=50, ANALYSIS_SETTINGS_LIMIT=64000;
  let analysisFilterOwner, analysisFilters={overview:{...ANALYSIS_PERIOD_DEFAULT},progress:{...ANALYSIS_PROGRESS_DEFAULT},charts:[]};
  let analysisFilterDate='';
  function analysisPreferenceOwner() {
    // initData finishes before the account gate unlocks. Never restore or
    // persist filters from another profile while switching/locked.
    if(!accountGateReady||accountSwitching||document.body.classList.contains('account-required')
        ||(!accountSession?.token&&!guestMode)||profileFor(accountSession,guestMode)!==DATA_PROFILE)return null;
    const owner=loadDataOwner();
    if(accountSession?.token){
      if(owner&&!ownerMatchesSession(owner,accountSession))return null;
      const id=String(accountSession.userId||owner?.id||'');
      const email=normalizeAccountEmail(accountSession.email);
      return id?'account:'+id:email?'account-email:'+email:null;
    }
    return owner?.id?.startsWith('local-retained-')?'retained:'+owner.id:'guest';
  }
  function analysisPeriodPreference(raw,overview=false) {
    const periods=overview?['week','1','3','6','12','all','custom']:['1','3','6','12','all','custom'];
    const period=periods.includes(raw?.period)?raw.period:ANALYSIS_PERIOD_DEFAULT.period;
    if(period==='custom')return validRecordDate(raw.from)&&validRecordDate(raw.to)&&raw.from<=raw.to
      ?{period,from:raw.from,to:raw.to}:{...ANALYSIS_PERIOD_DEFAULT};
    // Relative periods must be recomputed against the current day.
    return {period,from:'',to:''};
  }
  function analysisPreferenceSet(value,all=false) {
    return value==='best'||(all&&value==='all')?value:Number.isSafeInteger(value)&&value>=1&&value<=100?value:'best';
  }
  function analysisPreferenceTemplate(value) {return validRecordId(value)?value:'all';}
  function analysisProgressPreference(raw) {
    return {templateId:analysisPreferenceTemplate(raw?.templateId),set:analysisPreferenceSet(raw?.set)};
  }
  function analysisChartPreference(raw) {
    const loadType=['all','external','bodyweight','assisted','unknown'].includes(raw?.loadType)?raw.loadType:'all';
    let metric=['performance','weight','reps','e1rm','volume','rir'].includes(raw?.metric)?raw.metric:'performance';
    if(loadType!=='all'&&loadType!=='external'&&['e1rm','volume'].includes(metric))metric='performance';
    const prCategory=(typeof raw?.prCategory==='string'&&(['weight','repsAtWeight','volume','e1rm'].includes(raw.prCategory)
      || /^rep:[1-9]\d{0,3}$/.test(raw.prCategory)))?raw.prCategory:'weight';
    return {...analysisPeriodPreference(raw),templateId:analysisPreferenceTemplate(raw?.templateId),
      set:analysisPreferenceSet(raw?.set,true),metric,weight:typeof raw?.weight==='number'&&Number.isFinite(raw.weight)&&raw.weight>=0?raw.weight:null,
      trend:[0,3,5,10].includes(raw?.trend)?raw.trend:0,rirAdjusted:raw?.rirAdjusted===true&&['performance','e1rm'].includes(metric),
      loadType,prCategory};
  }
  function readAnalysisFilters(owner) {
    const empty={overview:{...ANALYSIS_PERIOD_DEFAULT},progress:{...ANALYSIS_PROGRESS_DEFAULT},charts:[]};
    if(!owner)return empty;
    try {
      const serialized=localStorage.getItem(ANALYSIS_FILTER_KEY);
      if(!serialized||serialized.length>ANALYSIS_SETTINGS_LIMIT)return empty;
      const raw=JSON.parse(serialized);
      if(!isPlainObject(raw)||raw.owner!==owner)return empty;
      const charts=new Map();
      for(const row of (Array.isArray(raw.charts)?raw.charts.slice(-ANALYSIS_CHART_LIMIT):[])){
        if(!Array.isArray(row)||row.length!==2||!validRecordId(row[0])||!isPlainObject(row[1]))continue;
        // Earlier versions persisted the automatically inferred type even when
        // the user had not selected it. Keep every other preference, but
        // remove that ambiguous restriction until a new explicit selection.
        const chart=raw.chartLoadTypeVersion===1?row[1]:{...row[1],loadType:'all'};
        charts.delete(row[0]);charts.set(row[0],analysisChartPreference(chart));
      }
      return {overview:analysisPeriodPreference(raw.overview,true),progress:analysisProgressPreference(raw.progress),charts:[...charts]};
    } catch {return empty;}
  }
  function ensureAnalysisFilterMemory() {
    const owner=analysisPreferenceOwner();
    if(owner!==analysisFilterOwner){
      analysisFilters=readAnalysisFilters(owner);analysisFilterOwner=owner;
      Object.assign(phase2State,analysisFilters.overview);
      phaseExerciseId=null;
    }
    return analysisFilters;
  }
  function persistAnalysisFilterMemory() {
    if(!analysisFilterOwner||analysisPreferenceOwner()!==analysisFilterOwner)return;
    try {
      localStorage.setItem(ANALYSIS_FILTER_KEY,JSON.stringify({owner:analysisFilterOwner,chartLoadTypeVersion:1,...analysisFilters}));
    } catch { /* Filters still function in memory when storage is unavailable. */ }
  }
  function resolveAnalysisTemplate(id,exerciseId=null) {
    if(id==='all'||id==='none')return id;
    // Keep historical/deleted templates when a log still names the stable ID.
    // Membership/data can be sparse in a selected date period, which is not
    // a reason to clear this otherwise valid filter.
    if(data.templates.some(template=>template.id===id))return id;
    const history=exerciseId?exerciseWorkouts(exerciseId):data.workouts;
    return history.some(workout=>workout.templateId===id)?id:'all';
  }
  function chartPreference(exerciseId) {
    const filters=ensureAnalysisFilterMemory();
    const settings=analysisChartPreference(filters.charts.find(row=>row[0]===exerciseId)?.[1]);
    settings.templateId=resolveAnalysisTemplate(settings.templateId,exerciseId);
    return settings;
  }
  function rememberChartPreference() {
    if(!analysisFilterOwner||analysisPreferenceOwner()!==analysisFilterOwner||!validRecordId(phaseExerciseId)||phaseExerciseId!==selectedExercise()?.id)return;
    // Bound the list by last explicit filter change, not by opening/rendering.
    const entries=analysisFilters.charts.filter(row=>row[0]!==phaseExerciseId);
    entries.push([phaseExerciseId,analysisChartPreference(phaseSettings)]);
    analysisFilters.charts=entries.slice(-ANALYSIS_CHART_LIMIT);
    persistAnalysisFilterMemory();
  }
  function rememberAnalysisPeriod() {
    if(!analysisFilterOwner||analysisPreferenceOwner()!==analysisFilterOwner)return;
    analysisFilters.overview=analysisPeriodPreference(phase2State,true);
    persistAnalysisFilterMemory();
  }
  function currentProgressPreference() {
    const stored=ensureAnalysisFilterMemory().progress;
    return {...stored,templateId:resolveAnalysisTemplate(stored.templateId)};
  }
  function rememberProgressPreference(raw) {
    const next=analysisProgressPreference(raw);
    next.templateId=resolveAnalysisTemplate(next.templateId);
    if(analysisFilterOwner&&analysisPreferenceOwner()===analysisFilterOwner){
      analysisFilters.progress=next;
      persistAnalysisFilterMemory();
    }
    return next;
  }
  const PHASE_TYPES = { external: t("Extern vikt","External weight"), bodyweight: t("Kroppsvikt","Bodyweight"), assisted: t("Assisterad","Assisted"), unknown: t("Ej angiven belastningstyp","Load type not specified") };
  const PHASE_COLORS = ['#b7ef45','#8ec6ee','#d7afee','#f7b478','#6ed5b5','#eea2b3','#e5d47c','#adb6ff'];
  let phaseSettings = { ...PHASE_DEFAULTS };
  let phaseExerciseId = null, phaseResult = null, phaseDisplayResult = null, phaseChartModel = null, phaseRepPage = 0;
  let phaseChartSelection = null, phasePointer = null;
  let phaseRecordPages = new Map();
  let phaseSinceChange=false, exerciseMarkerPage=0, exerciseMarkerDialogContext=null, exerciseMarkerBusy=false;
  let phaseRawRequested=false;
  const markerTypeLabels={
    machine:t('Ny maskin','New machine'),technique:t('Ändrad teknik','Changed technique'),rom:t('Ändrad ROM','Changed ROM'),grip:t('Ändrat grepp','Changed grip'),seat:t('Ändrad sitsinställning','Changed seat setting'),foot:t('Ändrad fotplacering','Changed foot position'),break:t('Träningsuppehåll','Training break'),custom:t('Egen kommentar','Custom note')
  };
  function exerciseMarkers(exercise) {
    return normalizeExecutionMarkers(exercise?.executionMarkers)||[];
  }
  function newestExecutionMarker(exercise, now=localDateString()) {
    return globalThis.GymloggAnalysis.executionMarker(exercise,now);
  }
  function renderExecutionMarkers(exercise, hasData) {
    const disclosure=$('exerciseMarkersDisclosure'),list=$('exerciseMarkerList');
    if (!exercise) return;
    const host=hasData?$('progressContent').querySelector('.phase-chart-panel'):$('progressSection');
    if(disclosure.parentElement!==host) {
      if(hasData)host.append(disclosure);
      else $('progressContent').after(disclosure);
    }
    const rows=[...exerciseMarkers(exercise)].reverse();
    $('exerciseMarkerCount').textContent=rows.length+' '+t(rows.length===1?'markering':'markeringar',rows.length===1?'marker':'markers');
    const pageSize=15,pages=Math.max(1,Math.ceil(rows.length/pageSize));
    exerciseMarkerPage=Math.min(exerciseMarkerPage,pages-1);
    $('exerciseMarkerPager').hidden=pages===1;
    $('exerciseMarkerPage').textContent=(exerciseMarkerPage+1)+' / '+pages;
    $('exerciseMarkerPrev').disabled=exerciseMarkerPage===0;
    $('exerciseMarkerNext').disabled=exerciseMarkerPage>=pages-1;
    $('exerciseMarkerAdd').disabled=rows.length>=MAX_EXECUTION_MARKERS;
    list.innerHTML=rows.length?rows.slice(exerciseMarkerPage*pageSize,(exerciseMarkerPage+1)*pageSize).map(marker=>'<div class="phase-marker-entry"><div><strong>'+escapeHtml(formatDate(marker.date)+' · '+markerTypeLabels[marker.type])+'</strong>'+(marker.note?'<p>'+escapeHtml(marker.note)+'</p>':'')+'</div><button class="btn-edit" type="button" data-edit-execution-marker="'+escapeHtml(marker.id)+'">'+t('Redigera','Edit')+'</button></div>').join(''):'';
  }
  function phaseRenderMarkerControls(exercise) {
    const marker=newestExecutionMarker(exercise);
    if(!marker)phaseSinceChange=false;
    $('phaseMarkerControl').hidden=!marker;
    $('phaseMarkerToggle').setAttribute('aria-pressed',String(phaseSinceChange));
    if(!marker)return;
    $('phaseMarkerLatest').textContent=markerTypeLabels[marker.type]+' · '+formatShortDate(marker.date);
    $('phaseMarkerHint').textContent=phaseSinceChange?t('Visar från ','Showing from ')+formatShortDate(marker.date):t('Jämförelse inom samma utförande','Comparison within the same execution');
    $('phaseMarkerToggle').textContent=phaseSinceChange?t('Visa hela','Show all'):t('Sedan ändring','Since change');
  }
  function exerciseMarkerOpen(id=null) {
    const exercise=selectedExercise(),dialog=$('exerciseMarkerDialog');
    if(!exercise||dialog.open||exerciseMarkerBusy||document.body.classList.contains('account-required'))return;
    const prior=normalizeExecutionMarkers(exercise.executionMarkers);
    const marker=id?(prior||[]).find(m=>m.id===id):null;
    if(id&&!marker)return;
    if(!marker&&(prior||[]).length>=MAX_EXECUTION_MARKERS){showToast(t('Högst 200 markeringar per övning.','Maximum 200 markers per exercise.'));return;}
    exerciseMarkerDialogContext={exerciseId:exercise.id,prior,markerId:marker?.id||null,model:data};
    $('exerciseMarkerDialogTitle').textContent=marker?t('Redigera förändring','Edit change'):t('Markera förändring','Mark a change');
    $('exerciseMarkerContext').textContent=exercise.name+' · '+t('en markering påverkar jämförelsen, inte dina sparade pass.','a marker affects comparisons, not your saved workouts.');
    $('exerciseMarkerDate').max=localDateString();
    $('exerciseMarkerDate').value=marker?.date||localDateString();
    $('exerciseMarkerType').value=marker?.type||'technique';
    $('exerciseMarkerNote').value=marker?.note||'';
    $('exerciseMarkerDelete').hidden=!marker;
    $('exerciseMarkerError').textContent='';
    dialog.showModal();
    // Closing or opening a sheet never opens the keyboard.
    $('exerciseMarkerClose').focus({preventScroll:true});
  }
  function exerciseMarkerClose(restoreFocus=true,force=false) {
    if(exerciseMarkerBusy&&!force)return;
    const dialog=$('exerciseMarkerDialog'),context=exerciseMarkerDialogContext;
    exerciseMarkerDialogContext=null;
    if(dialog?.open) {
      dialog.close();
      if(restoreFocus&&currentView==='exercise'&&selectedExercise()?.id===context?.exerciseId&&!document.body.classList.contains('account-required')){
        const edit=[...$('exerciseMarkerList').querySelectorAll('[data-edit-execution-marker]')].find(btn=>btn.dataset.editExecutionMarker===context?.markerId);
        (edit||$('exerciseMarkerAdd')).focus({preventScroll:true});
      }
    }
  }
  function exerciseMarkerSetBusy(value) {
    exerciseMarkerBusy=value;
    for(const id of ['exerciseMarkerClose','exerciseMarkerCancel','exerciseMarkerDelete','exerciseMarkerSave','exerciseMarkerDate','exerciseMarkerType','exerciseMarkerNote'])$(id).disabled=value;
  }
  async function exerciseMarkerCommit(remove=false) {
    const context=exerciseMarkerDialogContext;
    if(!context||exerciseMarkerBusy)return;
    const error=$('exerciseMarkerError'),fail=message=>{error.textContent=message;};
    if(context.model!==data||selectedExercise()?.id!==context.exerciseId||document.body.classList.contains('account-required'))return fail(t('Övningen har ändrats. Stäng och öppna igen.','The exercise has changed. Close and reopen.'));
    const prior=context.prior||[],existing=prior.find(m=>m.id===context.markerId);
    if(remove&&(!existing||!window.confirm(t('Ta bort markeringen? Passhistoriken påverkas inte, men jämförelsen ändras.','Remove this marker? Workout history is unaffected, but comparisons will change.'))))return;
    let next;
    if(remove)next=prior.filter(m=>m.id!==context.markerId);
    else {
      const date=$('exerciseMarkerDate').value,type=$('exerciseMarkerType').value,note=$('exerciseMarkerNote').value.trim();
      if(!validRecordDate(date)||date>localDateString())return fail(t('Ange ett giltigt datum som inte är i framtiden.','Enter a valid date that is not in the future.'));
      if(!Object.hasOwn(markerTypeLabels,type))return fail(t('Välj vad som förändrades.','Select what changed.'));
      if(note.length>500)return fail(t('Anteckningen får innehålla högst 500 tecken.','The note may contain up to 500 characters.'));
      const marker={id:existing?.id||uid(),date,type,...(note?{note}:{})};
      next=existing?prior.map(m=>m.id===existing.id?marker:m):[...prior,marker];
    }
    next=normalizeExecutionMarkers(next);
    if(!next)return fail(t('Markeringen kunde inte valideras.','The marker could not be validated.'));
    error.textContent='';exerciseMarkerSetBusy(true);
    try {
      if(!await commitExerciseMarkers(context.exerciseId,next,context.prior))return fail(t('Kunde inte spara. Dina tidigare markeringar är kvar. Stäng och öppna igen om övningen ändrats.','Could not save. Your previous markers remain. Close and reopen if the exercise changed.'));
      const stillHere=exerciseMarkerDialogContext===context&&currentView==='exercise'&&selectedExercise()?.id===context.exerciseId;
      if(stillHere)exerciseMarkerClose(false,true);
      if(!next.length)phaseSinceChange=false;
      render();
      if(stillHere) {
        $('exerciseMarkersDisclosure').open=true;
        const edit=[...$('exerciseMarkerList').querySelectorAll('[data-edit-execution-marker]')].find(btn=>btn.dataset.editExecutionMarker===context.markerId);
        (edit||$('exerciseMarkerAdd')).focus({preventScroll:true});
      }
      if(remove) {
        const savedModel=data;
        showToast(t('Markeringen togs bort.','Marker removed.'),{label:t('Ångra','Undo'),onClick:async()=>{
          if(data!==savedModel||document.body.classList.contains('account-required')||!await commitExerciseMarkers(context.exerciseId,context.prior,next)){
            showToast(t('Kunde inte ångra. Markeringarna kan ha ändrats.','Could not undo. The markers may have changed.'));return;
          }
          render();showToast(t('Markeringen återställdes.','Marker restored.'));
        }});
      } else showToast(t('Markeringen sparades.','Marker saved.'));
    } finally {exerciseMarkerSetBusy(false);}
  }
  $('exerciseMarkerAdd').addEventListener('click',()=>exerciseMarkerOpen());
  $('exerciseMarkerList').addEventListener('click',e=>{const btn=e.target.closest('[data-edit-execution-marker]');if(btn)exerciseMarkerOpen(btn.dataset.editExecutionMarker);});
  $('exerciseMarkerPrev').addEventListener('click',()=>{exerciseMarkerPage=Math.max(0,exerciseMarkerPage-1);renderExecutionMarkers(selectedExercise(),!els.progressContent.hidden);});
  $('exerciseMarkerNext').addEventListener('click',()=>{exerciseMarkerPage++;renderExecutionMarkers(selectedExercise(),!els.progressContent.hidden);});
  $('exerciseMarkerCancel').addEventListener('click',()=>exerciseMarkerClose());
  $('exerciseMarkerClose').addEventListener('click',()=>exerciseMarkerClose());
  $('exerciseMarkerDialog').addEventListener('cancel',e=>{e.preventDefault();exerciseMarkerClose();});
  $('exerciseMarkerForm').addEventListener('submit',e=>{e.preventDefault();exerciseMarkerCommit();});
  $('exerciseMarkerDelete').addEventListener('click',()=>exerciseMarkerCommit(true));
  $('phaseMarkerToggle').addEventListener('click',()=>{phaseSinceChange=!phaseSinceChange;phaseRepPage=0;phaseRecordPages.clear();phaseRenderAnalysis();});

  function phaseBounds(settings, now = localDateString()) {
    if (settings.period === 'custom') return { from: settings.from, to: settings.to };
    if (settings.period === 'all') return { from: undefined, to: undefined };
    const [year, month, day] = now.split('-').map(Number);
    const target = new Date(year, month - 1 - Number(settings.period), 1);
    target.setDate(Math.min(day, new Date(target.getFullYear(), target.getMonth()+1, 0).getDate()));
    return { from: localDateString(target), to: now };
  }

  function phaseSetLabel(value, metric = phaseSettings.metric) {
    return value === 'best' ? (metric==='volume'?t("Hela passet","Whole workout"):t("Bästa set","Best set")) : value === 'all' ? t("Samtliga set","All sets") : 'Set ' + value;
  }

  function phaseFormat(value, suffix = '', exact = false) {
    return typeof value === 'number' && Number.isFinite(value) ? (exact?weightFormat:numberFormat).format(value) + suffix : '–';
  }

  function phaseSigned(value, suffix = '') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '–';
    const factor = suffix===' kg'?100:10;
    const rounded = Math.round(value * factor) / factor;
    return (rounded > 0 ? '+' : '') + (suffix===' kg'?weightFormat:numberFormat).format(rounded === 0 ? 0 : rounded) + suffix;
  }

  function phasePointRaw(point) {
    if (!point) return '–';
    const prefix = point.loadType === 'assisted' ? t(" assistans"," assistance") : point.loadType === 'bodyweight' ? t(" extra vikt"," added weight") : '';
    if (Number.isFinite(point.setCount)) return phaseFormat(point.value,' kg × reps')+' · '+point.setCount+t(' set',point.setCount===1?' set':' sets');
    return typeof point.weight === 'number' && typeof point.reps === 'number' ? phaseFormat(point.weight,' kg',true) + prefix + ' × ' + phaseFormat(point.reps,' reps') : phaseFormat(point.reps,' reps');
  }

  function phaseMetricValue(point, metric = phaseSettings.metric) {
    if (!point || typeof point.value !== 'number' || !Number.isFinite(point.value)) return '–';
    const suffix = metric === 'weight' || metric === 'e1rm' ? ' kg' : metric === 'volume' ? ' kg × reps' : metric === 'reps' ? ' reps' : metric === 'rir' ? ' RIR' : metric === 'performance' && ['assisted','bodyweight'].includes(point.loadType) ? ' reps' : '';
    return phaseFormat(point.value, suffix, metric === 'weight');
  }

  function phaseSetOptions(result, value, metric = phaseSettings.metric) {
    const count = Math.max(0, Number(result?.options?.setCount) || 0);
    const items = [['best',phaseSetLabel('best',metric)], ...Array.from({ length: count }, (_,i) => [String(i+1),'Set '+(i+1)]), ['all',t("Samtliga set","All sets")]];
    if (!items.some(([key])=>key===String(value)) && Number.isInteger(Number(value)) && Number(value)>0) items.splice(-1,0,[String(value),'Set '+value+t(" (ingen data)"," (no data)")]);
    return items;
  }

  function phaseSelect(select, items, selected) {
    if (!select) return;
    select.replaceChildren(...items.map(([value,label]) => {
      const option=document.createElement('option');
      option.value=String(value); option.textContent=label; option.selected=String(value)===String(selected);
      return option;
    }));
    if (items.some(([value])=>String(value)===String(selected))) select.value=String(selected);
  }

  function phaseInfo(result) {
    const type = result.displayLoadType || result.filters?.loadType || phaseSettings.loadType;
    const metric = phaseSettings.metric;
    const adjusted = !!result.filters?.rirAdjusted;
    const rir = adjusted ? t(" Endast individuellt registrerad RIR ingår; reps + RIR används i formeln."," Only individually recorded RIR is included; reps + RIR is used in the formula.") : t(" RIR påverkar inte beräkningen."," RIR does not affect the calculation.");
    if (metric === 'performance') {
      if (type === 'bodyweight' || type === 'assisted') return t("Jämför registrerade reps vid samma belastning. Olika extra vikter eller assistans visas som separata linjer; linjerna är inte ett styrkeindex.","Compares recorded reps at the same load. Different added weights or assistance levels are separate lines, not a strength index.") + rir;
      return t("Prestationsindex = (vikt + 1) × (1 + reps / 30) − 1.","Performance index = (weight + 1) × (1 + reps / 30) − 1.") + rir + t(" Både högre vikt och fler repetitioner höjer indexet. Det är ett jämförelsemått, inte 1RM eller faktiskt lyft vikt. Alla pass visar övningens loggningar tillsammans; välj en passmall för att avgränsa grafen."," A higher weight or more repetitions raises the index. It is a comparison metric, not 1RM or actual weight lifted. All workouts shows logs for the exercise together; select a template to narrow the chart.");
    }
    if (metric === 'e1rm') return t("Uppskattat 1RM (Epley) = vikt × (1 + reps / 30).","Estimated 1RM (Epley) = weight × (1 + reps / 30).") + rir + t(" Endast extern vikt. Det är en uppskattning, inte ett lyftat rekord."," External weight only. This is an estimate, not a recorded lift.");
    if (metric === 'volume') return t("Volym = vikt × reps. Hela passet summerar volymen för alla set som matchar urvalet. Samtliga set visas separat, ett set per linje. Endast jämförbar extern vikt kan ge kg-volym.","Volume = weight × reps. Whole workout sums the volume of every matching set. All sets shows each set as a separate line. Only comparable external weight supports weight volume.");
    if (metric === 'rir') return t("Individuellt registrerad RIR per set. Oregistrerade värden utelämnas; de räknas aldrig som 0.","Individually recorded RIR per set. Missing values are excluded, never treated as 0.");
    if (metric === 'weight') return type==='assisted' ? t("Visar registrerad assistans, inte belastning på kroppen. Mer assistans är inte ett styrkerekord.","Shows recorded assistance, not load on the body. More assistance is not a strength record.") : type==='bodyweight' ? t("Visar den extra vikt du har loggat, inte din kroppsvikt.","Shows the added weight you logged, not your bodyweight.") : t("Visar faktiskt registrerad vikt för valt set. Jämför samma övning och belastningstyp.","Shows the actual recorded weight for the selected set. Compare the same exercise and load type.");
    return t("Visar faktiskt registrerade reps för valt set. Vid olika vikter bör reps jämföras tillsammans med vikt eller ett viktfilter.","Shows the actual recorded reps for the selected set. For different weights, compare reps alongside weight or use a weight filter.");
  }

  function phaseMetricCompat() {
    const type = $('phaseLoadType').value;
    const metric = $('phaseMetric').value;
    const external = type === 'external' || (type==='all' && phaseDisplayResult?.options?.loadTypes?.includes('external'));
    const canAdjust = metric === 'performance' || (external && metric === 'e1rm');
    $('phaseAdjusted').disabled = !canAdjust;
    if (!canAdjust) $('phaseAdjusted').checked = false;
    for (const option of $('phaseMetric').options) if (option.value === 'volume' || option.value === 'e1rm') option.disabled = !external;
    if (!external && ['volume','e1rm'].includes(metric)) {
      $('phaseMetric').value='performance';
      $('phaseAdjusted').disabled=false;
    }
    const bestOption=$('phaseSet').querySelector('option[value=best]');
    if(bestOption)bestOption.textContent=phaseSetLabel('best',$('phaseMetric').value);
    $('phaseFilterCompat').textContent = external
      ? t("Volym och uppskattat 1RM gäller registrerad extern vikt.","Volume and estimated 1RM apply to recorded external weight.")
      : t("Vikt och reps kan visas utan angiven belastningstyp. Uppskattat 1RM och kg-volym kräver registrerad extern vikt.","Weight and reps can be shown without a recorded load type. Estimated 1RM and weight volume require recorded external weight.");
  }

  function phaseFillFilter() {
    if (!phaseResult) return;
    const exercise=selectedExercise(), result=phaseDisplayResult||phaseResult;
    $('phasePeriod').value=phaseSettings.period;
    const bounds=phaseBounds(phaseSettings);
    $('phaseFrom').value=phaseSettings.from || bounds.from || phaseBounds(PHASE_DEFAULTS).from;
    $('phaseTo').value=phaseSettings.to || bounds.to || localDateString();
    $('phaseCustomRange').hidden=phaseSettings.period!=='custom';
    const templates=new Map((result.options?.templates||[]).map(template=>[String(template.id),template.name || t("Tidigare passmall","Previous template")]));
    for(const template of data.templates||[]) if(template.exerciseIds?.includes(exercise.id) && !templates.has(String(template.id))) templates.set(String(template.id),template.name);
    const templateOptions=[['all',t("Alla pass","All workouts")],['none',t("Ingen sparad passmall","No saved template")],...Array.from(templates,([id,name])=>[id,name])];
    if(!templateOptions.some(([id])=>id===phaseSettings.templateId)) templateOptions.push([phaseSettings.templateId,t("Tidigare passmall (ingen data)","Previous template (no data)")]);
    phaseSelect($('phaseTemplate'),templateOptions,phaseSettings.templateId);
    phaseSelect($('phaseSet'),phaseSetOptions(result,phaseSettings.set,phaseSettings.metric),phaseSettings.set);
    const types=(result.options?.loadTypes||[]).filter(type=>PHASE_TYPES[type]);
    const effective=phaseSettings.loadType;
    if(effective!=='all'&&!types.includes(effective))types.push(effective);
    phaseSelect($('phaseLoadType'),[['all',t('Alla belastningstyper','All load types')],...types.map(type=>[type,PHASE_TYPES[type]])],effective);
    $('phaseTypeField').hidden=types.length<2&&effective==='all';
    const weights=new Set((result.options?.weights||[]).filter(Number.isFinite));
    if(Number.isFinite(phaseSettings.weight)) weights.add(phaseSettings.weight);
    phaseSelect($('phaseWeight'),[['',t("Alla vikter","All weights")],...Array.from(weights).sort((a,b)=>a-b).map(w=>[w,phaseFormat(w,' kg',true)])],phaseSettings.weight??'');
    $('phaseMetric').value=phaseSettings.metric;
    $('phaseTrend').value=String(phaseSettings.trend);
    $('phaseAdjusted').checked=phaseSettings.rirAdjusted;
    $('phaseFilterError').textContent='';
    phaseMetricCompat();
  }

  function phaseOpenFilter() {
    const dialog=$('phaseFilterDialog');
    if (!phaseResult || !dialog || dialog.open || document.body.classList.contains('account-required')) return;
    phaseFillFilter();
    dialog.showModal();
    $('phaseFilterTitle').focus({preventScroll:true});
  }

  function phaseCloseFilter(restoreFocus=true) {
    const dialog=$('phaseFilterDialog');
    if (dialog?.open) {
      dialog.close();
      if (restoreFocus && currentView==='exercise' && !document.body.classList.contains('account-required')) $('phaseFilterOpen')?.focus({preventScroll:true});
    }
  }

  // Min/max bucket decimation: retain first/last and local extrema in date
  // order, with a fixed SVG budget. Exact raw data are retained for stats
  // and all point interactions; no interpolation is used.
  function phaseDownsample(points, budget) {
    if(points.length<=budget) return points;
    const buckets=Math.max(1,Math.floor((budget-2)/2)), interior=points.length-2, keep=[points[0]];
    for(let i=0;i<buckets;i++) {
      const start=1+Math.floor(i*interior/buckets), end=1+Math.floor((i+1)*interior/buckets);
      let min=start,max=start;
      for(let j=start+1;j<end;j++) { if(points[j].value<points[min].value) min=j; if(points[j].value>points[max].value) max=j; }
      if(start<end) for(const j of min===max?[min]:[min,max].sort((a,b)=>a-b)) keep.push(points[j]);
    }
    keep.push(points.at(-1)); return keep;
  }

  function phaseChartDomain(series, minStep = 0) {
    let min=Infinity,max=-Infinity,minT=Infinity,maxT=-Infinity;
    for (const line of series) for(const points of [line.points,line.trend||[]]) for(const point of points) {
      if(!Number.isFinite(point.value)) continue;
      min=Math.min(min,point.value); max=Math.max(max,point.value);
      const time=Date.parse(point.date+'T00:00:00Z');
      minT=Math.min(minT,time);maxT=Math.max(maxT,time);
    }
    if(!Number.isFinite(min) || !Number.isFinite(minT)) return null;
    const pad=min===max?Math.max(.5,Math.abs(max)*.08):(max-min)*.12;
    min=Math.max(0,min-pad);max+=pad;
    const step=Math.max(minStep,niceStep((max-min)/4||1));
    const low=Math.max(0,Math.floor(min/step)*step),high=Math.max(low+step,Math.ceil(max/step)*step);
    const ticks=[];for(let value=low; value<=high+step/100 && ticks.length<12;value+=step) ticks.push(value);
    return {min:low,max:high,minT,maxT,ticks};
  }

  function phaseDateAt(points,index) {
    return Date.parse(points[index].date+'T00:00:00Z');
  }

  function phaseNearest(points, time) {
    let low=0,high=points.length-1;
    while(low<high) {const mid=(low+high)>>1;if(phaseDateAt(points,mid)<time) low=mid+1; else high=mid;}
    return low>0 && Math.abs(phaseDateAt(points,low-1)-time)<=Math.abs(phaseDateAt(points,low)-time)?low-1:low;
  }

  function phaseContextPoint(model,lineIndex,index,step) {
    const line=model.series[lineIndex],group=model.groups[model.groupByLine.get(lineIndex)];
    const next=index+step;
    if(next>=0&&next<line.points.length)return {lineIndex,index:next};
    const neighbor=group.indices[group.indices.indexOf(lineIndex)+Math.sign(step)];
    if(neighbor===undefined)return null;
    return {lineIndex:neighbor,index:step<0?model.series[neighbor].points.length-1:0};
  }
  function phaseShiftPoint(step) {
    if(!phaseChartSelection||!phaseChartModel)return;
    const target=phaseContextPoint(phaseChartModel,phaseChartSelection.lineIndex,phaseChartSelection.index,step);
    if(target)phasePickPoint(target.lineIndex,target.index);
  }
  function phaseGroupPoint(model,groupIndex,time) {
    const group=model.groups[groupIndex];let best=null;
    for(const i of group?.indices||[]) {
      const points=model.series[i].points,index=phaseNearest(points,time),distance=Math.abs(phaseDateAt(points,index)-time);
      if(!best||distance<best.distance)best={lineIndex:i,index,distance};
    }
    return best;
  }
  function phasePickPoint(lineIndex,index) {
    const model=phaseChartModel;
    if(!model || !model.series[lineIndex]?.points.length) return;
    const line=model.series[lineIndex];
    index=Math.max(0,Math.min(index,line.points.length-1));
    const point=line.points[index]; phaseChartSelection={lineIndex,index};
    const x=model.x(point),y=model.y(point.value);
    const guide=$('phaseChartGuide'),ring=$('phaseChartRing'),dot=$('phaseChartDot');
    if(guide){guide.setAttribute('x1',x);guide.setAttribute('x2',x);}
    if(ring){ring.setAttribute('cx',x);ring.setAttribute('cy',y);ring.setAttribute('stroke',line.color);}
    if(dot){dot.setAttribute('cx',x);dot.setAttribute('cy',y);dot.setAttribute('fill',line.color);}
    const metric=model.rawMetric||phaseSettings.metric;
    const label=[formatDate(point.date),Number.isFinite(point.setIndex)?'Set '+point.setIndex:null,point.templateName].filter(Boolean).join(' · ');
    const raw=phasePointRaw(point);
    const secondary=Number.isFinite(point.setCount)?t("Summerat över valda arbetsset","Sum across selected working sets"):
      [metric==='performance'&&model.axisLabel!=='reps'?model.axisLabel+' '+phaseMetricValue(point,metric):
        ['e1rm','volume','rir'].includes(metric)?phaseMetricValue(point,metric):null,
        metric!=='rir'&&Number.isFinite(point.rir)?'RIR '+phaseFormat(point.rir):null].filter(Boolean).join(' · ');
    $('phasePointInfo').innerHTML='<small>'+escapeHtml(label)+'</small><strong>'+escapeHtml(raw)+'</strong>'+(secondary?'<span>'+escapeHtml(secondary)+'</span>':'');
    $('phasePointPrev').disabled=!phaseContextPoint(model,lineIndex,index,-1);
    $('phasePointNext').disabled=!phaseContextPoint(model,lineIndex,index,1);
    const list=$('phaseLegend');
    list?.querySelectorAll('[data-phase-line]').forEach(el=>el.setAttribute('aria-pressed',String(Number(el.dataset.phaseLine)===model.groupByLine.get(lineIndex))));
  }

  function phaseRenderChart(result,raw=null,showReset=false) {
    const chart=els.progressionChart, legend=$('phaseLegend');
    const groups=[],groupsByKey=new Map(),groupByLine=new Map();
    const colors=raw?['#c4cbbd','#9eb3bd','#b8a9c2','#c0af95','#a6bcb5','#beabb1']:PHASE_COLORS;
    const series=((raw?raw.series:result.series)||[]).filter(line=>line.points?.length).map((line,i)=>{
      const key=line.contextKey||line.key;
      if(!groupsByKey.has(key)){groupsByKey.set(key,groups.length);groups.push({key,label:line.label,indices:[],color:colors[groups.length%colors.length]});}
      const groupIndex=groupsByKey.get(key),group=groups[groupIndex];group.indices.push(i);groupByLine.set(i,groupIndex);
      return {...line,color:group.color};
    });
    for(const group of groups)group.indices.sort((a,b)=>series[a].points[0].date.localeCompare(series[b].points[0].date));
    const weightMetric=(raw?.metric||phaseSettings.metric)==='weight';
    const domain=phaseChartDomain(series,weightMetric ? 0.01 : 0);
    // Markers are date boundaries, never invented performance points. When
    // a selected date has no later log, still show its position in the full
    // chart within the selected period. The filtered chart needs no boundary.
    const from=result.filters?.from||'',to=result.filters?.to||localDateString();
    const markers=phaseSinceChange?[]:(result.execution?.markers||[]).filter(m=>m.date>=from&&m.date<=to&&m.date<=localDateString());
    const markerByDate=new Map();for(const marker of markers)markerByDate.set(marker.date,marker);
    if(domain)for(const date of markerByDate.keys()){const time=Date.parse(date+'T00:00:00Z');domain.minT=Math.min(domain.minT,time);domain.maxT=Math.max(domain.maxT,time);}
    $('phasePointControls').hidden=!domain;
    legend.replaceChildren();legend.hidden=true;
    phaseChartModel=null; phaseChartSelection=null;
    if(!domain) {
      chart.innerHTML='<div class="phase-chart-empty">'+t('Inga mätpunkter i det valda urvalet. Prova andra filter.','No data points match your selection. Try other filters.')+
        (showReset?'<button type="button" class="ghost phase-raw-reset" id="phaseRawReset">'+t('Återställ filter · hela perioden','Reset filters · all time')+'</button>':'')+'</div>';
      return;
    }
    const width=330,height=160,left=40,right=12,top=10,bottom=24,baseline=height-bottom,plotW=width-left-right,plotH=baseline-top;
    const x=point=>domain.minT===domain.maxT ? left+plotW/2 : left+(Date.parse(point.date+'T00:00:00Z')-domain.minT)/(domain.maxT-domain.minT)*plotW;
    const y=value=>top+(1-(value-domain.min)/(domain.max-domain.min))*plotH;
    phaseChartModel={series,groups,groupByLine,domain,x,y,width,height,left,plotW,plotH,top,rawMetric:raw?.metric||null,axisLabel:raw?(raw.metric==='reps'?'reps':'kg'):result.axisLabel};
    const coordinate=point=>x(point).toFixed(2)+' '+y(point.value).toFixed(2);
    const path=points=>points.map((point,index)=>(index?'L':'M')+coordinate(point)).join(' ');
    const grid=domain.ticks.map(tick=>{
      // The weight axis must distinguish small configured steps without
      // abbreviating 1000+ kg into duplicate "1k" labels. Keep the existing
      // graph gutter; only fit longer precise labels into that space.
      const label=weightMetric?phaseFormat(tick,'',true).replace(/\s/g,''):tick>=1000?phaseFormat(tick/1000,'k'):phaseFormat(tick);
      const fit=weightMetric&&label.length>5?' textLength="32" lengthAdjust="spacingAndGlyphs"':'';
      return '<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y(tick)+'" y2="'+y(tick)+'" stroke="#32392e" stroke-dasharray="3 4"/><text x="'+(left-6)+'" y="'+y(tick)+'" dominant-baseline="middle" text-anchor="end"'+fit+'>'+escapeHtml(label)+'</text>';
    }).join('');
    const dates=domain.minT===domain.maxT?[domain.minT]:[domain.minT,Math.round((domain.minT+domain.maxT)/2),domain.maxT];
    const labelDate=time=>{const d=new Date(time);return UI_LOCALE.startsWith('sv')?d.getUTCDate()+'/'+(d.getUTCMonth()+1)+(domain.maxT-domain.minT>330*86400000?'/'+String(d.getUTCFullYear()).slice(-2):''):new Intl.DateTimeFormat(UI_LOCALE,{day:'numeric',month:'numeric',...(domain.maxT-domain.minT>330*86400000?{year:'2-digit'}:{}),timeZone:'UTC'}).format(d);};
    const labels=dates.map((day,i)=>'<text x="'+(dates.length===1?left+plotW/2:left+i*plotW/2)+'" y="'+(height-8)+'" text-anchor="'+(dates.length===1?'middle':i===0?'start':i===dates.length-1?'end':'middle')+'">'+labelDate(day)+'</text>').join('');
    const budget=Math.max(4,Math.min(220,Math.floor(460/series.length)));
    let drawn='',markerInk='',lastMarkerLabelX=-Infinity;
    for(const [date,marker] of [...markerByDate.entries()].sort((a,b)=>a[0].localeCompare(b[0]))) {
      const px=x({date}),label=labelDate(Date.parse(date+'T00:00:00Z')),nearRight=px>width-right-42;
      const labelX=nearRight?px-5:px+5;
      markerInk+='<line class="phase-execution-marker-line" data-execution-marker-date="'+escapeHtml(date)+'" x1="'+px+'" x2="'+px+'" y1="'+top+'" y2="'+baseline+'"><title>'+escapeHtml(formatDate(date)+' · '+markerTypeLabels[marker.type])+'</title></line>';
      // Close dates can share one visual line label rather than overlap;
      // all marker dates and notes remain in the disclosure.
      if(labelX-lastMarkerLabelX>=44){markerInk+='<text class="phase-execution-marker-date" x="'+labelX+'" y="'+(top+9)+'" text-anchor="'+(nearRight?'end':'start')+'">'+escapeHtml(label)+'</text>';lastMarkerLabelX=labelX;}
    }
    for(const line of series) {
      const points=phaseDownsample(line.points,budget);
      if(!raw && groups.length===1 && series.length===1 && points.length>1) drawn+='<path d="'+path(points)+' L'+x(points.at(-1))+' '+baseline+' L'+x(points[0])+' '+baseline+' Z" fill="url(#phaseChartArea)"/>';
      drawn+='<path data-execution-segment="'+escapeHtml(line.executionSegment||'')+'"'+(raw?' data-raw-observation="true" stroke-dasharray="4 4"':'')+' d="'+path(points)+'" stroke="'+line.color+'" stroke-width="'+(groups.length===1?'2.6':'1.8')+'" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
      const showDots=points.length<=50 && groups.length<=5;
      for(const point of showDots?points:(points.length===1?points:[])) drawn+='<circle cx="'+x(point)+'" cy="'+y(point.value)+'" r="2.8" fill="#141713" stroke="'+line.color+'" stroke-width="1.6"/>';
      if(line.trend?.length) drawn+='<path d="'+path(phaseDownsample(line.trend,budget))+'" stroke="'+line.color+'" stroke-width="1.7" stroke-opacity=".63" stroke-dasharray="5 5" fill="none"/>';
    }
    chart.innerHTML='<svg id="phaseChartSvg" viewBox="0 0 '+width+' '+height+'" tabindex="0" role="group" aria-label="'+(raw?t('Graf över loggade råvärden. Använd piltangenter för att byta mätpunkt eller serie.','Chart of recorded observations. Use the arrow keys to navigate points or series.'):t('Progressionsgraf. Använd piltangenter för att byta mätpunkt eller serie.','Progression chart. Use the arrow keys to navigate points or series.'))+'" class="phase-graph"><defs><linearGradient id="phaseChartArea" x2="0" y2="1"><stop stop-color="#b7ef45" stop-opacity=".18"/><stop offset="1" stop-color="#b7ef45" stop-opacity="0"/></linearGradient></defs>'+grid+labels+markerInk+drawn+'<line id="phaseChartGuide" x1="0" x2="0" y1="'+top+'" y2="'+baseline+'" stroke="#b5bdac" stroke-opacity=".6" stroke-dasharray="3 4"/><circle id="phaseChartRing" r="6" fill="#151713" stroke="#b7ef45" stroke-width="2"/><circle id="phaseChartDot" r="3" fill="#b7ef45"/></svg>';
    if(groups.length>1) for(const [i,line] of groups.entries()) {
      const button=document.createElement('button');button.type='button';button.className='phase-legend-item';button.dataset.phaseLine=String(i);button.setAttribute('aria-pressed','false');
      const swatch=document.createElement('span');swatch.style.backgroundColor=line.color;swatch.className='phase-line-swatch';button.append(swatch,document.createTextNode(line.label));legend.appendChild(button);
    }
    if(series.some(line=>line.trend?.length)) {
      const item=document.createElement('span');item.className='phase-legend-item';item.innerHTML='<span class="phase-trend-swatch"></span>'+t('Snitt','Average')+' · '+phaseSettings.trend+t(' pass',' workouts');legend.appendChild(item);
    }
    legend.hidden=!legend.childElementCount;
    const svg=$('phaseChartSvg');
    const pickFromEvent=event=>{
      const rect=svg.getBoundingClientRect();
      if(!rect.width || !rect.height) return;
      const xx=Math.max(left,Math.min(left+plotW,(event.clientX-rect.left)/rect.width*width));
      const yy=(event.clientY-rect.top)/rect.height*height;
      const time=domain.minT+(xx-left)/plotW*(domain.maxT-domain.minT);
      let best=null;
      for(let i=0;i<series.length;i++) {
        const points=series[i].points;
        const index=phaseNearest(points,time),point=points[index];
        const distance=(x(point)-xx)**2+(series.length>1?(y(point.value)-yy)**2:0);
        if(!best||distance<best.distance)best={i,index,distance};
      }
      if(best) phasePickPoint(best.i,best.index);
    };
    svg.addEventListener('pointerdown',event=>{phasePointer={id:event.pointerId,x:event.clientX,y:event.clientY};pickFromEvent(event);});
    svg.addEventListener('pointermove',event=>{if(phasePointer?.id===event.pointerId && Math.abs(event.clientX-phasePointer.x)>=Math.abs(event.clientY-phasePointer.y))pickFromEvent(event);});
    for(const type of ['pointerup','pointercancel','pointerleave'])svg.addEventListener(type,()=>{phasePointer=null;});
    svg.addEventListener('keydown',event=>{
      if(!phaseChartSelection)return;
      const {lineIndex,index}=phaseChartSelection;
      if(event.key==='ArrowLeft'||event.key==='ArrowRight') {event.preventDefault();phaseShiftPoint(event.key==='ArrowLeft'?-1:1);}
      if(event.key==='ArrowUp'||event.key==='ArrowDown'){event.preventDefault();const next=(groupByLine.get(lineIndex)+(event.key==='ArrowUp'?-1:1)+groups.length)%groups.length;const target=phaseGroupPoint(phaseChartModel,next,phaseDateAt(series[lineIndex].points,index));if(target)phasePickPoint(target.lineIndex,target.index);}
      if(event.key==='Home'||event.key==='End'){event.preventDefault();const group=groups[groupByLine.get(lineIndex)],target=event.key==='Home'?group.indices[0]:group.indices.at(-1);phasePickPoint(target,event.key==='Home'?0:series[target].points.length-1);}
    });
    let selected=0;
    for(let i=1;i<series.length;i++) if(series[i].points.at(-1).date>series[selected].points.at(-1).date)selected=i;
    phasePickPoint(selected,series[selected].points.length-1);
  }

  function phaseStatRow(label,value,extra='') {
    return '<div class="phase-stat-row"><span>'+escapeHtml(label)+'</span><div><strong>'+escapeHtml(value)+'</strong>'+(extra?'<small>'+escapeHtml(extra)+'</small>':'')+'</div></div>';
  }

  function phaseComparisonText(first,last) {
    if(!first||!last||first.date===last.date) return ['–',''];
    if(![first.weight,last.weight,first.reps,last.reps].every(Number.isFinite)) return ['–',''];
    return [phaseSigned(last.weight-first.weight,' kg')+' · '+phaseSigned(last.reps-first.reps,' reps'),phasePointRaw(first)+' → '+phasePointRaw(last)];
  }

  function phaseRenderStats(result) {
    if(!$('phaseStats').open)return;
    const stats=result.stats||{}, changes=stats.changesBySeries||[];
    const tile=(label,value)=>'<div class="phase-stat-tile"><small>'+label+'</small><strong>'+escapeHtml(String(value))+'</strong></div>';
    const [change,actual]=phaseComparisonText(stats.first,stats.last);
    const scopeNote=result.execution?.activeSegment?'<p class="phase-muted">'+escapeHtml(t('Jämförelser, snitt och rekord avser samma utförande från ','Comparisons, averages and records use the same execution from ')+formatDate(result.execution.activeSegment)+'.')+'</p>':'';
    const summary='<div class="phase-stat-grid">'+tile(t("Träningstillfällen","Workouts"),stats.periodWorkouts??0)+tile(t("Arbetsset i perioden","Working sets in period"),stats.periodSets??0)+tile(t("Set i analysen","Sets in analysis"),stats.analysisSets??0)+tile(t("Snittvikt · urval","Avg. weight · selection"),phaseFormat(stats.avgWeight,' kg'))+tile(t("Snittreps · urval","Avg. reps · selection"),phaseFormat(stats.avgReps))+tile(t("Snitt-RIR","Avg. RIR"),phaseFormat(stats.avgRir))+'</div>';
    const setRows=t("<label class=\"phase-inline-select\"><span>Set att analysera</span><select id=\"phaseStatsSet\" aria-label=\"Set att analysera\"></select></label><p class=\"phase-muted phase-set-explainer\">Period, passmall och belastningstyp styr vilka pass som ingår. Set 1 väljer första setet i varje pass; Samtliga visar alla set. Urvalet ändrar inte sparade pass.</p>","<label class=\"phase-inline-select\"><span>Sets to analyse</span><select id=\"phaseStatsSet\" aria-label=\"Sets to analyse\"></select></label><p class=\"phase-muted phase-set-explainer\">Period, template and load type determine which workouts are included. Set 1 selects the first set of each workout; All sets shows every set. Selection does not change saved workouts.</p>");
    let comparisons=phaseStatRow(t("Förändring vikt och reps","Change in weight and reps"),change,actual)+phaseStatRow(t("Förändring uppskattat 1RM","Change in estimated 1RM")+(stats.e1rmAdjusted?' · RIR':''),phaseSigned(stats.e1rmChangePct,' %'));
    if(changes.length>1) {
      comparisons='<details class="phase-stat-subdetails"><summary>'+t('Förändring per serie','Change by series')+' ('+changes.length+')</summary><div id="phaseSeriesChanges"></div><button id="phaseSeriesMore" type="button" class="ghost phase-small-more" hidden>'+t('Äldre serier','Older series')+'</button></details>';
    }
    const pr=stats.pr||{}, categories=result.records?.categories||[];
    const prRows=t("<label class=\"phase-inline-select\"><span>Rekordtyp</span><select id=\"phasePrCategory\" aria-label=\"Rekordtyp\"></select></label>","<label class=\"phase-inline-select\"><span>Record type</span><select id=\"phasePrCategory\" aria-label=\"Record type\"></select></label>")+phaseStatRow(t("Senaste PR","Latest PR"),pr.daysSince==null?'–':pr.daysSince+(pr.daysSince===1?t(" dag sedan"," day ago"):t(" dagar sedan"," days ago")),pr.lastDate?formatDate(pr.lastDate):'')+phaseStatRow(t("Snittid mellan PR","Avg. time between PRs"),phaseFormat(pr.avgDays,t(" dagar"," days")))+phaseStatRow(t("Antal nya PR i perioden","New PRs in period"),String(pr.count??0));
    $('phaseStatsBody').innerHTML=scopeNote+summary+'<p class="phase-muted phase-stats-count">'+(stats.analysisWorkouts??0)+t(' pass i analysen · RIR angiven för ',' workouts in analysis · RIR recorded for ')+(stats.rirCount??0)+t(' analyserade set.</p>',' analysed sets.</p>')+setRows+comparisons+prRows;
    phaseSelect($('phaseStatsSet'),phaseSetOptions(phaseDisplayResult||result,phaseSettings.set),phaseSettings.set);
    phaseSelect($('phasePrCategory'),categories.map(c=>[c.key,c.label]),pr.category||phaseSettings.prCategory);
    if(changes.length>1) {
      let page=0;
      const render=()=>{
        $('phaseSeriesChanges').innerHTML=changes.slice(page*15,page*15+15).map(c=>{const [v,detail]=phaseComparisonText(c.first,c.last);return phaseStatRow(c.label,v,detail+(c.e1rmChangePct==null?'':' · 1RM '+phaseSigned(c.e1rmChangePct,' %')));}).join('');
        $('phaseSeriesMore').hidden=changes.length<=15;
        $('phaseSeriesMore').textContent=(page+1)*15<changes.length?t("Fler serier","More series"):t("Visa första","Show first");
      };
      $('phaseSeriesMore').addEventListener('click',()=>{page=(page+1)%Math.ceil(changes.length/15);render();});
      render();
    }
  }

  function phaseRecordValue(category,point) {
    if(!point)return '–';
    const key=category.key;
    if(key==='repsAtWeight') return phaseFormat(point.reps??point.value,' reps');
    if(key==='volume') return phaseFormat(point.value,' kg × reps');
    if(key==='e1rm') return phaseFormat(point.value,' kg (est.)');
    if(key.startsWith('rep:') || key==='weight') return phaseFormat(point.weight??point.value,' kg',true);
    return phaseFormat(point.value);
  }

  function phaseRecordRow(category) {
    const record=category.record;
    // The main actual-weight record shows the set that achieved it, not
    // just the weight alone; per-rep rows already specify the rep count.
    const value=category.key==='weight'&&record?phasePointRaw(record):phaseRecordValue(category,record);
    return '<details class="phase-record-row" data-phase-record="'+escapeHtml(category.key)+'"><summary><span class="phase-record-label">'+escapeHtml(category.label)+(category.key==='e1rm'?t("<small>Uppskattat · Epley</small>","<small>Estimated · Epley</small>"):'')+'</span><span class="phase-record-value"><strong>'+escapeHtml(value)+'</strong><small>'+escapeHtml(record?.date?formatDate(record.date):'–')+'</small></span><span class="phase-record-chevron" aria-hidden="true">'+analysisDisclosureChevron+'</span></summary><div class="phase-record-history"></div></details>';
  }

  function phaseRecordHistory(details,category) {
    const host=details.querySelector('.phase-record-history'),events=(category.history||category.events||[]).slice().reverse();
    const n=events.length,pages=Math.max(1,Math.ceil(n/15)),page=Math.min(pages-1,phaseRecordPages.get(category.key)||0);
    // Frequency remains accessible in the unchanged Statistics / Record type
    // selector. Keep this history focused on the actual recorded milestones.
    let html='<p class="phase-muted">'+(category.count??n)+t(' nya rekord i perioden',' new records in period')+'</p>';
    html+=events.slice(page*15,page*15+15).map(point=>{
      const actual=Number.isFinite(point.weight)&&Number.isFinite(point.reps),value=actual&&category.key==='weight'?phasePointRaw(point):phaseRecordValue(category,point);
      return phaseStatRow(formatDate(point.date)+(point.baseline?t(" · Första notering"," · First entry"):''),value,actual&&category.key==='e1rm'?phasePointRaw(point):'');
    }).join('') || t("<p class=\"phase-muted\">Inga nya rekord under perioden. Första noteringen är utgångsvärdet.</p>","<p class=\"phase-muted\">No new records during this period. The first entry is the baseline.</p>");
    if(pages>1)html+='<div class="phase-record-nav"><button type="button" class="ghost" data-pr-page="-1" '+(!page?'disabled':'')+'>'+t('Nyare','Newer')+'</button><small>'+(page+1)+' / '+pages+'</small><button type="button" class="ghost" data-pr-page="1" '+(page+1>=pages?'disabled':'')+'>'+t('Äldre','Older')+'</button></div>';
    host.innerHTML=html;
  }

  function phaseRenderRecords(result) {
    if(!$('phaseRecords').open)return;
    const record=result.records||{},categories=(record.categories||[]).filter(c=>c.record);
    const actual=categories.filter(c=>c.key==='weight'||c.key==='repsAtWeight');
    const extra=categories.filter(c=>!c.key.startsWith('rep:')&&!actual.includes(c));
    const reps=categories.filter(c=>c.key.startsWith('rep:')).sort((a,b)=>Number(a.key.slice(4))-Number(b.key.slice(4)));
    // Keep 5/6/8 when actually recorded; otherwise surface useful recorded
    // rep counts instead of empty cards. Every other count remains reachable.
    const primary=[5,6,8].map(n=>reps.find(c=>c.key==='rep:'+n)).filter(Boolean);
    const recent=reps.filter(c=>!primary.includes(c)).sort((a,b)=>b.record.date.localeCompare(a.record.date)||Number(a.key.slice(4))-Number(b.key.slice(4)));
    primary.push(...recent.slice(0,Math.max(0,3-primary.length)));
    primary.sort((a,b)=>Number(a.key.slice(4))-Number(b.key.slice(4)));
    const remaining=reps.filter(c=>!primary.includes(c));
    const pages=Math.max(1,Math.ceil(remaining.length/15));phaseRepPage=Math.min(phaseRepPage,pages-1);
    const host=$('phaseRecordsBody'),open=new Set([...host.querySelectorAll('[data-phase-record][open]')].map(el=>el.dataset.phaseRecord));
    const extraOpen=host.querySelector('#phaseExtraRecords')?.open===true;
    const moreOpen=host.dataset.moreReps==='true';
    const valueLabel=record.loadType==='assisted'?t('Lägsta assistans','Lowest assistance'):record.loadType==='bodyweight'?t('Extra vikt','Added weight'):t('Vikt','Weight');
    host.innerHTML='<p class="phase-muted">'+escapeHtml(result.execution?.activeSegment?t('Rekord för utförandet från ','Records for the execution from ')+formatDate(result.execution.activeSegment)+t(' till vald periods slut.',' through the selected period end.'):t('Rekord fram till vald periods slut, med aktiva filter.','Records through the selected period end, using active filters.'))+'</p>'+
      (actual.length?'<div class="phase-record-actual">'+actual.map(phaseRecordRow).join('')+'</div>':t("<p class=\"phase-muted\">Inga jämförbara rekord i urvalet.</p>","<p class=\"phase-muted\">No comparable records in this selection.</p>"))+
      (primary.length?'<h4>'+t('Rekord per repsantal','Records by rep count')+'</h4><div class="phase-rep-table"><div class="phase-rep-head"><span>Reps</span><span>'+escapeHtml(valueLabel)+'</span><span></span></div>'+primary.map(phaseRecordRow).join('')+'</div>':'')+
      (remaining.length?'<details id="phaseMoreRepRecords"'+(moreOpen?' open':'')+'><summary class="exercise-analysis-more">'+t('Fler repsantal','More rep counts')+' ('+remaining.length+')'+analysisDisclosureChevron+'</summary><div id="phaseRepPage" class="phase-rep-table">'+remaining.slice(phaseRepPage*15,phaseRepPage*15+15).map(phaseRecordRow).join('')+'</div>'+(pages>1?'<div class="phase-record-nav"><button type="button" class="ghost" id="phaseRepPrev" '+(!phaseRepPage?'disabled':'')+'>'+t('Förra','Previous')+'</button><small>'+(phaseRepPage+1)+' / '+pages+'</small><button type="button" class="ghost" id="phaseRepNext" '+(phaseRepPage+1>=pages?'disabled':'')+'>'+t('Nästa','Next')+'</button></div>':'')+'</details>':'')+
      (extra.length?'<details id="phaseExtraRecords"'+(extraOpen?' open':'')+'><summary class="exercise-analysis-more">'+t('Fler rekord','More records')+' ('+extra.length+')'+analysisDisclosureChevron+'</summary>'+extra.map(phaseRecordRow).join('')+'</details>':'');
    const byKey=new Map(categories.map(c=>[c.key,c]));
    for(const detail of host.querySelectorAll('[data-phase-record]')){
      const category=byKey.get(detail.dataset.phaseRecord);
      if(open.has(category.key)){detail.open=true;phaseRecordHistory(detail,category);}
      detail.addEventListener('toggle',()=>{if(detail.open)phaseRecordHistory(detail,category);else detail.querySelector('.phase-record-history').replaceChildren();});
      detail.addEventListener('click',event=>{const button=event.target.closest('[data-pr-page]');if(!button)return;phaseRecordPages.set(category.key,Math.max(0,(phaseRecordPages.get(category.key)||0)+Number(button.dataset.prPage)));phaseRecordHistory(detail,category);});
    }
    $('phaseMoreRepRecords')?.addEventListener('toggle',event=>{host.dataset.moreReps=String(event.target.open);});
    $('phaseRepPrev')?.addEventListener('click',()=>{phaseRepPage--;phaseRenderRecords(result);});
    $('phaseRepNext')?.addEventListener('click',()=>{phaseRepPage++;phaseRenderRecords(result);});
  }

  function phaseCoverageEndpoint(point,position,result,fullDate) {
    const metric=result.filters.metric,aggregate=Number.isFinite(point.setCount);
    const date=fullDate?formatDate(point.date):formatShortDate(point.date);
    const label=date+' · '+(aggregate?point.setCount+t(' set',point.setCount===1?' set':' sets'):'Set '+point.setIndex);
    const loadSuffix=point.loadType==='assisted'?t(' assistans',' assistance'):point.loadType==='bodyweight'?t(' extra vikt',' added weight'):'';
    const value=aggregate?phaseMetricValue(point,metric):phaseFormat(point.weight,' kg',true)+loadSuffix+' × '+phaseFormat(point.reps);
    // Keep actual logged sets separate from derived metrics. For whole-workout
    // volume the engine returns an aggregate, not a fictional single set.
    let context='';
    if(!aggregate){
      if(metric==='e1rm')context=t('Uppskattat 1RM','Estimated 1RM')+': '+phaseMetricValue(point,metric);
      else if(metric==='performance')context=(result.axisLabel!=='reps'?result.axisLabel:result.filters.rirAdjusted?t('Reps + RIR','Reps + RIR'):t('Reps vid samma belastning','Reps at the same load'))+': '+phaseMetricValue(point,metric);
      else if(metric==='volume')context=phaseMetricValue(point,metric);
      else if(metric==='rir')context=formatRir(point.rir);
      if(result.filters.rirAdjusted&&normalizeRir(point.rir)!==null)context+=(context?' · ':'')+formatRir(point.rir);
    }
    return '<div class="phase-coverage-endpoint" data-endpoint="'+position+'"><span>'+escapeHtml(label)+'</span><b class="phase-coverage-value">'+escapeHtml(value)+'</b>'+(context?'<small class="phase-coverage-metric">'+escapeHtml(context)+'</small>':'')+'</div>';
  }

  function phaseCoverageComparison(result,lines,primary,first,last,changeText,negative) {
    const segment=result.execution?.activeSegment||'';
    // Do not infer the headline from the broader graph/statistics scope.
    // These are the exact series and endpoint objects selected above the chart.
    if(!primary||!first||!last){
      const empty=segment?t('Ingen förändring att visa sedan ','No change to show since ')+formatShortDate(segment)+'.':t('Inga jämförbara mätpunkter i urvalet.','No comparable data points in the selection.');
      return '<p class="phase-coverage-note phase-coverage-empty">'+escapeHtml(empty+(segment&&lines.length?t(' Tidigare utföranden finns kvar i grafen.',' Earlier executions remain in the chart.') : ''))+'</p>';
    }
    const hasChange=primary.points.length>1;
    const workoutCount=new Set(primary.points.map(point=>point.workoutId)).size;
    const templateFilter=result.filters.templateId;
    const template=templateFilter==='all'?t('Alla pass','All workouts'):templateFilter==='none'?t('Utan mall','No template'):(result.options?.templates||[]).find(item=>item.id===templateFilter)?.name||last.templateName||templateFilter;
    const fullDate=first.date.slice(0,4)!==last.date.slice(0,4);
    const title=(hasChange?t('Förändring','Change'):t('Mätpunkt','Data point'))+(template?' · '+template:'');
    let scope=workoutCount+t(' pass',workoutCount===1?' workout':' workouts');
    if(segment)scope+=t(' sedan ',' since ')+((fullDate||segment.slice(0,4)!==first.date.slice(0,4))?formatDate(segment):formatShortDate(segment));
    if(typeof result.filters.set==='number'||result.filters.set==='all')scope+=' · Set '+first.setIndex;
    if(result.filters.metric==='volume'&&result.filters.weight!==null)scope+=' · '+phaseFormat(result.filters.weight,' kg',true);
    // A series may contain multiple entries on a date. Count real workout
    // IDs, not days or points; never imply that two sets are two workouts.
    if(primary.points.length!==workoutCount)scope+=' · '+primary.points.length+t(' mätpunkter',' data points');
    return '<div class="phase-coverage-detail"><span class="phase-coverage-title">'+escapeHtml(title)+'</span>'+(hasChange?'<strong class="phase-coverage-delta'+(negative?' phase-change-negative':'')+'">'+escapeHtml(changeText)+'</strong>':'')+
      '<small class="phase-coverage-scope">'+escapeHtml(scope)+'</small>'+
      phaseCoverageEndpoint(first,'first',result,fullDate)+
      (hasChange?phaseCoverageEndpoint(last,'last',result,fullDate):'<small class="phase-coverage-empty">'+t('Ytterligare en jämförbar mätpunkt behövs.','One more comparable data point is needed.')+'</small>')+
      '</div>';
  }

  function phaseRenderCoverage(result,lines,primary,first,last,changeText,negative,raw=null) {
    const coverage=result.coverage||{}, excluded=coverage.excludedWorkouts||[];
    const total=coverage.totalWorkouts??0, comparable=coverage.comparableWorkouts??0;
    const shown=raw?raw.workoutCount:comparable;
    $('phaseCoverage').textContent=raw?t(shown+' loggade pass i grafen',shown+(shown===1?' recorded workout':' recorded workouts')+' in chart'):
      shown===total?t(shown+' pass i grafen',shown+(shown===1?' workout':' workouts')+' in chart'):
      t(shown+' av '+total+' pass i grafen',shown+' of '+total+' workouts in chart');
    $('phaseCoverageContext').textContent='';
    const host=$('phaseCoverageBody');
    const count=excluded.length, limit=15,segments=result.execution?.segmentCount||0;
    const graph=t('Graf: '+comparable+' av '+total+' pass','Chart: '+comparable+' of '+total+' workouts')+(segments>1?t(' · '+segments+' utföranden',' · '+segments+' executions'):'');
    // comparableSets is the pool of metric-valid sets; eligibleSets is the
    // engine's existing count of selected sets (including aggregate inputs).
    // Choosing Best set does not classify the remaining usable sets as exclusions.
    const eligible=coverage.comparableSets??0,selected=coverage.eligibleSets??0;
    const selection=selected&&eligible>selected?t(selected+' av '+eligible+' möjliga set valda',selected+' of '+eligible+' eligible sets selected'):
      selected&&(result.filters.set!=='best'||result.filters.metric==='volume')?t(selected+' valda set',selected+(selected===1?' selected set':' selected sets')):'';
    const disclosure=raw?'<div class="phase-coverage-comparison"><p class="phase-coverage-note phase-coverage-graph">'+escapeHtml(t('Rådata: '+raw.workoutCount+' pass · '+raw.totalPoints+' loggade set','Raw data: '+raw.workoutCount+' workouts · '+raw.totalPoints+' logged sets'))+'</p>'+
      (raw.unknownCount?'<p class="phase-coverage-note">'+escapeHtml(t(raw.unknownCount+' pass saknar registrerad belastningstyp.',raw.unknownCount+(raw.unknownCount===1?' workout has':' workouts have')+' no recorded load type.'))+'</p>':'')+
      '<p class="phase-coverage-note">'+escapeHtml(t('Jämförelseunderlag: '+comparable+' av '+total+' pass. Rågrafen beräknar inte förändring, statistik eller rekord.','Comparison data: '+comparable+' of '+total+' workouts. The raw chart does not calculate change, statistics or records.'))+'</p></div>':
      '<div class="phase-coverage-comparison"><p class="phase-coverage-note phase-coverage-graph">'+escapeHtml(graph)+'</p>'+
      (phaseResult?.coverage?.comparableWorkouts!==comparable?'<p class="phase-coverage-note">'+t('Statistik och rekord har ett striktare jämförelseunderlag än grafen.','Statistics and records use stricter comparison criteria than the chart.')+'</p>':'')+
      (selection?'<p class="phase-coverage-note phase-coverage-selection">'+escapeHtml(selection+' ('+phaseSetLabel(result.filters.set,result.filters.metric)+')')+'</p>':'')+
      phaseCoverageComparison(result,lines,primary,first,last,changeText,negative)+'</div>';
    const renderRows=(visible=limit)=>{
      host.innerHTML=disclosure+(count?'<p class="phase-coverage-heading">'+escapeHtml(raw?t(count+' loggning'+(count===1?'':'ar')+' utanför jämförelsen',count+' log'+(count===1?'':'s')+' excluded from comparison'):t(count+' loggning'+(count===1?'':'ar')+' utanför grafen',count+' log'+(count===1?'':'s')+' excluded from chart'))+'</p>':'')+
        excluded.slice(0,visible).map(w=>{
          const sets=(w.sets||[]).map((set,index)=>{
            const context=['Set '+(set.setIndex??index+1),normalizeRir(set.rir)!==null?formatRir(set.rir):'',normalizeRestSeconds(set.restSeconds)!==null?t('Vila ','Rest ')+set.restSeconds+' s':''].filter(Boolean).join(' · ');
            return '<span class="phase-coverage-set"><strong>'+escapeHtml(setProgressRaw(set,w.loadType))+'</strong><small>'+escapeHtml(context)+'</small></span>';
          }).join('');
          return '<div class="phase-coverage-entry"><span><strong>'+escapeHtml(formatShortDate(w.date))+'</strong><small>'+escapeHtml(comparisonReasonText(w.reason==='missing-metric'&&result.filters.metric==='rir'?'missing-rir':w.reason))+'</small>'+(w.templateName?'<small>'+escapeHtml(w.templateName)+'</small>':'')+'</span><span class="phase-coverage-sets">'+sets+'</span></div>';
        }).join('')+
        (count>visible?'<button type="button" class="ghost phase-coverage-more">'+t('Visa fler','Show more')+'</button>':'')+
        (count?'<p class="phase-coverage-note">'+t('Finns kvar i Historik. Ingen automatisk jämförelse av dessa loggningar.','Still available in History. These logs are not automatically compared.')+'</p>':'')+
        (coverage.excludedRir?'<p class="phase-coverage-note">'+escapeHtml(coverage.excludedRir+t(' set utan individuellt registrerad RIR utelämnade.',' sets excluded for missing individually recorded RIR.'))+'</p>':'')+
        (coverage.excludedLoad?'<p class="phase-coverage-note">'+escapeHtml(coverage.excludedLoad+t(' set utelämnade; mätvärdet kräver extern vikt.',' sets excluded; this metric requires external weight.'))+'</p>':'')+
        (coverage.excludedMetric?'<p class="phase-coverage-note">'+escapeHtml(coverage.excludedMetric+(result.filters.metric==='rir'?t(' set utan individuellt registrerad RIR utelämnade.',' sets excluded for missing individually recorded RIR.'):t(' set utan jämförbart mätvärde utelämnade.',' sets without comparable values excluded.')))+'</p>':'')+
        (!raw&&phaseSettings.trend>0&&!lines.some(line=>line.trend?.length)?'<p class="phase-coverage-note">'+escapeHtml(t('Trendlinjen kräver minst ','Trend line requires at least ')+phaseSettings.trend+t(' jämförbara pass i en serie.',' comparable workouts in a series.'))+'</p>':'')+
        ((raw?.series||lines).some((line,_,drawing)=>line.points.length>Math.max(4,Math.min(220,Math.floor(460/drawing.length))))?'<p class="phase-coverage-note">'+(raw?t('Grafen förenklas visuellt; alla loggade mätpunkter är tillgängliga.','The chart is visually downsampled; all recorded data points remain available.'):t('Grafen förenklas visuellt; statistik och mätpunkter använder all data.','The chart is visually downsampled; statistics and data points use all data.'))+'</p>':'');
      host.querySelector('.phase-coverage-more')?.addEventListener('click',()=>renderRows(visible+limit));
    };
    renderRows();
  }

  function phaseRawView(result,exercise,workouts,now) {
    const lines=(result.series||[]).filter(line=>line.points?.length);
    const metric=result.filters.metric==='reps'?'reps':'weight';
    const observations=!lines.length?globalThis.GymloggAnalysis.progressionChart({exercise,workouts,filters:{...result.filters,metric,rirAdjusted:false,trend:0},now}):null;
    const raw=observations?{...observations,metric}:null;
    // Only an explicit alternative view may substitute another metric;
    // default performance already includes logs without optional metadata.
    const canToggle=!!raw?.totalPoints;
    if(!canToggle)phaseRawRequested=false;
    const chosen=canToggle&&phaseRawRequested?raw:null;
    const toggle=$('phaseRawToggle');
    toggle.hidden=!canToggle;
    toggle.setAttribute('aria-pressed',String(!!chosen&&canToggle));
    toggle.textContent=chosen?(lines.length?t('Visa jämförbar graf','Show comparable chart'):t('Visa analys','Show analysis')):raw?.metric==='reps'?t('Visa loggade reps','Show logged reps'):t('Visa loggad vikt','Show logged weight');
    return {raw:chosen,showReset:!lines.length&&!chosen};
  }

  function phaseRenderRawHeading(raw) {
    const latest=(raw.series||[]).reduce((point,line)=>{
      const last=line.points?.at(-1);return last&&(!point||last.date>point.date)?last:point;
    },null);
    $('phaseMetricLabel').textContent=raw.metric==='reps'?t('Loggade reps · rådata','Logged reps · raw data'):t('Loggad vikt · rådata','Logged weight · raw data');
    $('phaseAxisLabel').textContent=raw.metric==='reps'?'reps':'kg';
    $('phaseSetLabel').textContent=phaseSetLabel(phaseSettings.set,raw.metric);
    $('phaseLatest').textContent=latest?phasePointRaw(latest):'–';
    $('phaseCompare').textContent=latest?t('Senast loggat ','Last recorded ')+formatShortDate(latest.date)+' · Set '+latest.setIndex:'';
    $('phaseChange').textContent='';$('phaseChange').className='';
    $('phaseFormula').textContent=t('Visar registrerade värden när det valda mätvärdet saknas, utan att beräkna förändring. Passmallar avgränsas med filtret; registrerade utförandeändringar hålls åtskilda.','Shows recorded values when the selected metric is unavailable, without calculating change. The template filter narrows the chart; recorded execution changes stay separate.');
  }

  function phaseRenderAnalysis() {
    const exercise=selectedExercise();
    if(!exercise||!globalThis.GymloggAnalysis)return;
    const workouts=exerciseWorkouts(exercise.id);
    const now=localDateString(), bounds=phaseBounds(phaseSettings,now);analysisFilterDate=now;
    phaseRenderMarkerControls(exercise);
    const executionSince=phaseSinceChange?newestExecutionMarker(exercise,now)?.date||null:null;
    const input=()=>({exercise,workouts,filters:{...bounds,executionSince,templateId:phaseSettings.templateId,set:phaseSettings.set,metric:phaseSettings.metric,weight:phaseSettings.weight,trend:phaseSettings.trend,rirAdjusted:phaseSettings.rirAdjusted,loadType:phaseSettings.loadType,prCategory:phaseSettings.prCategory},now});
    // The chart follows the selected exercise, with optional metadata only
    // restricting it by explicit filter or actual incompatible load context.
    // Statistics and records continue to use their existing stricter engine.
    const result=globalThis.GymloggAnalysis.progressionChart(input());
    phaseDisplayResult=result;
    const strictInput=input();
    if(phaseSettings.loadType==='all')strictInput.filters.loadType=result.displayLoadType;
    phaseResult=globalThis.GymloggAnalysis.buildAnalysis(strictInput);
    if(phaseResult.stats?.pr?.category)phaseSettings.prCategory=phaseResult.stats.pr.category;
    renderIndividualSetProgress(exercise);
    $('phaseMetricLabel').textContent=result.metricLabel||t("Vikt + reps","Weight + reps");
    $('phaseSetLabel').textContent=phaseSetLabel(phaseSettings.set);
    $('phaseAxisLabel').textContent=result.axisLabel||t("Prestationsindex","Performance index");
    $('phaseFormula').textContent=phaseInfo(result);
    const lines=(result.series||[]).filter(s=>s.points?.length);
    const activeLines=lines.filter(line=>(line.executionSegment||'')===(result.execution?.activeSegment||''));
    const primary=activeLines.reduce((a,b)=>!a||b.points.at(-1).date>a.points.at(-1).date?b:a,null);
    const first=primary?.points[0],last=primary?.points.at(-1);
    $('phaseLatest').textContent=last?(phaseSettings.metric==='performance'?phasePointRaw(last):phaseMetricValue(last)):'–';
    $('phaseCompare').textContent=first&&last ? (primary.points.length>1?t("Från ","From ")+phasePointRaw(first)+' · '+formatShortDate(first.date):formatShortDate(last.date))+(new Set(activeLines.map(line=>line.contextKey||line.key)).size>1?' · '+primary.label:'') : result.execution?.activeSegment?t('Inga jämförbara resultat sedan förändringen','No comparable results since the change'):t("Inga resultat i perioden","No results in the period");
    const change=first&&last&&primary.points.length>1?last.value-first.value:null;
    const isIndex=phaseSettings.metric==='performance' || phaseSettings.metric==='e1rm';
    $('phaseChange').textContent=change===null?'':isIndex && first.value>0 ? phaseSigned(change/first.value*100,' %') : phaseSigned(change,phaseSettings.metric==='weight'?' kg':phaseSettings.metric==='reps'?' reps':phaseSettings.metric==='volume'?' kg × reps':phaseSettings.metric==='rir'?' RIR':'');
    // Signed change is descriptive, not an instruction or physiological claim.
    $('phaseChange').className=change!==null&&change<0?'phase-change-negative':'';
    const display=phaseRawView(result,exercise,workouts,now);
    if(display.raw)phaseRenderRawHeading(display.raw);
    phaseRenderCoverage(result,lines,primary,first,last,$('phaseChange').textContent,change!==null&&change<0,display.raw);
    $('phasePeriodTabs').querySelectorAll('[data-phase-period]').forEach(btn=>{btn.hidden=btn.dataset.phasePeriod==='custom'&&phaseSettings.period!=='custom';btn.setAttribute('aria-pressed',String(btn.dataset.phasePeriod===phaseSettings.period));});
    const filters=[phaseSettings.templateId!=='all',phaseSettings.set!=='best',phaseSettings.metric!=='performance',phaseSettings.weight!==null,phaseSettings.trend>0,phaseSettings.rirAdjusted,phaseSettings.loadType!=='all'].filter(Boolean).length;
    $('phaseFilterCount').hidden=!filters;$('phaseFilterCount').textContent=filters;
    phaseRenderChart(result,display.raw,display.showReset);
    phaseRenderStats(phaseResult);
    phaseRenderRecords(phaseResult);
  }

  function renderProgression() {
    if(currentView!=='exercise' && !window.location.hash.startsWith('#/exercise/'))return;
    ensureAnalysisFilterMemory();
    const exercise=selectedExercise(), hasData=!!(exercise&&latestWorkout(exercise.id));
    if(phaseExerciseId!==exercise?.id) {
      exerciseMarkerClose(false,true);phaseSinceChange=false;phaseRawRequested=false;exerciseMarkerPage=0;$('exerciseMarkersDisclosure').open=false;
      phaseExerciseId=exercise?.id||null;
      phaseSettings=chartPreference(phaseExerciseId); phaseResult=null;phaseDisplayResult=null;phaseRepPage=0;phaseRecordPages=new Map();
      $('phaseStats').open=false;$('phaseRecords').open=false;$('phaseFormula').hidden=true;$('phaseFormulaButton').setAttribute('aria-expanded','false');
      $('phaseRecordsBody').dataset.moreReps='false';$('phaseCoverageDisclosure').open=false;
      $('phaseStatsBody').replaceChildren();$('phaseRecordsBody').replaceChildren();
    }
    els.progressEmpty.hidden=hasData;
    els.progressContent.hidden=!hasData;
    renderExecutionMarkers(exercise,hasData);
    if(hasData) phaseRenderAnalysis();
    else {phaseResult=null;phaseDisplayResult=null;renderIndividualSetProgress(exercise);}
  }

  $('phaseFilterOpen')?.addEventListener('click',phaseOpenFilter);
  $('phaseFilterClose')?.addEventListener('click',()=>phaseCloseFilter());
  $('phaseFilterDialog')?.addEventListener('cancel',()=>{$('phaseFilterOpen')?.focus({preventScroll:true});});
  $('phaseFilterDialog')?.addEventListener('click',event=>{if(event.target===$('phaseFilterDialog'))phaseCloseFilter();});
  $('phasePeriod')?.addEventListener('change',()=>{$('phaseCustomRange').hidden=$('phasePeriod').value!=='custom';});
  $('phaseMetric')?.addEventListener('change',phaseMetricCompat);
  $('phaseLoadType')?.addEventListener('change',()=>{
    const exercise=selectedExercise(), type=$('phaseLoadType').value;
    const workouts=exerciseWorkouts(exercise.id).filter(w=>type==='all'||globalThis.GymloggAnalysis.effectiveLoadType(w,exercise)===type);
    const weights=new Set();let setCount=0;
    for(const workout of workouts)for(const [i,set] of workout.sets.entries()){if(Number.isFinite(set.weight))weights.add(set.weight);setCount=Math.max(setCount,i+1);}
    const selectedWeight=$('phaseWeight').value, selectedSet=$('phaseSet').value;
    const options=[['',t("Alla vikter","All weights")],...Array.from(weights).sort((a,b)=>a-b).map(w=>[w,phaseFormat(w,' kg',true)])];
    phaseSelect($('phaseWeight'),options,options.some(([value])=>String(value)===selectedWeight)?selectedWeight:'');
    phaseSelect($('phaseSet'),phaseSetOptions({options:{setCount}},selectedSet,$('phaseMetric').value),selectedSet);
    phaseMetricCompat();
  });
  $('phaseFilterReset')?.addEventListener('click',()=>{
    const initial=phaseSettings;phaseSettings={...PHASE_DEFAULTS};
    phaseFillFilter();phaseSettings=initial;
  });
  $('phaseFilterForm')?.addEventListener('submit',event=>{
    event.preventDefault();
    const period=$('phasePeriod').value,from=$('phaseFrom').value,to=$('phaseTo').value;
    if(period==='custom'&&(!validRecordDate(from)||!validRecordDate(to)||from>to)) {$('phaseFilterError').textContent=t("Ange ett giltigt datumintervall (från och till).","Enter a valid date range (from and to).");return;}
    const set=$('phaseSet').value;
    phaseSettings=analysisChartPreference({...phaseSettings,period,from,to,templateId:$('phaseTemplate').value,loadType:$('phaseLoadType').value,set:set==='best'||set==='all'?set:Number(set),metric:$('phaseMetric').value,weight:$('phaseWeight').value===''?null:Number($('phaseWeight').value),trend:Number($('phaseTrend').value),rirAdjusted:$('phaseAdjusted').checked});
    phaseRawRequested=false;phaseRepPage=0;phaseRecordPages.clear();phaseCloseFilter();phaseRenderAnalysis();rememberChartPreference();
  });
  $('phasePeriodTabs')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-phase-period]');
    if(!button)return;
    if(button.dataset.phasePeriod==='custom'){phaseOpenFilter();return;}
    phaseSettings=analysisChartPreference({...phaseSettings,period:button.dataset.phasePeriod});phaseRepPage=0;phaseRecordPages.clear();phaseRenderAnalysis();rememberChartPreference();
  });
  $('phaseRawToggle')?.addEventListener('click',()=>{
    phaseRawRequested=!phaseRawRequested;phaseRenderAnalysis();
    if(!$('phaseRawToggle').hidden)$('phaseRawToggle').focus({preventScroll:true});
  });
  els.progressionChart?.addEventListener('click',event=>{
    if(!event.target.closest('#phaseRawReset'))return;
    phaseSettings={...PHASE_DEFAULTS,period:'all'};
    phaseSinceChange=false;phaseRawRequested=false;phaseRepPage=0;phaseRecordPages.clear();
    phaseRenderAnalysis();rememberChartPreference();$('phaseFilterOpen')?.focus({preventScroll:true});
  });
  $('phaseFormulaButton')?.addEventListener('click',()=>{
    const note=$('phaseFormula');note.hidden=!note.hidden;$('phaseFormulaButton').setAttribute('aria-expanded',String(!note.hidden));
  });
  $('phaseLegend')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-phase-line]');
    if(!button||!phaseChartModel)return;
    const group=Number(button.dataset.phaseLine),selected=phaseChartSelection;
    const time=selected?phaseDateAt(phaseChartModel.series[selected.lineIndex].points,selected.index):phaseChartModel.domain.maxT;
    const target=phaseGroupPoint(phaseChartModel,group,time);
    if(target)phasePickPoint(target.lineIndex,target.index);
  });
  $('phasePointPrev')?.addEventListener('click',()=>phaseShiftPoint(-1));
  $('phasePointNext')?.addEventListener('click',()=>phaseShiftPoint(1));
  $('phaseStats')?.addEventListener('toggle',()=>{if(phaseResult && $('phaseStats').open)phaseRenderStats(phaseResult);});
  $('phaseRecords')?.addEventListener('toggle',()=>{if(phaseResult && $('phaseRecords').open)phaseRenderRecords(phaseResult);});
  $('phaseStatsBody')?.addEventListener('change',event=>{
    if(event.target.id==='phaseStatsSet') {const v=event.target.value;phaseSettings.set=analysisPreferenceSet(v==='best'||v==='all'?v:Number(v),true);phaseRenderAnalysis();rememberChartPreference();}
    else if(event.target.id==='phasePrCategory') {phaseSettings.prCategory=event.target.value;phaseRenderAnalysis();rememberChartPreference();}
  });

  // Högst 15 datum i DOM, även när användaren bläddrar till allra
  // äldsta passet. Graf och statistik arbetar däremot med hela urvalet.
  function changeExerciseHistoryPage(step) {
    const exercise = selectedExercise();
    if (!exercise || !historyExpanded) return;
    const total = exerciseWorkouts(exercise.id).length;
    const maxEnd = Math.max(EXERCISE_HISTORY_PAGE_SIZE, Math.ceil(total / EXERCISE_HISTORY_PAGE_SIZE) * EXERCISE_HISTORY_PAGE_SIZE);
    historyVisibleCount = Math.max(EXERCISE_HISTORY_PAGE_SIZE, Math.min(maxEnd, historyVisibleCount + step * EXERCISE_HISTORY_PAGE_SIZE));
    renderHistory();
    // Nästa sida börjar vid första datumdelen, inte nere vid sidknapparna.
    const first = els.historyList?.querySelector('summary');
    first?.focus({ preventScroll:true });
    first?.scrollIntoView({ block:'nearest', behavior:'instant' });
  }

  function renderHistory() {
    const exercise = selectedExercise();
    const workouts = exercise ? exerciseWorkouts(exercise.id) : [];
    const total = workouts.length;
    if ((exercise?.id || null) !== historyExerciseId) {
      historyExerciseId = exercise?.id || null;
      historyExpanded = false;
      historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    }
    const maxEnd = Math.max(EXERCISE_HISTORY_PAGE_SIZE, Math.ceil(total / EXERCISE_HISTORY_PAGE_SIZE) * EXERCISE_HISTORY_PAGE_SIZE);
    historyVisibleCount = Math.max(EXERCISE_HISTORY_PAGE_SIZE, Math.min(historyVisibleCount, maxEnd));
    const start = historyVisibleCount - EXERCISE_HISTORY_PAGE_SIZE;
    const end = Math.min(historyVisibleCount, total);
    const open = historyExpanded && total > 0;
    if (els.historyToggle) {
      els.historyToggle.hidden = total === 0;
      els.historyToggle.setAttribute('aria-expanded', String(historyExpanded));
      els.historyToggle.setAttribute('aria-label', historyExpanded ? t("Dölj historik","Hide history") : t("Visa historik","Show history"));
    }
    const contentEl = els.historyContent || $('historyContent');
    if (contentEl) contentEl.hidden = !open;
    const countEl = els.historyCount || $('historyCount');
    if (countEl) countEl.textContent = total === 1 ? t("1 pass","1 workout") : t(`${total} pass`,`${total} workouts`);
    const statusEl = els.historyStatus || $('historyStatus');
    if (statusEl) {
      statusEl.hidden = !open;
      statusEl.textContent = open ? t(`Visar ${start + 1}–${end} av ${total} datum`,`Showing ${start + 1}–${end} of ${total} dates`) : '';
    }
    const moreBtn = els.historyMoreBtn || $('historyMoreBtn');
    if (moreBtn) moreBtn.disabled = end >= total;
    const prevBtn = els.historyPrevBtn || $('historyPrevBtn');
    if (prevBtn) prevBtn.disabled = start === 0;
    const page = $('historyPageNumber');
    if (page) page.textContent = open ? `${Math.floor(start/EXERCISE_HISTORY_PAGE_SIZE)+1} / ${Math.ceil(total/EXERCISE_HISTORY_PAGE_SIZE)}` : '';
    const pager = $('historyPager');
    if (pager) pager.hidden = !open || total <= EXERCISE_HISTORY_PAGE_SIZE;
    const collapseBtn = els.historyCollapseBtn || $('historyCollapseBtn');
    if (collapseBtn) collapseBtn.hidden = !open;

    const summaryEl = els.historyLatestSummary || $('historyLatestSummary');
    if (!exercise || !total) {
      if (summaryEl) summaryEl.textContent = '';
      if (els.historyList) els.historyList.innerHTML = '';
      return;
    }
    const latest = workouts[0];
    const latestBest = bestSetByOneRm(latest);
    if (summaryEl) {
      summaryEl.hidden = historyExpanded;
      summaryEl.textContent = historyExpanded ? '' : t(`Senaste: ${formatDate(latest.date)} · ${formatWeightReps(latestBest)} · ${latest.sets.length} set`,`Latest: ${formatDate(latest.date)} · ${formatWeightReps(latestBest)} · ${latest.sets.length} ${latest.sets.length===1?"set":"sets"}`);
    }
    if (!els.historyList) return;
    if (!open) { els.historyList.innerHTML = ''; return; }
    const expandedDates = new Set([...els.historyList.querySelectorAll('details[open]')].map(el=>el.dataset.historyWorkoutId));
    const visible = workouts.slice(start, end);
    const prEvents = prEventsByWorkout(exercise.id);
    els.historyList.innerHTML = visible.map(workout => {
      const best = bestSetByOneRm(workout);
      const type = analysisLoadType(workout);
      const volumeText = type==='external' ? `<span>${t("Loggad volym","Logged volume")}: ${escapeHtml(formatKg(workoutVolume(workout),false))}</span>` : type==='unknown'?`<span>${t("Belastningstyp saknas · ingen automatisk jämförelse","Load type missing · no automatic comparison")}</span>`:'';
      return `<details class="exercise-history-entry" data-history-workout-id="${escapeHtml(workout.id)}"${expandedDates.has(workout.id)?' open':''}>
        <summary class="exercise-history-row"><span class="exercise-history-date">${escapeHtml(formatDate(workout.date))}<small>${escapeHtml(workout.templateName || '')}</small></span><strong>${escapeHtml(formatWeightReps(best))}</strong><span class="exercise-history-count">${workout.sets.length} ${t("set",workout.sets.length===1?"set":"sets")}</span><span class="exercise-history-chevron" aria-hidden="true">⌄</span></summary>
        <div class="exercise-history-detail">
          ${(prEvents.get(workout.id) || []).map(label => `<span class="pr-badge">${escapeHtml(label)}</span>`).join('')}
          <div class="exercise-history-set-grid"><span>Set</span><span>${t("Vikt","Weight")}</span><span>Reps</span><span>RIR</span>
            ${workout.sets.map((set,index)=>`<span>${index+1}</span><strong>${escapeHtml(formatKg(set.weight))}</strong><strong>${set.reps}</strong><strong>${normalizeRir(set.rir)===null?'–':escapeHtml(numberFormat.format(normalizeRir(set.rir)))}</strong>`).join('')}
          </div>
          ${volumeText}
          ${normalizeRir(workout.rir) !== null ? `<span class="history-rir">${t("RIR för passet","Workout RIR")}: ${escapeHtml(numberFormat.format(normalizeRir(workout.rir)))}</span>` : ''}
          ${workout.note ? `<span class="history-note break-words">${escapeHtml(workout.note)}</span>` : ''}
          <div class="exercise-history-actions"><button type="button" class="ghost edit-workout-btn" data-edit-workout-id="${escapeHtml(workout.id)}" aria-label="${t("Redigera pass","Edit workout")} ${escapeHtml(formatDate(workout.date))}">${t("Redigera","Edit")}</button><button type="button" class="ghost delete-workout-btn" data-delete-workout-id="${escapeHtml(workout.id)}" aria-label="${t("Ta bort pass","Delete workout")} ${escapeHtml(formatDate(workout.date))}">${t("Ta bort","Delete")}</button></div>
        </div></details>`;
    }).join('');
  }

  // ---- v100 redesign: Hem, Analys, Konto -------------------------------
  // Sektionerna flyttas (inte kopieras) så alla ID:n, lyssnare och
  // data/backend/synk/Garmin-logik behålls exakt som förut.
  function relocateRedesignSections() {
    // Kontosektionerna ligger direkt i kontovyn; samma ID:n och lyssnare.
    // Analys-posten i bottennaven är navStopwatch (ID oförändrat).
    const analysisNav = els.navStopwatch || $('navStopwatch');
    if (analysisNav) {
      analysisNav.setAttribute('href', '#/analysis');
      const label = analysisNav.querySelector('span');
      if (label && label.textContent.trim() !== t("Analys", "Analysis")) label.textContent = t("Analys", "Analysis");
    }
    const accountNavBtn = els.accountNavBtn || $('accountNavBtn');
    if (accountNavBtn && !accountNavBtn.dataset.bound) {
      accountNavBtn.dataset.bound = '1';
      if (accountNavBtn.tagName === 'A') accountNavBtn.setAttribute('href', '#/account');
      if (!accountNavBtn.getAttribute('aria-label')) {
        accountNavBtn.setAttribute('aria-label', t("Konto", "Account"));
      }
      accountNavBtn.addEventListener('click', (event) => {
        event.preventDefault();
        if (window.location.hash === '#/account') handleRoute();
        else window.location.hash = '#/account';
      });
    }
    const homeNextPass = els.homeNextPass || $('homeNextPass');
    if (homeNextPass && !homeNextPass.dataset.bound) {
      homeNextPass.dataset.bound = '1';
      function switchPass(step) {
        const templates = homePasses().list;
        if (templates.length < 2) return;
        const selected = homeNextPass.querySelector('[data-home-start-template-id]')?.dataset.homeStartTemplateId;
        const index = templates.findIndex(item => item.id === selected);
        homeTemplateId = templates[(index + step + templates.length) % templates.length].id;
        renderHomeNextPass();
      }
      let origin = null;
      homeNextPass.addEventListener('touchstart', event => {
        origin = event.touches.length === 1 ? event.touches[0] : null;
      }, { passive: true });
      homeNextPass.addEventListener('touchcancel', () => { origin = null; });
      homeNextPass.addEventListener('touchend', event => {
        if (!origin) return;
        const dx = event.changedTouches[0].clientX - origin.clientX;
        const dy = event.changedTouches[0].clientY - origin.clientY;
        origin = null;
        if (Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
          if (event.cancelable) event.preventDefault();
          switchPass(dx < 0 ? 1 : -1);
        }
      }, { passive: false });
      homeNextPass.addEventListener('click', async (event) => {
        const arrow = event.target.closest('[data-pass-step]');
        if (arrow) {
          const step = Number(arrow.dataset.passStep);
          switchPass(step);
          if (!event.detail) homeNextPass.querySelector(`[data-pass-step="${step}"]`)?.focus({ preventScroll: true });
          return;
        }
        const start = event.target.closest('[data-home-start-template-id]');
        if (start) { await startTemplate(start.dataset.homeStartTemplateId); return; }
        const goTo = event.target.closest('[data-home-goto]');
        if (goTo) window.location.hash = goTo.dataset.homeGoto;
      });
    }
    const homeLatestProgress = els.homeLatestProgress || $('homeLatestProgress');
    if (homeLatestProgress && !homeLatestProgress.dataset.bound) {
      homeLatestProgress.dataset.bound = '1';
      homeLatestProgress.addEventListener('click', (event) => {
        const item = event.target.closest('[data-home-exercise-id]');
        if (item) openExercise(item.dataset.homeExerciseId);
      });
    }
  }

  // Ikonplatta + cirkelchevron (chevronen alltid centrerad i cirkeln).
  function progressIconPlate(className) {
    return `<span class="${className}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg></span>`;
  }

  function circleChevron(className) {
    return `<span class="${className} circle-chevron" style="display:grid;place-items:center" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" style="display:block;margin:auto" focusable="false"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
  }

  // Senaste framsteg först: nyaste passet, vid samma datum störst ökning.
  function topProgressionEntries(limit) {
    const rows=globalThis.GymloggPhase2.progressionRows({data,sameTemplate:true,set:'best',sort:'latest',includeDisplayPlot:false});
    const entries=rows.filter(row=>row.latest).map(row=>({
      exercise:renderExerciseIndex?.get(row.exerciseId)||data.exercises.find(item=>item.id===row.exerciseId),
      latest:row.latest,previous:row.previous,sameTemplate:!!row.previous&&!!row.latest.templateId,
      incomparable:!row.previous
    })).filter(entry=>entry.exercise);
    entries.sort((a, b) => b.latest.date.localeCompare(a.latest.date)
      || ((b.previous ? b.latest.value - b.previous.value : 0)
        - (a.previous ? a.latest.value - a.previous.value : 0))
      || a.exercise.name.localeCompare(b.exercise.name, UI_LOCALE));
    return entries.slice(0, limit);
  }

  function progressionRowHtml(prefix, dataAttribute, { exercise, latest, previous, sameTemplate, incomparable }) {
    const rirOnly=previous&&latest.weight===previous.weight&&latest.reps===previous.reps
      && latest.rir!==null&&latest.rir!==undefined&&previous.rir!==null&&previous.rir!==undefined&&latest.rir!==previous.rir;
    const change = previous ? (rirOnly ? 'RIR '+(latest.rir>previous.rir?'+':'')+numberFormat.format(latest.rir-previous.rir) : latest.weight === previous.weight
      ? formatSigned(latest.reps - previous.reps, Math.abs(latest.reps - previous.reps) === 1 ? 'rep' : 'reps')
      : formatWeightRepsChange(previous, latest)) : incomparable?t("Ingen jämförelse", "No comparison"):t("Första passet", "First workout");
    const direction = !previous ? 'is-first'
      : latest.value > previous.value ? 'is-up'
      : latest.value < previous.value ? 'is-down' : 'is-flat';
    return `<button type="button" class="${prefix}-item" ${dataAttribute}="${escapeHtml(exercise.id)}" aria-label="${t("Öppna ", "Open ")}${escapeHtml(exercise.name)}">
        ${progressIconPlate(`${prefix}-icon`)}
        <span class="${prefix}-main">
          <strong class="${prefix}-name">${escapeHtml(exercise.name)}</strong>
          <span class="${prefix}-meta muted">${escapeHtml(formatWeightReps(latest))}${sameTemplate?t(" · Samma mall", " · Same template"):''}</span>
        </span>
        <span class="${prefix}-change ${direction}">${escapeHtml(change)}</span>
        ${circleChevron(`${prefix}-chevron`)}
      </button>`;
  }

  // Fas 2: dashboard byggs en gång. Endast Översikt beräknas omedelbart;
  // övriga moduler renderas vid öppning, med gemensamt periodfilter.
  const phase2State = {...ANALYSIS_PERIOD_DEFAULT};
  let analysisPeriodReturnScroll = 0;
  let analysisShortcutReturn = null; // Same-session dashboard shortcut origin.
  const analysisDetailKeys = ['progress','volume','sets'];
  let analysisDetailKey = 'progress', analysisDetailScroll = 0;
  const phase2Sections = [
    ['progress','Övningsprogression','Exercise progress','Prestation över tid','Performance over time','<path d="M4 20V4m0 16h16M8 15l4-5 4 2 4-6"/>'],
    ['volume','Träningsvolym','Training volume','Set, muskelgrupper och frekvens','Sets, muscle groups and frequency','<path d="M5 20V13h4v7m3 0V7h4v13m3 0V3h3"/>'],
    ['sets','Setanalys','Set analysis','Prestation mellan arbetsset','Performance between working sets','<path d="M3 5h18M3 12h14M3 19h8m6-4 4 4m0-4v4h-4"/>'],
    ['pr','Personliga rekord','Personal records','Faktiska och uppskattade rekord','Actual and estimated records','<path d="M8 3h8v7a4 4 0 0 1-8 0zM8 5H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4M12 14v6m-5 1h10"/>'],
    ['compare','Periodjämförelse','Period comparison','Jämför två träningsperioder','Compare two training periods','<path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"/>'],
    ['weight','Kroppsvikt','Body weight','Registrerad viktutveckling','Logged weight trend','<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 9a5 5 0 0 1 10 0M12 9l2-3"/>'],
    ['cardio','Cardio','Cardio','Minuter och aktivitet','Minutes and activity','<path d="M3 19h18M5 15v-4m5 4V8m5 7V5m5 10V3"/>'],
    ['recovery','Återhämtning','Recovery','Registrerade Garmin-värden','Recorded Garmin snapshots','<path d="M2 12h5l3-7 4 14 3-7h5"/>'],
  ];
  function phase2Range() {
    ensureAnalysisFilterMemory();
    const today=localDateString();analysisFilterDate=today;
    if (phase2State.period==='week') {
      const monday=mondayOf(new Date()); const sunday=new Date(monday); sunday.setDate(sunday.getDate()+6);
      return {from:localDateString(monday),to:today,mode:'week',weekEnd:localDateString(sunday)};
    }
    if (phase2State.period==='custom') return {from:phase2State.from,to:phase2State.to};
    if (phase2State.period==='all') {
      let from=today;
      for(const row of [...data.workouts,...data.bodyWeights,...(data.cardioEntries||[]),...loadGarminHistory()]) if(typeof row.date==='string'&&row.date<from)from=row.date;
      return {from,to:today};
    }
    return phaseBounds({period:phase2State.period},today);
  }
  function phase2Context() {
    return {data,range:phase2Range(),now:localDateString(),openExercise:id=>openExercise(id),t,locale:UI_LOCALE,muscleLabel:uiMuscle,regionLabel:uiRegion,formatKg,formatDate,formatShortDate,trainingDays,plannedSets,latestWorkout,profileKey,recoveryHistory:loadGarminHistory()};
  }
  function initPhase2Dashboard() {
    const root=els.analysisContent||$('analysisContent');
    if(!root || root.dataset.phase2Bound)return root;
    root.dataset.phase2Bound='1';
    const periodButton=(id,sv,en)=>`<button type="button" class="ghost phase2-period" data-phase2-period="${id}" aria-pressed="false">${t(sv,en)}</button>`;
    root.innerHTML=`<div class="phase2-periods" role="group" aria-label="${t('Välj analysperiod','Choose analysis period')}">${periodButton('week','Vecka','Week')}${periodButton('1','1 mån','1 mo')}${periodButton('3','3 mån','3 mo')}${periodButton('6','6 mån','6 mo')}${periodButton('12','12 mån','12 mo')}${periodButton('all','Alla','All')}</div>
      <div class="phase2-range-line"><span id="phase2DateLabel" aria-live="polite"></span>${periodButton('custom','Anpassad','Custom')}</div>
      <form id="phase2CustomRange" class="phase2-custom-range" hidden><label>${t('Från','From')}<input id="phase2From" type="date" required></label><label>${t('Till','To')}<input id="phase2To" type="date" required></label><button class="primary" type="submit">${t('Visa period','Apply period')}</button><p id="phase2RangeError" role="alert"></p></form>
      <section class="phase2-overview" aria-labelledby="phase2OverviewHeading"><h3 id="phase2OverviewHeading">${t('Översikt','Overview')}</h3><div id="phase2OverviewGrid" class="phase2-overview-grid"></div><p id="phase2Coverage" class="phase2-note"></p></section>
      <p class="phase2-section-label">${t('Träningsanalys','Training analysis')}</p>
      ${phase2Sections.map(([key,sv,en,descriptionSv,descriptionEn,path])=>{
        const icon=`<span class="phase2-section-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${path}</svg></span>`;
        const title=`<span class="phase2-section-title"><strong>${t(sv,en)}</strong><small class="phase2-quick" data-phase2-quick="${key}">${t(descriptionSv,descriptionEn)}</small></span>`;
        const chevron=direction=>`<span class="phase2-section-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${direction}"/></svg></span>`;
        // Replace the single progress preview with direct shortcuts; the full
        // muscle-group view remains available through the existing route.
        if(key==='progress')return `<section class="phase2-section phase2-quick-progression" aria-labelledby="phase2ProgressHeading"><header class="phase2-progression-heading"><div><h3 id="phase2ProgressHeading">${t(sv,en)}</h3><small class="phase2-progression-mode"></small></div><a class="ghost phase2-section-link phase2-all-exercises" href="#/analysis/progress" data-phase2-key="progress">${t('Alla övningar','All exercises')}${chevron('M9 6 15 12 9 18')}</a></header><div class="phase2-progression-rows"></div></section>`;
        if(key==='compare'||analysisDetailKeys.includes(key))return `<a class="phase2-section phase2-section-link" href="#/analysis/${key==='compare'?'period':key}" data-phase2-key="${key}">${icon}${title}${chevron('M9 6 15 12 9 18')}</a>`;
        return `<details class="phase2-section" data-phase2-key="${key}"><summary>${icon}${title}${chevron('M6 9 12 15 18 9')}</summary><div class="phase2-section-body" data-phase2-body="${key}"></div></details>`;
      }).join('')}`;
    root.querySelectorAll('details.phase2-section').forEach(section=>section.addEventListener('toggle',()=>{
      const host=section.querySelector('[data-phase2-body]');
      if(section.open && currentView==='analysis')renderPhase2Section(section.dataset.phase2Key,host,phase2Context());
      else if(!section.open)host.replaceChildren();
    }));
    root.addEventListener('click',event=>{
      const exerciseButton=event.target.closest('[data-analysis-exercise-id]');
      if(exerciseButton){openExercise(exerciseButton.dataset.analysisExerciseId,{analysisShortcut:true});return;}
      const button=event.target.closest('[data-phase2-period]');
      if(!button)return;
      const period=button.dataset.phase2Period;
      if(period==='custom'){
        const range=phase2Range();$('phase2From').value=range.from;$('phase2To').value=range.to;$('phase2RangeError').textContent='';
        $('phase2CustomRange').hidden=!$('phase2CustomRange').hidden;
        return;
      }
      Object.assign(phase2State,analysisPeriodPreference({period},true));rememberAnalysisPeriod();$('phase2CustomRange').hidden=true;$('phase2RangeError').textContent='';renderPhase2Dashboard();
    });
    $('phase2CustomRange').addEventListener('submit',event=>{
      event.preventDefault();const from=$('phase2From').value,to=$('phase2To').value;
      if(!validRecordDate(from)||!validRecordDate(to)||from>to){$('phase2RangeError').textContent=t('Ange ett giltigt datumintervall.','Choose a valid date range.');return;}
      Object.assign(phase2State,{period:'custom',from,to});rememberAnalysisPeriod();$('phase2CustomRange').hidden=true;$('phase2RangeError').textContent='';renderPhase2Dashboard();
    });
    return root;
  }
  function phase2Value(value,suffix='') {return typeof value==='number'&&Number.isFinite(value)?numberFormat.format(value)+suffix:'–';}
  function phase2Tile(label,value,extra=''){return `<div class="phase2-kpi"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong>${extra?`<small>${escapeHtml(extra)}</small>`:''}</div>`;}
  function renderPhase2BodyWeight(host,ctx){
    const entries=(ctx.data.bodyWeights||[]).filter(row=>row.date>=ctx.range.from&&row.date<=ctx.range.to).sort((a,b)=>a.date.localeCompare(b.date));
    const latest=entries.at(-1),first=entries[0],mean=entries.length?entries.reduce((sum,row)=>sum+row.weight,0)/entries.length:null;
    host.innerHTML=entries.length? `<div class="phase2-overview-grid">${phase2Tile(t('Senaste','Latest'),loggedBodyWeight(latest.weight),formatDate(latest.date))}${phase2Tile(t('Snitt i perioden','Period average'),weightNumber(mean,2)+' kg',`${entries.length} ${t('noteringar','entries')}`)}</div><div id="phase2WeightChart"></div>${entries.length>1?`<p class="phase2-note">${escapeHtml(t('Förändring från första till sista registrerade vikt:','Change from first to last logged weight:'))} ${escapeHtml(weightDelta(latest.weight-first.weight))}.</p>`:''}`:`<p class="phase2-note">${t('Inga registrerade kroppsvikter i perioden.','No body weights recorded in this period.')}</p>`;
    host.insertAdjacentHTML('beforeend',`<a class="ghost phase2-link-button" href="#/garmin/vikt">${t('Öppna kroppsvikt','Open body weight')}</a>`);
    if(!entries.length)return;
    const chart=host.querySelector('#phase2WeightChart'),w=300,h=104,left=24,right=8,top=10,bottom=20;
    const min=Math.min(...entries.map(row=>row.weight)),max=Math.max(...entries.map(row=>row.weight)),pad=Math.max(.15,(max-min)*.1),lo=min-pad,hi=max+pad;
    const ms=row=>Date.parse(row.date+'T00:00:00Z'),start=ms(first),end=ms(latest),x=row=>start===end?w/2:left+(ms(row)-start)/(end-start)*(w-left-right),y=row=>top+(hi-row.weight)/(hi-lo)*(h-top-bottom);
    const sample=entries.length<=60?entries:Array.from({length:60},(_,i)=>entries[Math.round(i*(entries.length-1)/59)]);
    chart.innerHTML=`<div class="phase2-weight-plot"><svg viewBox="0 0 ${w} ${h}" tabindex="0" role="group" aria-label="${t('Kroppsvikt över tid. Använd piltangenter för mätpunkter.','Body weight over time. Use arrow keys for data points.')}"><path d="M${left} ${top}H${w-right}M${left} ${(top+h-bottom)/2}H${w-right}M${left} ${h-bottom}H${w-right}" stroke="#33392e" stroke-dasharray="3 4" fill="none"/><polyline points="${sample.map(row=>`${x(row).toFixed(2)},${y(row).toFixed(2)}`).join(' ')}" stroke="#b7ef45" stroke-width="2" fill="none" stroke-linejoin="round"/>${sample.length<=20?sample.map(row=>`<circle cx="${x(row)}" cy="${y(row)}" r="2.5" fill="#b7ef45"/>`).join(''):''}<circle data-phase2-weight-point r="4" fill="#b7ef45" stroke="#141613" stroke-width="1.5"/><text x="${left}" y="${h-5}" fill="#a2a79c" font-size="10">${escapeHtml(formatShortDate(first.date))}</text><text x="${w-right}" y="${h-5}" text-anchor="end" fill="#a2a79c" font-size="10">${escapeHtml(formatShortDate(latest.date))}</text></svg><div class="phase2-point-controls"><button type="button" class="ghost" data-p2-weight-prev aria-label="${t('Föregående vikt','Previous weight')}"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M15 6 9 12 15 18"/></svg></button><span data-p2-weight-label aria-live="polite"></span><button type="button" class="ghost" data-p2-weight-next aria-label="${t('Nästa vikt','Next weight')}"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg></button></div></div>`;
    let index=entries.length-1;const svg=chart.querySelector('svg'),dot=chart.querySelector('[data-phase2-weight-point]'),prev=chart.querySelector('[data-p2-weight-prev]'),next=chart.querySelector('[data-p2-weight-next]'),label=chart.querySelector('[data-p2-weight-label]');
    const select=i=>{index=Math.max(0,Math.min(entries.length-1,i));const row=entries[index];dot.setAttribute('cx',x(row));dot.setAttribute('cy',y(row));label.textContent=`${formatDate(row.date)} · ${loggedBodyWeight(row.weight)}`;prev.disabled=index===0;next.disabled=index===entries.length-1;};
    prev.addEventListener('click',()=>select(index-1));next.addEventListener('click',()=>select(index+1));svg.addEventListener('keydown',e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();select(index+(e.key==='ArrowLeft'?-1:1));}});svg.addEventListener('pointerdown',e=>{const rect=svg.getBoundingClientRect();const xx=(e.clientX-rect.left)/rect.width*w;let low=0,high=entries.length-1;while(low<high){const mid=(low+high)>>1;if(x(entries[mid])<xx)low=mid+1;else high=mid;}select(low>0&&Math.abs(x(entries[low-1])-xx)<=Math.abs(x(entries[low])-xx)?low-1:low);});select(index);
  }
  function renderPhase2Recovery(host,ctx){
    const from=ctx.range.from,to=ctx.range.to<ctx.now?ctx.range.to:ctx.now;
    const entries=ctx.recoveryHistory.filter(row=>row.date>=from&&row.date<=to);
    const totalDays=from<=to?Math.round((Date.parse(to)-Date.parse(from))/86400000)+1:0;
    const metrics=[['sleepMinutes',t('Sömn','Sleep'),' h',n=>n/60],['sleepScore',t('Sömnpoäng','Sleep score'),''],['hrv','HRV (Garmin)',' ms'],['restingHr',t('Vilopuls','Resting HR'),' bpm'],['bodyBattery','Body Battery',''],['stress',t('Stress','Stress'),''],['steps',t('Steg','Steps'),'']];
    if(entries.length){
      host.innerHTML=`<p class="phase2-note">${t('Registrerade Garmin-översikter i perioden','Recorded Garmin snapshots in the period')} · ${entries.length}/${totalDays} ${t('dagar','days')}</p><div class="phase2-overview-grid">${metrics.map(([key,label,unit,convert])=>{const values=entries.map(row=>row[key]).filter(n=>typeof n==='number'&&Number.isFinite(n));const average=values.length?values.reduce((sum,n)=>sum+n,0)/values.length:null;return phase2Tile(label,phase2Value(average===null?null:convert?convert(average):average,unit),`${values.length}/${totalDays} ${t('dagar','days')}`);}).join('')}</div>`;
    }else{
      host.innerHTML=`<p class="phase2-note">${t('Ingen sparad Garminhistorik i vald period. Historik byggs när nya värden hämtas från Garmin.','No saved Garmin history in the selected period. History builds as new values are fetched from Garmin.')}</p>`;
    }
    const cache=loadGarminCache(),latest=cache?.data;
    if(latest){
      const date=validGarminHistoryDate(latest.date)?formatDate(latest.date):cache.fetchedAt?new Date(cache.fetchedAt).toLocaleDateString(UI_LOCALE):'–';
      host.insertAdjacentHTML('beforeend',`<p class="phase2-note">${t('Senast hämtade värden (inte periodens snitt)','Latest fetched values (not the period average)')} · ${escapeHtml(date)}</p><div class="phase2-overview-grid">${phase2Tile(t('Sömnpoäng','Sleep score'),phase2Value(garminNumber(latest.sleepScore)))}${phase2Tile('HRV',phase2Value(garminNumber(latest.hrv),' ms'))}${phase2Tile(t('Vilopuls','Resting HR'),phase2Value(garminNumber(latest.restingHr),' bpm'))}${phase2Tile(t('Steg','Steps'),phase2Value(garminNumber(latest.steps)))}</div>`);
    }
    host.insertAdjacentHTML('beforeend',`<p class="phase2-note">${t('Snitten använder endast sparade mätvärden på enheten. HRV kan vara Garmins rullande snitt. Steg och Body Battery kan avse en del av dagen.','Averages use only snapshots saved on this device. HRV may be Garmin’s rolling average. Steps and Body Battery may represent part of a day.')}</p><a class="ghost phase2-link-button" href="#/garmin">${t('Öppna Garmin','Open Garmin')}</a>`);
  }
  function renderPhase2Section(key,host,ctx){
    if(!host)return;
    if(key==='weight'){renderPhase2BodyWeight(host,ctx);return;}
    if(key==='recovery'){renderPhase2Recovery(host,ctx);return;}
    if(key==='cardio'&&globalThis.GymloggCardio){globalThis.GymloggCardio.renderAnalysis(host,{...cardioContext(),range:ctx.range});return;}
    if(key==='volume'&&globalThis.GymloggPhase2Volume){globalThis.GymloggPhase2Volume.render(host,ctx);return;}
    if(globalThis.GymloggPhase2Details){globalThis.GymloggPhase2Details.render(key,host,ctx);return;}
    host.textContent=t('Analysen kunde inte laddas. Sök efter en uppdatering under Konto.','Analysis could not load. Check for an update under Account.');
  }
  function renderAnalysisDetailPage(){
    if(currentView!=='analysisDetail')return;
    const def=phase2Sections.find(([key])=>key===analysisDetailKey);
    if(!def)return;
    $('analysisDetailHeading').textContent=t(def[1],def[2]);
    const ctx=phase2Context(),range=ctx.range;
    if(analysisDetailKey==='progress'){
      ctx.progressPeriod=phase2State.period;
      ctx.progressFilters=currentProgressPreference();
      ctx.progressFilterOwner=analysisFilterOwner;
      ctx.rememberProgressFilters=rememberProgressPreference;
      ctx.changeProgressPeriod=period=>{
        if(!['week','1','3','6','12','all'].includes(period))return;
        Object.assign(phase2State,analysisPeriodPreference({period},true));rememberAnalysisPeriod();renderAnalysisDetailPage();
      };
    }
    $('analysisDetailRange').textContent=analysisRangeLabel(range);
    for(const host of $('analysisDetailContent').querySelectorAll('[data-analysis-detail]')){
      host.hidden=host.dataset.analysisDetail!==analysisDetailKey;
      if(host.hidden){host.replaceChildren();continue;}
      renderPhase2Section(analysisDetailKey,host,ctx);
    }
  }
  function analysisRangeLabel(range){
    return range.mode==='week'
      ? `${t('Denna vecka','This week')}: ${formatDate(range.from)} – ${formatDate(range.weekEnd)} · ${t('hittills','so far')}`
      : `${t('Vald period','Selected period')}: ${formatDate(range.from)} – ${formatDate(range.to)}`;
  }
  function renderAnalysisQuick(root,result){
    const cards={
      volume:[],sets:[],pr:[],compare:[],weight:[],cardio:[],recovery:[]
    };
    const number=(n,suffix='')=>phase2Value(n,suffix);
    const raw=p=>{
      if(!p||!Number.isFinite(p.weight)||!Number.isFinite(p.reps))return '–';
      if(p.loadType==='bodyweight'&&p.weight===0)return `${p.reps} reps (${t('kroppsvikt','body weight')})`;
      if(p.loadType==='bodyweight')return `+${formatKg(p.weight)} × ${p.reps}`;
      if(p.loadType==='assisted')return `${formatKg(p.weight)} ${t('assistans','assistance')} × ${p.reps}`;
      return `${formatKg(p.weight)} × ${p.reps}`;
    };
    const signed=(n,suffix='')=>Number.isFinite(n)?`${n>0?'+':''}${(suffix===' kg'?weightFormat:numberFormat).format(n)}${suffix}`:'–';
    const progression=result?.progression;
    const items=(progression?.items||[]).slice(0,3);
    const mode=root.querySelector('.phase2-progression-mode'),rows=root.querySelector('.phase2-progression-rows');
    if(mode&&rows){
      mode.textContent=progression?.mode==='favorites'
        ? t('Favoriter','Favorites')+(progression.favoriteCount>items.length?t(' · '+items.length+' av '+progression.favoriteCount,' · '+items.length+' of '+progression.favoriteCount):'')
        : t('Senast loggat','Recently logged');
      const focusedId=document.activeElement?.dataset.analysisExerciseId;
      rows.innerHTML=items.map(item=>{
        const latest=item.latest,previous=item.previous;
        const actual=latest?raw(latest)+' · '+formatShortDate(latest.date):t('Ingen loggning i perioden','No logs in period');
        // The overview engine already applies matching template, recorded load
        // type and execution segment. Render only its actual-match deltas.
        const hasWeight=previous&&item.unit==='kg'&&Number.isFinite(item.changeWeight);
        const hasReps=previous&&item.unit==='reps'&&Number.isFinite(item.changeReps);
        const delta=hasWeight?signed(item.changeWeight,' kg'):hasReps?signed(item.changeReps,Math.abs(item.changeReps)===1?' rep':' reps'):latest?t('Ingen jämförelse','No comparison'):'–';
        const scope=previous&&!item.previousInRange?t('Jämfört med ','Compared with ')+formatShortDate(previous.date)+t(' (utanför perioden)',' (outside period)'):'';
        const basis=hasWeight?t('Samma repsantal','Same rep count'):hasReps?t('Samma loggade belastning','Same recorded load'):item.executionPending?t('Ändrat utförande','Changed execution'):latest?.loadType==='unknown'?t('Belastningstyp saknas','Load type missing'):'';
        const aria=[t('Öppna övningsanalys: ','Open exercise analysis: ')+item.exerciseName,actual,delta,scope,basis].filter(Boolean).join(' · ');
        return `<button type="button" class="phase2-progression-row" data-analysis-exercise-id="${escapeHtml(item.exerciseId)}" aria-label="${escapeHtml(aria)}"><span class="phase2-progression-main"><strong>${escapeHtml(item.exerciseName)}</strong><small>${escapeHtml(actual)}</small>${scope?`<small class="phase2-progression-scope">${escapeHtml(scope)}</small>`:''}</span><span class="phase2-progression-change" title="${escapeHtml(basis)}">${escapeHtml(delta)}</span><span class="phase2-section-chevron" aria-hidden="true"><svg class="phase2-chevron-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 6 15 12 9 18"/></svg></span></button>`;
      }).join('')||`<p class="phase2-progression-empty">${progression?t('Inga loggningar i perioden','No logs in period'):t('Analysen kunde inte laddas.','Analysis could not load.')}</p>`;
      if(focusedId)rows.querySelector('[data-analysis-exercise-id="'+CSS.escape(focusedId)+'"]')?.focus({preventScroll:true});
    }
    const weekLabel=week=>t('Denna vecka','This week')+(week?.from&&week?.to?' ('+formatShortDate(week.from)+'–'+formatShortDate(week.to)+')':'');
    const volume=result?.volume;
    if(volume&&Number.isFinite(volume.periodSets)){
      const week=volume.currentWeek;
      if(week&&Number.isFinite(week.direct)){
        cards.volume.push(weekLabel(week)+': '+number(week.direct)+(Number.isFinite(week.plannedDirect)&&week.plannedDirect>0?' / '+number(week.plannedDirect)+' '+t('direkta set (loggat/plan)','direct sets (logged/planned)')+(week.autoExercises?' '+t('(Auto ingår)','(includes Auto)'):''):' '+t('direkta set','direct sets')));
      }
      if(result.range?.currentWeek!==true&&Number.isFinite(volume.setsPerWeek))cards.volume.push(number(volume.setsPerWeek)+' '+t('set/vecka i perioden','sets/week in period'));
    }
    const set=result?.setAnalysis?.latest;
    if(set){
      cards.sets.push(set.exerciseName+' · '+formatShortDate(set.date));
      cards.sets.push('Set 1: '+raw({...set.first,loadType:set.loadType})+' · '+t('Set 2:','Set 2:')+' '+set.second.reps+' reps ('+t('samma belastning','same load')+')');
    }
    const record=result?.pr?.latest;
    if(record){
      cards.pr.push(record.exerciseName+(record.date?' · '+formatShortDate(record.date):''));
      const recordValue=Number.isFinite(record.weight)&&Number.isFinite(record.reps)?raw(record):Number.isFinite(record.value)?number(record.value,record.groupKey==='volume'?' kg × reps':record.groupKey==='repsAtWeight'?' reps':' kg'):'–';
      cards.pr.push((record.label||t('Faktiskt rekord','Actual record'))+' · '+recordValue);
    }
    const phases=data.trainingPhases||[];
    cards.compare.push(phases.length?number(phases.length)+' '+t(phases.length===1?'sparad träningsperiod':'sparade träningsperioder',phases.length===1?'saved training phase':'saved training phases'):t('Jämför två perioder','Compare two periods'));
    const weight=result?.weight;
    if(weight?.latest){cards.weight.push(loggedBodyWeight(weight.latest.weight)+' · '+formatShortDate(weight.latest.date));if(Number.isFinite(weight.change))cards.weight.push(weightDelta(weight.change)+' · '+t('första till sista','first to last')+' ('+weight.count+' '+t('mätningar','entries')+')');}
    const cardio=result?.cardio;
    if(cardio&&Number.isFinite(cardio.minutes)){cards.cardio.push((result.range?.currentWeek?weekLabel(cardio.currentWeek):t('Vald period','Selected period'))+': '+number(cardio.minutes,' min')+' · '+number(cardio.count)+' '+t('pass',cardio.count===1?'session':'sessions'));if(!result.range?.currentWeek&&cardio.currentWeek)cards.cardio.push(weekLabel(cardio.currentWeek)+': '+number(cardio.currentWeek.minutes,' min'));}
    const recovery=result?.recovery;
    if(recovery?.hrv)cards.recovery.push('HRV '+number(recovery.hrv.value,' ms')+' · '+formatShortDate(recovery.hrv.date));
    if(recovery?.sleepMinutes)cards.recovery.push(t('Sömn','Sleep')+' '+number(recovery.sleepMinutes.value/60,' h')+' · '+formatShortDate(recovery.sleepMinutes.date));
    else if(recovery?.sleepScore)cards.recovery.push(t('Sömnpoäng','Sleep score')+' '+number(recovery.sleepScore.value)+' · '+formatShortDate(recovery.sleepScore.date));
    for(const [key,lines] of Object.entries(cards)){
      const el=root.querySelector('[data-phase2-quick="'+key+'"]');
      if(el)el.replaceChildren(...(lines.length?lines:[t('– Ingen data i perioden','– No data in period')]).map(line=>{const span=document.createElement('span');span.textContent=line;return span;}));
    }
  }

  function renderPeriodComparePage(){
    if(currentView!=='periodCompare')return;
    const host=$('periodCompareContent');
    if(!host)return;
    if(globalThis.GymloggPeriodCompare)globalThis.GymloggPeriodCompare.render(host,phase2Context());
    else host.textContent=t('Periodjämförelsen kunde inte laddas.','Period comparison could not be loaded.');
  }

  function renderPhase2Dashboard(){
    if(currentView!=='analysis')return;
    const root=initPhase2Dashboard();if(!root)return;
    const ctx=phase2Context(),range=ctx.range;
    $('phase2DateLabel').textContent=analysisRangeLabel(range);
    root.querySelectorAll('[data-phase2-period]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.phase2Period===phase2State.period)));
    // Reuse a computed overview only for unchanged, successfully persisted
    // training data, range, day and local Garmin snapshots. Avoid repeated
    // multi-year analysis work when returning from a details page.
    const cacheKey=JSON.stringify([range.from,range.to,range.mode,ctx.now,ctx.recoveryHistory]);
    let quick=analysisQuickCache?.data===data&&analysisQuickCache.revision===analysisDataRevision&&analysisQuickCache.key===cacheKey?analysisQuickCache.result:null;
    if(!quick&&globalThis.GymloggAnalysisOverview){
      quick=globalThis.GymloggAnalysisOverview.calculate({...ctx,range,locale:UI_LOCALE});
      analysisQuickCache={data,revision:analysisDataRevision,key:cacheKey,result:quick};
    }
    const summary=quick?.overview||globalThis.GymloggPhase2?.overview({data,from:range.from,to:range.to,now:ctx.now});
    renderAnalysisQuick(root,quick);
    if(summary){$('phase2OverviewGrid').innerHTML=phase2Tile(t('Träningspass','Workouts'),phase2Value(summary.workouts),t('Sparade datum','Logged dates'))+phase2Tile(t('Arbetsset','Working sets'),phase2Value(summary.sets),t('Registrerade set','Logged sets'))+phase2Tile(t('Pass / vecka','Workouts / week'),phase2Value(range.mode==='week'?summary.workouts:summary.workoutsPerWeek),range.mode==='week'?t('Denna vecka hittills','This week so far'):t('Periodens snitt','Period average'))+phase2Tile(t('Snitt-RIR','Average RIR'),phase2Value(summary.avgRir),summary.rirCount>0?`${numberFormat.format(summary.rirCount/summary.sets*100)}% ${t('registrerat','recorded')}`:t('Ingen RIR loggad','No RIR recorded'));
      $('phase2Coverage').hidden=!(summary.rirCount>0);$('phase2Coverage').textContent=summary.rirCount>0?t(`${summary.rirCount} av ${summary.sets} arbetsset har individuellt registrerad RIR.`,`${summary.rirCount} of ${summary.sets} working sets have individually recorded RIR.`):'';
    }else{$('phase2OverviewGrid').textContent=t('Analysen kunde inte laddas.','Analysis could not load.');$('phase2Coverage').hidden=true;$('phase2Coverage').textContent='';}
    for(const section of root.querySelectorAll('details.phase2-section[open]'))renderPhase2Section(section.dataset.phase2Key,section.querySelector('[data-phase2-body]'),ctx);
  }

  const PASS_HISTORY_INITIAL = 5;
  const PASS_HISTORY_BATCH = 20;
  let passHistoryVisibleCount = PASS_HISTORY_INITIAL;
  let trainingDeleteVisibleCount = PASS_HISTORY_BATCH;
  let deletingTrainingDate = false;
  let trainingDetailDate = null;
  let trainingDetailTrigger = null;
  let weekTemplatePreview = null;
  let weekTemplateEditorResume = null;

  async function deleteTrainingDate(date) {
    if (deletingTrainingDate || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    const removed = data.workouts.filter(workout => workout.date === date);
    if (!removed.length || !window.confirm(`${t("Ta bort passet ", "Delete workout on ")}${formatDate(date)}${t("? Alla ", "? All ")}${removed.length}${t(" loggade övningar det datumet tas bort från historik och progression. Passmallar påverkas inte.", " logged exercises on that date will be removed from history and progress. Workout templates are unaffected.")}`)) return;
    deletingTrainingDate = true;
    const model = data;
    const previous = data.workouts;
    try {
      data.workouts = data.workouts.filter(workout => workout.date !== date);
      if (!await saveData()) { data.workouts = previous; render(); return; }
      render(); prefillSetsForSelected();
      showToast(t("Passet togs bort.", "Workout deleted."), {
        label: t("Ångra", "Undo"), onClick: async () => {
          if (data !== model || pendingLocalWrites || document.body.classList.contains('account-required')) {
            showToast(t('Kan inte ångra: data har ändrats.', 'Cannot undo: data has changed.')); return;
          }
          const beforeUndo = data.workouts;
          const existingIds = new Set(data.workouts.map(item => item.id));
          const validExercises = new Set(data.exercises.map(item => item.id));
          const restored = removed.filter(item => validExercises.has(item.exerciseId)
            && !existingIds.has(item.id) && !workoutForDate(item.exerciseId, item.date));
          if (!restored.length) {
            showToast(t('Kan inte ångra: data har ändrats.', 'Cannot undo: data has changed.')); return;
          }
          const restoring = [...data.workouts, ...restored];
          data.workouts = restoring;
          if (!await saveData()) {
            if (data === model && model.workouts === restoring) model.workouts = beforeUndo;
            render(); return;
          }
          render(); prefillSetsForSelected();
          showToast(restored.length === removed.length ? t("Passet återställdes.", "Workout restored.")
            : t("Passet återställdes delvis. Nyare loggar bevarades.", "Workout partly restored. Newer logs kept."));
        },
      });
    } finally { deletingTrainingDate = false; }
  }

  function closeTrainingDetail() {
    const dialog = $('trainingDetailDialog');
    if (dialog?.open) dialog.close();
  }

  function renderTrainingDetail(date) {
    const byId = new Map(data.exercises.map(exercise => [exercise.id, exercise]));
    const workouts = data.workouts.filter(workout => workout.date === date && byId.has(workout.exerciseId));
    if (!workouts.length) return false;
    // Sortera endast inom samma sparade mall och med sparad position. Äldre
    // loggar behåller sin faktiska befintliga ordning.
    const knownTemplateIds = [...new Set(workouts.map(w=>w.templateId).filter(Boolean))];
    for (const id of knownTemplateIds) {
      const positions=workouts.map((w,i)=>w.templateId===id&&Number.isInteger(w.exerciseIndex)?i:-1).filter(i=>i>=0);
      const ordered=positions.map(i=>workouts[i]).sort((a,b)=>a.exerciseIndex-b.exerciseIndex);
      positions.forEach((i,j)=>{workouts[i]=ordered[j];});
    }
    const setTotal = workouts.reduce((sum, workout) => sum + workout.sets.length, 0);
    const volume = workouts.reduce((sum, workout) => sum + workoutVolume(workout), 0);
    $('trainingDetailKicker').textContent = t("Sparat pass", "Saved workout");
    $('trainingDetailEdit').hidden = true;
    $('trainingDetailTitle').textContent = formatDate(date);
    const actions = $('trainingDetailTemplateActions');
    const templateIds = currentView === 'week' ? [...new Set(workouts.map(w=>w.templateId).filter(id=>templateById(id)))] : [];
    // Äldre loggar saknar mall-ID. Erbjud bara den entydigt matchade
    // återkommande mallen, utan att påstå att historiken innehåller den.
    if (currentView === 'week' && !templateIds.length && workouts.every(w=>!w.templateId)) {
      const matches = selectedWeek().plan.filter(p=>p.date===date && p.done);
      if (matches.length===1) templateIds.push(matches[0].template.id);
    }
    actions.innerHTML = templateIds.map(id=>`<button class="ghost" type="button" data-view-logged-template="${escapeHtml(id)}">${templateIds.length===1?t("Visa mall", "View template"):escapeHtml(t("Visa mall: ", "View template: ")+templateById(id).name)}</button>`).join('');
    actions.hidden = !templateIds.length;
    const templateNames=[...new Set(workouts.map(w=>w.templateName).filter(Boolean))];
    $('trainingDetailMeta').textContent = `${workouts.length} ${workouts.length === 1 ? t("övning", "exercise") : t("övningar", "exercises")} · ${setTotal}${t(" arbetsset", setTotal===1?" working set":" working sets")} · ${formatKg(volume,false)}${templateNames.length===1?' · '+templateNames[0]:''}`;
    $('trainingDetailList').innerHTML = workouts.map(workout => {
      const exercise = byId.get(workout.exerciseId);
      const note = normalizeNote(workout.note), rir = formatRir(workout.rir);
      return `<article class="training-detail-exercise">
        <h3>${escapeHtml(exercise.name)}</h3>
        <p class="training-detail-muscle">${escapeHtml(uiMuscle(normalizeMuscle(exercise.muscle,exercise.name)))}${rir ? ' · ' + escapeHtml(rir) : ''}</p>
        <div class="training-detail-sets">
          <div class="training-detail-set heading"><span>Set</span><span>${t("Vikt", "Weight")}</span><span>Reps</span></div>
          ${workout.sets.map((set,index)=>`<div class="training-detail-set"><span>${index+1}</span><strong>${escapeHtml(formatKg(set.weight))}</strong><strong>${set.reps}${normalizeRir(set.rir)!==null?`<small class="training-detail-set-rir">${escapeHtml(formatRir(normalizeRir(set.rir)))}</small>`:''}</strong></div>`).join('')}
        </div>
        ${note ? `<p class="training-detail-note">${escapeHtml(note)}</p>` : ''}
      </article>`;
    }).join('');
    return true;
  }

  function openTrainingDetail(date, trigger) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !renderTrainingDetail(date)) return;
    weekTemplatePreview = null;
    trainingDetailDate = date;
    trainingDetailTrigger = trigger;
    const dialog = $('trainingDetailDialog');
    if (!dialog.open) dialog.showModal();
    $('trainingDetailTitle').focus({preventScroll:true});
  }

  function weekPreviewTrigger(context) {
    const selector = context.logDate
      ? `#weekView [data-open-training-date="${CSS.escape(context.logDate)}"]`
      : `#weekView [data-week-template="${CSS.escape(context.templateId)}"][data-week-date="${CSS.escape(context.date)}"]`;
    return document.querySelector(selector) || document.querySelector(`#weekView [data-week-template="${CSS.escape(context.templateId)}"]`) || $('weekHeading');
  }

  function renderWeekTemplatePreview(context) {
    const template = templateById(context.templateId);
    if (!template) return false;
    const exercises = template.exerciseIds.map(id=>data.exercises.find(exercise=>exercise.id===id)).filter(Boolean);
    const entries = exercises.map(exercise=>{
      const explicit = plannedSets(template,exercise.id);
      return {exercise, explicit, count: explicit || latestWorkout(exercise.id)?.sets.length || 3};
    });
    const total = entries.reduce((sum,item)=>sum+item.count,0);
    $('trainingDetailKicker').textContent = t("Passmall", "Workout template");
    $('trainingDetailTitle').textContent = template.name;
    $('trainingDetailMeta').textContent = `${entries.length} ${entries.length===1?t("övning", "exercise"):t("övningar", "exercises")} · ${total}${t(" planerade set", total===1?" planned set":" planned sets")}`;
    $('trainingDetailEdit').hidden = false;
    const actions = $('trainingDetailTemplateActions');
    actions.innerHTML = context.logDate ? t("<button type=\"button\" class=\"ghost\" data-return-training-log>Visa sparad logg</button>", "<button type=\"button\" class=\"ghost\" data-return-training-log>View saved log</button>") : '';
    actions.hidden = !context.logDate;
    const days = trainingDays(template.id);
    $('trainingDetailList').innerHTML = `<p class="week-template-days">${days.length ? escapeHtml(days.map(i=>uiWeekday(weekdays[i])).join(' · ')) : t("Inga träningsdagar valda", "No training days selected")}</p>` +
      (entries.length ? entries.map(({exercise,explicit,count},i)=>`<article class="week-template-exercise"><span class="week-template-index">${i+1}.</span><div class="week-template-name"><h3>${escapeHtml(exercise.name)}</h3><span>${escapeHtml(uiMuscle(normalizeMuscle(exercise.muscle,exercise.name)))}${exercise.muscleRegion?' · '+escapeHtml(uiRegion(exercise.muscleRegion)):''}</span></div><div class="week-template-sets"><strong>${count} ${t('set', count===1?'set':'sets')}</strong>${explicit?'':'<small>Auto</small>'}</div></article>`).join('') : t("<p class=\"week-template-days\">Inga övningar i mallen.</p>", "<p class=\"week-template-days\">No exercises in the template.</p>")) +
      t("<p class=\"week-template-note\">Ändringar gäller mallen och framtida pass. Redan sparad träningshistorik påverkas inte.</p>", "<p class=\"week-template-note\">Changes apply to this template and future workouts. Previously saved history is unaffected.</p>");
    return true;
  }

  function openWeekTemplatePreview(context) {
    if (currentView !== 'week' || document.body.classList.contains('account-required') || !renderWeekTemplatePreview(context)) return false;
    weekTemplatePreview = context;
    trainingDetailDate = null;
    trainingDetailTrigger = weekPreviewTrigger(context);
    const dialog = $('trainingDetailDialog');
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    $('trainingDetailTitle').focus({preventScroll:true});
    return true;
  }

  $('weekPlannedList')?.addEventListener('click', event => {
    const row = event.target.closest('[data-week-template]');
    if (row) openWeekTemplatePreview({templateId:row.dataset.weekTemplate,date:row.dataset.weekDate});
  });
  $('trainingDetailTemplateActions')?.addEventListener('click', event=>{
    const button = event.target.closest('[data-view-logged-template]');
    if (button && trainingDetailDate) {
      openWeekTemplatePreview({templateId:button.dataset.viewLoggedTemplate,date:trainingDetailDate,logDate:trainingDetailDate});
    } else if (event.target.closest('[data-return-training-log]') && weekTemplatePreview?.logDate) {
      const context=weekTemplatePreview;
      openTrainingDetail(context.logDate,weekPreviewTrigger(context));
      $('trainingDetailDialog').scrollTop=0;
    }
  });
  $('trainingDetailEdit')?.addEventListener('click', ()=>{
    if (!weekTemplatePreview || !templateById(weekTemplatePreview.templateId)) return;
    weekTemplateEditorResume = {...weekTemplatePreview};
    closeTrainingDetail();
  });

  $('trainingDetailClose')?.addEventListener('click', closeTrainingDetail);
  $('trainingDetailDialog')?.addEventListener('close', () => {
    const trigger = trainingDetailTrigger, date = trainingDetailDate, preview = weekTemplatePreview;
    trainingDetailDate = null;
    trainingDetailTrigger = null;
    weekTemplatePreview = null;
    $('trainingDetailTitle').textContent = '';
    $('trainingDetailMeta').textContent = '';
    $('trainingDetailList').innerHTML = '';
    $('trainingDetailTemplateActions').hidden = true;
    $('trainingDetailTemplateActions').innerHTML = '';
    $('trainingDetailEdit').hidden = true;
    if (document.body.classList.contains('account-required')) { weekTemplateEditorResume=null; return; }
    if (weekTemplateEditorResume && currentView==='week' && templateById(weekTemplateEditorResume.templateId)) {
      openTemplateEditor(weekTemplateEditorResume.templateId,weekPreviewTrigger(weekTemplateEditorResume));
      return;
    }
    weekTemplateEditorResume=null;
    if (preview) { weekPreviewTrigger(preview)?.focus({preventScroll:true}); return; }
    focusReturn(trigger, date ? `[data-open-training-date="${CSS.escape(date)}"]` : null);
  });

  document.addEventListener('click', event => {
    if (event.target.closest('#recentTraining [data-open-training-delete]')) { openTrainingDeleteDialog(); return; }
    const button = event.target.closest('#trainingDeleteList [data-delete-training-date]');
    if (button && $('trainingDeleteDialog')?.open) { deleteTrainingDate(button.dataset.deleteTrainingDate); return; }
    const open = event.target.closest('[data-open-training-date]');
    if (open) { openTrainingDetail(open.dataset.openTrainingDate,open); return; }
    const historyToggle = event.target.closest('[data-toggle-training-history]');
    if (historyToggle) {
      const container = historyToggle.closest('#recentTraining, #analysisExtra');
      const previousCount = passHistoryVisibleCount;
      const collapse = historyToggle.dataset.toggleTrainingHistory === 'collapse';
      passHistoryVisibleCount = collapse ? PASS_HISTORY_INITIAL : passHistoryVisibleCount + PASS_HISTORY_BATCH;
      renderAnalysisExtra();
      const next = collapse ? container?.querySelector('[data-toggle-training-history="more"]') : container?.querySelectorAll('[data-open-training-date]')[previousCount];
      next?.focus({ preventScroll: true });
    }
    if (event.target.closest('#trainingDeleteMore') && $('trainingDeleteDialog')?.open) {
      const previousCount = trainingDeleteVisibleCount;
      trainingDeleteVisibleCount += PASS_HISTORY_BATCH;
      renderAnalysisExtra();
      $('trainingDeleteList')?.querySelectorAll('.training-delete-item')[previousCount]?.focus({ preventScroll: true });
    }
  });

  // Radering har en egen historikdialog. De vanliga passlistorna är läsbara
  // utan destruktiva kontroller, och varje vald radering bekräftas separat.
  function openTrainingDeleteDialog() {
    const dialog = $('trainingDeleteDialog');
    if (!dialog || dialog.open || document.body.classList.contains('account-required')) return;
    trainingDeleteVisibleCount = PASS_HISTORY_BATCH;
    dialog.showModal();
    // Native dialog ligger över sidan. Flytta den befintliga ångra-toasten
    // till dialogen så att den fortfarande går att använda efter radering.
    if (els.toast) dialog.appendChild(els.toast);
    renderAnalysisExtra();
    $('trainingDeleteList')?.scrollTo(0, 0);
    $('trainingDeleteTitle')?.focus({ preventScroll: true });
  }
  function closeTrainingDeleteDialog() {
    const dialog = $('trainingDeleteDialog');
    if (dialog?.open) dialog.close();
    if (els.toast && dialog?.contains(els.toast)) document.body.appendChild(els.toast);
  }
  $('trainingDeleteClose')?.addEventListener('click', closeTrainingDeleteDialog);
  $('trainingDeleteDialog')?.addEventListener('close', () => {
    if (els.toast && $('trainingDeleteDialog')?.contains(els.toast)) document.body.appendChild(els.toast);
    if (!document.body.classList.contains('account-required')) {
      ($('recentTraining')?.querySelector('[data-open-training-delete]') || $('templatesHeading'))?.focus({ preventScroll: true });
    }
  });

  function renderTrainingDeleteHistory(allPasses) {
    if (!$('trainingDeleteDialog')?.open) return;
    const list = $('trainingDeleteList');
    if (!list) return;
    const focused = document.activeElement?.closest?.('#trainingDeleteList [data-delete-training-date]');
    const oldIndex = focused ? [...list.querySelectorAll('[data-delete-training-date]')].indexOf(focused) : -1;
    const previousDate = focused?.dataset.deleteTrainingDate;
    const visiblePasses = allPasses.slice(0, trainingDeleteVisibleCount);
    $('trainingDeleteCount').textContent = allPasses.length > visiblePasses.length
      ? `${t("Visar ", "Showing ")}${visiblePasses.length}${t(" av ", " of ")}${allPasses.length}${t(" sparade pass", " saved workouts")}`
      : `${allPasses.length} ${allPasses.length === 1 ? t("sparat pass", "saved workout") : t("sparade pass", "saved workouts")}`;
    list.innerHTML = allPasses.length ? visiblePasses.map(([date, workouts]) => {
      const workingSets = workouts.reduce((sum, workout) => sum + workout.sets.length, 0);
      return `<article class="training-delete-item" tabindex="-1">
        <div class="training-delete-main">
          <strong>${escapeHtml(weekPassTitle(workouts))}</strong>
          <span>${escapeHtml(formatDate(date))}</span>
          <small>${workouts.length} ${workouts.length === 1 ? t("övning", "exercise") : t("övningar", "exercises")} · ${workingSets}${t(" arbetsset", workingSets===1?" working set":" working sets")}</small>
        </div>
        <button type="button" class="ghost training-delete-confirm-btn" data-delete-training-date="${escapeHtml(date)}" aria-label="${t("Radera passet ", "Delete workout ")}${escapeHtml(formatDate(date))}">${t("Radera", "Delete")}</button>
      </article>`;
    }).join('') : t("<p class=\"empty\">Inga sparade pass att radera.</p>", "<p class=\"empty\">No saved workouts to delete.</p>");
    if (allPasses.length > visiblePasses.length) list.insertAdjacentHTML('beforeend', `<button type="button" class="ghost" id="trainingDeleteMore">${t("Visa fler (", "Show more (")}${visiblePasses.length}${t(" av ", " of ")}${allPasses.length})</button>`);
    if (focused) {
      const buttons = [...list.querySelectorAll('[data-delete-training-date]')];
      (buttons.find(button => button.dataset.deleteTrainingDate === previousDate) || buttons[Math.min(oldIndex, buttons.length - 1)] || $('trainingDeleteTitle'))?.focus({ preventScroll: true });
    }
  }

  function renderAnalysisExtra() {
    if(currentView!=='templates' && !$('trainingDeleteDialog')?.open)return;
    // Ett pass = ett unikt datum; senaste passen med riktiga siffror.
    const byId = new Map(data.exercises.map((exercise) => [exercise.id, exercise]));
    const byDate = new Map();
    for (const workout of data.workouts) {
      if (!byId.has(workout.exerciseId)) continue;
      if (!byDate.has(workout.date)) byDate.set(workout.date, []);
      byDate.get(workout.date).push(workout);
    }
    const allPasses = [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0]));
    renderTrainingDeleteHistory(allPasses);
    const latestPasses = allPasses.slice(0, passHistoryVisibleCount);
    const historyToggle = allPasses.length > PASS_HISTORY_INITIAL
      ? `<div class="training-history-actions">
        ${latestPasses.length < allPasses.length ? `<button type="button" class="ghost training-history-toggle" data-toggle-training-history="more">${t("Visa fler (", "Show more (")}${latestPasses.length}${t(" av ", " of ")}${allPasses.length})</button>` : ''}
        ${passHistoryVisibleCount > PASS_HISTORY_INITIAL ? t("<button type=\"button\" class=\"ghost training-history-toggle\" data-toggle-training-history=\"collapse\">Visa senaste 5</button>", "<button type=\"button\" class=\"ghost training-history-toggle\" data-toggle-training-history=\"collapse\">Show latest 5</button>") : ''}
      </div>` : '';
    const passesHtml = latestPasses.length
      ? latestPasses.map(([date, workouts]) => {
        const names = [...new Set(workouts.map(
          (workout) => byId.get(workout.exerciseId).name))];
        const workingSets = workouts.reduce(
          (sum, workout) => sum + (Array.isArray(workout.sets) ? workout.sets.length : 0), 0);
        const volume = workouts.reduce((sum, workout) => sum + workoutVolume(workout), 0);
        return `<article class="analysis-pass-item">
          <button type="button" class="training-open-btn" data-open-training-date="${escapeHtml(date)}" aria-haspopup="dialog" aria-label="${t("Visa passet ", "View workout ")}${escapeHtml(formatDate(date))}">
          <span class="analysis-pass-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg></span>
          <span class="analysis-pass-main">
            <strong class="analysis-pass-name">${escapeHtml(formatDate(date))}</strong>
            <span class="analysis-pass-meta muted">${names.length} ${names.length === 1 ? t("övning", "exercise") : t("övningar", "exercises")} · ${workingSets}${t(" arbetsset", workingSets===1?" working set":" working sets")} · ${escapeHtml(formatKg(volume,false))}</span>
          </span>
          ${circleChevron('training-detail-chevron')}
          </button>
        </article>`;
      }).join('')
      : t("<p class=\"empty analysis-pass-empty\">Logga ett pass så visas dina senaste pass här.</p>", "<p class=\"empty analysis-pass-empty\">Log a workout to see your recent workouts here.</p>");
    $('recentTraining').innerHTML = latestPasses.length ? `<h3 class="subhead">${t("Senaste pass", "Recent workouts")}</h3><div class="analysis-pass-list">${passesHtml}</div>${historyToggle}<button type="button" class="ghost training-delete-open" data-open-training-delete aria-haspopup="dialog">${t("Radera pass", "Delete workouts")} <span aria-hidden="true">›</span></button>` : '';
  }

  function trainingPhaseContext() {
    return {getData:()=>data,saveData:()=>saveData(),refresh:()=>render(),today:()=>localDateString(),uid,t,locale:UI_LOCALE,formatDate,toast:showToast,confirm:message=>window.confirm(message)};
  }

  function renderTrainingPhasesPage() {
    if(currentView==='trainingPhases')globalThis.GymloggTrainingPhases?.renderPage($('trainingPhasesContent'),trainingPhaseContext());
  }

  function renderHome() {
    const now = new Date();
    const homeDate = els.homeDate || $('homeDate');
    if (homeDate) {
      const text = new Intl.DateTimeFormat(UI_LOCALE, {
        weekday: 'long', day: 'numeric', month: 'long',
      }).format(now);
      homeDate.textContent = text.charAt(0).toLocaleUpperCase(UI_LOCALE) + text.slice(1);
    }
    renderHomeNextPass();
    renderHomeWeekStats(now);
    globalThis.GymloggTrainingPhases?.renderHome($("homeTrainingPhase"),trainingPhaseContext());
    renderHomeBodyWeight();
    renderHomeLatestProgress();
  }

  function renderHomeNextPass() {
    const target = els.homeNextPass || $('homeNextPass');
    if (!target) return;
    target.hidden = !showHomePass();
    if (target.hidden) return;
    const byId = new Map(sessionExercises().map((exercise) => [exercise.id, exercise]));
    const session = data.activeTemplateSession;
    const sessionTemplate = session ? templateById(session.templateId) : null;
    const { list: templates, today } = homePasses();
    const date = localDateString();
    if (date !== homeDate) { homeDate = date; homeTemplateId = null; }
    const template = templates.find(item => item.id === homeTemplateId) || sessionTemplate || templates[0];
    if (!template) {
      target.innerHTML = `<div class="home-next-pass-top">
          <span class="home-next-pass-eyebrow home-next-pass-pill pill hero-pill">${t("Nästa pass", "Next workout")}</span>
        </div>
        <h3 class="home-next-pass-title">${t("Inget pass planerat", "No workout planned")}</h3>
        <p class="home-next-pass-meta muted">${t("Skapa en mall så visas ditt nästa pass här.", "Create a template to see your next workout here.")}</p>
        <button type="button" class="primary home-next-pass-btn" data-home-goto="#/templates">${t("Skapa mall", "Create template")}</button>`;
      return;
    }
    const isActive = sessionTemplate?.id === template.id;
    const pager = templates.length > 1 ? `<div class="pass-picker">
      <button type="button" data-pass-step="-1" aria-label="${t("Föregående pass", "Previous workout")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <span>${templates.indexOf(template) + 1} / ${templates.length}</span>
      <button type="button" data-pass-step="1" aria-label="${t("Nästa pass", "Next workout")}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
    </div>` : '';
    const exerciseIds = isActive
      ? sessionExerciseIds(session, template) : [...(template.exerciseIds || [])];
    const exercises = exerciseIds.map((id) => byId.get(id)).filter(Boolean);
    const completed = new Set(isActive ? (session.completedExerciseIds || []) : []);
    const doneCount = exercises.filter((exercise) => completed.has(exercise.id)).length;
    // Arbetsset: senaste loggade antal set per övning (loggningens
    // standard är 3 set för en övning som aldrig loggats).
    const workingSets = exercises.reduce((sum, exercise) => {
      const draft = isActive ? draftWorkout(exercise.id, session) : null;
      const latest = latestWorkout(exercise.id);
      return sum + (draft?.sets.length || plannedSets(isActive ? session : template, exercise.id)
        || (Array.isArray(latest?.sets) && latest.sets.length ? latest.sets.length : 3));
    }, 0);
    const meta = `${exercises.length} ${exercises.length === 1 ? t("övning", "exercise") : t("övningar", "exercises")} · ${workingSets}${t(" arbetsset", workingSets===1?" working set":" working sets")}`
      + (isActive ? ` · ${doneCount}${t(" av ", " of ")}${exercises.length}${t(" klara", " complete")}` : '');
    target.innerHTML = `<div class="home-next-pass-top">
        <span class="home-next-pass-eyebrow home-next-pass-pill pill hero-pill">${isActive ? t("Pågående pass", "Workout in progress") : today.includes(template) ? t("Dagens pass", "Today's workout") : t("Nästa pass", "Next workout")}</span>
        ${pager}
      </div>
      <h3 class="home-next-pass-title">${escapeHtml(template.name)}</h3>
      <p class="home-next-pass-meta muted">${escapeHtml(meta)}</p>
      <button type="button" class="primary home-next-pass-btn" data-home-start-template-id="${escapeHtml(template.id)}">${isActive ? t("Fortsätt pass", "Continue workout") : t("Starta pass", "Start workout")}</button>`;
  }

  function renderHomeWeekStats(now = new Date()) {
    const target = els.homeWeekStats || $('homeWeekStats');
    if (!target) return;
    const monday = mondayOf(now);
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(monday);
      date.setDate(date.getDate() + index);
      return localDateString(date);
    });
    const start = days[0];
    const end = days[6];
    const weekWorkouts = data.workouts.filter(
      (workout) => workout.date >= start && workout.date <= end);
    // Ett pass = ett unikt datum den här veckan; arbetsset = alla loggade set.
    const passDates = new Set(weekWorkouts.map((workout) => workout.date));
    const workingSets = weekWorkouts.reduce(
      (sum, workout) => sum + (Array.isArray(workout.sets) ? workout.sets.length : 0), 0);
    const today = localDateString(now);
    const dayLabels = ['M', 'T', t('O', 'W'), 'T', 'F', t('L', 'S'), 'S'];
    const dayNames = [t("måndag", "Monday"), t("tisdag", "Tuesday"), t("onsdag", "Wednesday"), t("torsdag", "Thursday"), t("fredag", "Friday"), t("lördag", "Saturday"), t("söndag", "Sunday")];
    target.innerHTML = `<div class="home-section-heading section-heading">
        <h2 class="home-section-title">${t("Din träning", "Your training")}</h2>
        <a class="home-section-link" href="#/analysis">${t("Visa analys ", "View analysis ")}${circleChevron('home-section-link-chevron')}</a>
      </div>
      <div class="home-week-summary">
        <a class="home-week-stat home-week-open" href="#/week" aria-label="${t("Pass denna vecka", "Workouts this week")}, ${passDates.size}${t(". Visa veckans pass", ". View this week's workouts")}">
          <span class="home-week-stat-label">${t("Pass denna vecka", "Workouts this week")} ${circleChevron('home-week-open-chevron')}</span>
          <strong class="home-week-stat-value">${passDates.size}</strong>
          <div class="home-week-dots" role="list" aria-label="${t("Träningsdagar den här veckan", "Training days this week")}">
            ${days.map((date, index) => {
              const done = passDates.has(date);
              return `<span class="home-week-day${done ? ' is-done done' : ''}${date === today ? ' is-today today' : ''}" role="listitem" aria-label="${dayNames[index]}${done ? t(", tränat", ", trained") : ''}${date === today ? t(", i dag", ", today") : ''}">
                <span class="home-week-day-label" aria-hidden="true">${dayLabels[index]}</span>
                <span class="home-week-dot" aria-hidden="true"></span>
              </span>`;
            }).join('')}
          </div>
        </a>
        <div class="home-week-stat">
          <span class="home-week-stat-label">${t("Arbetsset", "Working sets")}</span>
          <strong class="home-week-stat-value">${workingSets}</strong>
          <span class="home-week-stat-sub muted">${t("Denna vecka", "This week")}</span>
        </div>
      </div>`;
  }

  // Veckodetaljer – samma datum-baserade passbegrepp som på Hem.
  // Planen är en återkommande enhetslokal mallplan, inte historiska snapshots.
  let weekOffset = 0;
  const weekShortDays = [t("Mån", "Mon"), t("Tis", "Tue"), t("Ons", "Wed"), t("Tor", "Thu"), t("Fre", "Fri"), t("Lör", "Sat"), t("Sön", "Sun")];

  function selectedWeek(now = new Date()) {
    const monday = mondayOf(now);
    monday.setDate(monday.getDate() + 7 * weekOffset);
    const dates = Array.from({length: 7}, (_, i) => {
      const date = new Date(monday); date.setDate(date.getDate() + i);
      return localDateString(date);
    });
    const groups = new Map(dates.map(date => [date, []]));
    for (const workout of data.workouts) groups.get(workout.date)?.push(workout);
    const plan = [];
    for (const template of data.templates || []) {
      for (const day of trainingDays(template.id)) {
        const workouts = groups.get(dates[day]);
        // Motsvarande mall-ID är säker match. Äldre, otaggade loggar kan
        // inte säkert kopplas till en mall; de syns som loggat datum nedan.
        const done = workouts.some(w => w.templateId === template.id);
        plan.push({ date: dates[day], day, template, done });
      }
    }
    // Äldre datum kan räknas till planen om endast EN mall är planerad på
    // dagen och alla dess övningar faktiskt finns bland otaggade loggar.
    for (const item of plan) {
      if (item.done || plan.filter(p => p.date === item.date).length !== 1) continue;
      const workouts = groups.get(item.date);
      const untagged = new Set(workouts.filter(w => !w.templateId).map(w => w.exerciseId));
      if (item.template.exerciseIds.length && item.template.exerciseIds.every(id => untagged.has(id))) item.done = true;
    }
    plan.sort((a,b) => a.day - b.day || a.template.name.localeCompare(b.template.name,UI_LOCALE));
    return { monday, dates, groups, plan, today: localDateString(now) };
  }

  function weekIsoLabel(monday) {
    // UTC-kalenderdagar undviker DST-fel runt midnatt. ISO-år = torsdagen.
    const thursday = new Date(Date.UTC(monday.getFullYear(),monday.getMonth(),monday.getDate()+3));
    const year = thursday.getUTCFullYear();
    const week = Math.ceil(((thursday - Date.UTC(year,0,1))/86400000 + 1)/7);
    return `${t("v.", "Wk.")}${week} · ${year}`;
  }

  function weekPassTitle(workouts) {
    // Visa endast verkliga mallkopplingar. Äldre lösa loggar kan matcha
    // en malls övningar av en slump och får aldrig ett påhittat mallnamn.
    const linked = new Map();
    for (const workout of workouts) {
      if (!workout.templateId) continue;
      const snapshot = typeof workout.templateName === 'string' ? workout.templateName.trim() : '';
      if (!linked.has(workout.templateId) || (!linked.get(workout.templateId) && snapshot)) {
        linked.set(workout.templateId, snapshot);
      }
    }
    const names = [...new Set([...linked].map(([id, snapshot]) => snapshot || templateById(id)?.name).filter(Boolean))];
    return names.length ? names.join(' / ') : t("Träningspass", "Workout");
  }

  function renderWeekView() {
    if (currentView !== 'week') return;
    const {monday, dates, groups, plan, today} = selectedWeek();
    const completed = [...groups].filter(([,workouts]) => workouts.length);
    const workingSets = completed.reduce((sum,[,workouts]) => sum+workouts.reduce((n,w)=>n+w.sets.length,0),0);
    const fulfilled = plan.filter(p => p.done).length;
    const pending = plan.filter(p => !p.done);
    const percent = plan.length ? Math.round(100 * fulfilled / plan.length) : 0;
    $('weekHeading').textContent = weekOffset === 0 ? t("Pass denna vecka", "Workouts this week") : t("Veckans pass", "This week's workouts");
    $('weekDateRange').textContent = `${formatShortDate(dates[0])} – ${formatShortDate(dates[6])}`;
    $('weekNumber').textContent = weekIsoLabel(monday) + (weekOffset === 0 ? t(" · Denna vecka", " · This week") : '');
    const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10"/></svg>';
    $('weekSummary').innerHTML = `<div class="week-summary-row"><span>${t("Genomförda pass", "Completed workouts")}</span>${plan.length ? `<strong class="week-accent">${percent}${t("% av planen", "% of plan")}</strong>` : ''}</div>
      <div class="week-total"><strong>${completed.length}</strong><span> ${completed.length===1?t("träningsdag", "training day"):t("träningsdagar", "training days")}</span></div>
      ${plan.length ? `<div class="week-progress" role="progressbar" aria-label="${t("Genomförda planerade pass", "Completed planned workouts")}" aria-valuemin="0" aria-valuemax="${plan.length}" aria-valuenow="${fulfilled}"><i style="width:${percent}%"></i></div><p class="week-plan-stat">${fulfilled}${t(" av ", " of ")}${plan.length}${t(" planerade pass genomförda", " planned workouts complete")}</p>` : ''}
      <div class="week-summary-row week-set-total"><span>${t("Arbetsset", "Working sets")}</span><strong>${workingSets} ${t('set',workingSets===1?'set':'sets')}</strong></div>
      <div class="week-calendar" role="list" aria-label="${t("Veckans träningsdagar", "This week's training days")}">${dates.map((date,i)=>{
        const logged = groups.get(date).length > 0;
        const scheduled = plan.some(p=>p.date===date);
        const state = logged?'logged':scheduled?'planned':'rest';
        return `<div class="week-day ${state}${date===today?' today':''}" role="listitem" aria-label="${escapeHtml(uiWeekday(weekdays[i]))} ${formatShortDate(date)}, ${logged?t("tränat", "trained"):scheduled?t("planerat", "planned"):t("ingen plan", "no plan")}${date===today?t(", i dag", ", today"):''}"><span>${weekShortDays[i]}</span><span class="week-day-marker">${logged?tick:scheduled?'•':'–'}</span><small>${Number(date.slice(-2))}</small></div>`;
      }).join('')}</div>`;
    $('weekCompletedCount').textContent = completed.length;
    $('weekPlannedCount').textContent = pending.length;
    $('weekCompletedList').innerHTML = completed.length ? completed.map(([date,workouts])=>{
      const count = workouts.reduce((n,w)=>n+w.sets.length,0);
      const title = weekPassTitle(workouts);
      const day = dates.indexOf(date);
      return `<button type="button" class="week-pass-row" data-open-training-date="${escapeHtml(date)}" aria-haspopup="dialog" aria-label="${t("Visa ", "View ")}${escapeHtml(title)}, ${formatDate(date)}"><span class="week-pass-date"><span>${weekShortDays[day]}</span><strong>${Number(date.slice(-2))}</strong><span>${escapeHtml(new Intl.DateTimeFormat(UI_LOCALE,{month:'short'}).format(new Date(date+'T00:00:00')))}</span></span><span class="week-pass-main"><strong>${escapeHtml(title)}</strong><small>${workouts.length} ${workouts.length===1?t("övning", "exercise"):t("övningar", "exercises")} · ${count} ${t('set', count===1?'set':'sets')}</small></span><span class="week-pass-tick">${tick}</span>${circleChevron('week-pass-chevron')}</button>`;
    }).join('') : t("<p class=\"week-empty\">Inga sparade pass den här veckan.</p>", "<p class=\"week-empty\">No saved workouts this week.</p>");
    $('weekPlannedList').innerHTML = pending.length ? pending.map(item=>`<button type="button" class="week-planned-row" data-week-template="${escapeHtml(item.template.id)}" data-week-date="${escapeHtml(item.date)}" aria-haspopup="dialog" aria-label="${t("Visa mall ", "View template ")}${escapeHtml(item.template.name)}, ${escapeHtml(formatDate(item.date))}"><span class="week-pass-main"><strong>${escapeHtml(item.template.name)}</strong><small>${weekShortDays[item.day]} ${escapeHtml(formatShortDate(item.date))}</small></span><span class="week-plan-badge${item.date<today?' overdue':''}">${item.date<today?(groups.get(item.date).length?t("Ej matchat", "Not matched"):t("Ej loggat", "Not logged")):t("Planerat", "Planned")}</span>${circleChevron('week-pass-chevron')}</button>`).join('') : `<p class="week-empty">${plan.length?t("Alla planerade pass är genomförda.", "All planned workouts are complete."):t("Inga planerade pass. Koppla träningsdagar till dina passmallar.", "No planned workouts. Assign training days to your workout templates.")}</p>`;
    $('weekPlanNote').textContent = plan.length ? t("Planen utgår från ditt nuvarande veckoschema. Flera loggar på samma datum visas som en träningsdag.", "The plan uses your current weekly schedule. Multiple logs on the same date count as one training day.") : t("Träningsdagar hämtas från sparade övningsloggar.", "Training days come from saved exercise logs.");
  }

  $('weekPrev')?.addEventListener('click', () => { weekOffset--; renderWeekView(); });
  $('weekNext')?.addEventListener('click', () => { weekOffset++; renderWeekView(); });
  $('homeWeekStats')?.addEventListener('click', event => {
    if (event.target.closest('.home-week-open')) overviewScrollY = window.scrollY;
  });

  function renderHomeLatestProgress() {
    const target = els.homeLatestProgress || $('homeLatestProgress');
    if (!target) return;
    const top = topProgressionEntries(2);
    const rows = top.length
      ? top.map((entry) => progressionRowHtml(
        'home-progress', 'data-home-exercise-id', entry)).join('')
      : t("<p class=\"empty home-progress-empty\">Logga ett pass så visas dina senaste framsteg här.</p>", "<p class=\"empty home-progress-empty\">Log a workout to see your latest progress here.</p>");
    target.innerHTML = `<div class="home-section-heading section-heading">
        <h2 class="home-section-title">${t("Senaste framsteg", "Latest progress")}</h2>
      </div>
      <div class="home-progress-list">${rows}</div>`;
  }

  // Derive the current weekly plan from the same existing weekday schedule
  // as Pass plus workouts actually started/saved on an unscheduled day.
  // Never create a workout or cardio log from planning.
  function cardioWeekModel(){
    const api=globalThis.GymloggCardioPlans;
    if(!api)return {rows:[],conditional:[]};
    const monday=mondayOf(new Date()),dates=Array.from({length:7},(_,i)=>{const d=new Date(monday);d.setDate(monday.getDate()+i);return localDateString(d);});
    const idsByDate=new Map(dates.map(date=>[date,new Set()]));
    const known=new Set((data.templates||[]).map(template=>template.id));
    for(const template of data.templates||[])for(const day of trainingDays(template.id))idsByDate.get(dates[day])?.add(template.id);
    for(const workout of data.workouts||[])if(known.has(workout.templateId))idsByDate.get(workout.date)?.add(workout.templateId);
    const session=data.activeTemplateSession;
    if(session&&known.has(session.templateId))idsByDate.get(session.date)?.add(session.templateId);
    const done=new Set((data.cardioEntries||[]).filter(row=>row.planId&&idsByDate.has(row.date)).map(row=>row.date+'|'+row.planId));
    const rows=[],matchedPlans=new Set();
    for(const date of dates){
      const ids=[...idsByDate.get(date)];
      for(const plan of api.matchingPlans(data.cardioPlans||[],date,ids)){
        rows.push({date,plan,templateIds:api.matchingTemplateIds(plan,date,ids),done:done.has(date+'|'+plan.id)});
        matchedPlans.add(plan.id);
      }
    }
    const conditional=(data.cardioPlans||[]).filter(plan=>!matchedPlans.has(plan.id)&&(plan.templateIds||[]).some(id=>known.has(id)))
      .map(plan=>({plan,templateIds:plan.templateIds.filter(id=>known.has(id))}));
    return {rows,conditional};
  }
  function cardioContext() {
    let weekly=null;
    const week=()=>weekly||(weekly=cardioWeekModel());
    return {getData:()=>data,t,locale:UI_LOCALE,localDate:localDateString,formatDate,uid,saveData,
      refresh:render,showToast,feedbackHaptic,profile:DATA_PROFILE,locked:()=>document.body.classList.contains('account-required'),
      getRecoveryHistory:()=>loadGarminHistory(),getGarminCache:()=>loadGarminCache(),
      getPlannedCardioWeek:()=>week().rows,getConditionalCardioPlans:()=>week().conditional};
  }
  function cardioPlansContext() {
    return {...cardioContext(),showToast,toast:showToast,confirm:message=>window.confirm(message),
      openPlanLog:plan=>globalThis.GymloggCardio?.openPlan(plan,{date:localDateString()})};
  }

  function renderCardioPlansPage() {
    if(currentView==='cardioPlans')globalThis.GymloggCardioPlans?.render($('cardioPlansScreen'),cardioPlansContext());
  }

  function cardioSuggestionContext(surface) {
    if(surface==='run'){
      const session=data.activeTemplateSession;
      if(!session||!templateById(session.templateId))return null;
      return {date:session.date,templateIds:[session.templateId],explicitTemplateId:session.templateId};
    }
    const today=localDateString(),ids=new Set(homePasses().today.map(template=>template.id));
    const known=new Set((data.templates||[]).map(template=>template.id));
    const session=data.activeTemplateSession;
    if(session?.date===today&&known.has(session.templateId))ids.add(session.templateId);
    for(const workout of data.workouts||[])if(workout.date===today&&known.has(workout.templateId))ids.add(workout.templateId);
    return {date:today,templateIds:[...ids],explicitTemplateId:null};
  }

  const cardioSuggestionPages={home:{key:'',count:3},run:{key:'',count:3}};
  function cardioSuggestions(surface,context=cardioSuggestionContext(surface)){
    const api=globalThis.GymloggCardioPlans;
    if(!api||!context)return [];
    return api.matchingPlans(data.cardioPlans||[],context.date,context.templateIds);
  }
  function renderCardioSuggestions(){
    const api=globalThis.GymloggCardioPlans;if(!api)return;
    for(const surface of ['home','run']){
      const context=cardioSuggestionContext(surface),host=surface==='home'?$('cardioHome'):$('templateRunCardio');
      if(!host)continue;
      host.querySelector(':scope > .cardio-plan-suggestions')?.remove();
      const plans=cardioSuggestions(surface,context);
      if(!context||!plans.length){if(surface==='run')host.hidden=true;continue;}
      if(surface==='run')host.hidden=false;
      const state=cardioSuggestionPages[surface],key=context.date+'|'+context.templateIds.join(',');
      if(state.key!==key){state.key=key;state.count=3;}
      const done=new Set((data.cardioEntries||[]).filter(row=>row.date===context.date&&row.planId).map(row=>row.planId));
      const rows=plans.slice().sort((a,b)=>Number(done.has(a.id))-Number(done.has(b.id))).slice(0,state.count);
      const wrapper=document.createElement('section');wrapper.className='cardio-plan-suggestions';
      wrapper.innerHTML=`<h3>${surface==='home'?t('Planerad cardio idag','Planned cardio today'):t('Planerad cardio','Planned cardio')}</h3>${rows.map(plan=>{
        const title=api.activityName(plan,t),settings=api.formatSettings(plan,t,UI_LOCALE);
        const info=[Number.isInteger(plan.durationMinutes)?plan.durationMinutes+' min':'',settings].filter(Boolean).join(' · ');
        return `<div class="cardio-plan-suggestion-row"><span><strong>${escapeHtml(title)}</strong>${info?`<small>${escapeHtml(info)}</small>`:''}</span>${done.has(plan.id)?`<span class="cardio-plan-done">${t('Loggad','Logged')} ✓</span>`:`<button type="button" class="ghost" data-cardio-suggest-plan="${escapeHtml(plan.id)}" data-cardio-suggest-surface="${surface}">${t('Logga','Log')}</button>`}</div>`;
      }).join('')}${plans.length>rows.length?`<button class="ghost cardio-plan-more" type="button" data-cardio-suggest-more="${surface}">${t('Visa fler','Show more')} (${rows.length}/${plans.length})</button>`:''}`;
      if(surface==='home'){const before=host.querySelector('.cardio-home-add');host.insertBefore(wrapper,before||null);}
      else host.appendChild(wrapper);
    }
  }

  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-cardio-suggest-plan],[data-cardio-suggest-more]');
    if(!button||document.body.classList.contains('account-required'))return;
    if(button.dataset.cardioSuggestMore){
      const surface=button.dataset.cardioSuggestMore;
      if(cardioSuggestionPages[surface]){cardioSuggestionPages[surface].count+=5;renderCardioSuggestions();}
      return;
    }
    const surface=button.dataset.cardioSuggestSurface,context=cardioSuggestionContext(surface);
    const plan=cardioSuggestions(surface,context).find(p=>p.id===button.dataset.cardioSuggestPlan);
    if(!plan||!context)return;
    const matched=globalThis.GymloggCardioPlans.matchingTemplateIds(plan,context.date,context.templateIds).filter(id=>templateById(id));
    // Day-only home suggestions do not infer a workout. A single explicitly
    // linked scheduled template is a proposed association, editable in the log.
    const templateId=context.explicitTemplateId||(matched.length===1?matched[0]:null);
    const template=templateId?templateById(templateId):null;
    globalThis.GymloggCardio?.openPlan(plan,{date:context.date,...(template?{templateId:template.id,templateName:template.name}:{})});
  });

  function renderCardioUI() {
    globalThis.GymloggCardio?.render(cardioContext());
    renderCardioSuggestions();
  }

  function render() {
    makeRenderIndexes();
    try {
      if ($('trainingDetailDialog')?.open) {
        if (weekTemplatePreview && !renderWeekTemplatePreview(weekTemplatePreview)) closeTrainingDetail();
        else if (trainingDetailDate && !renderTrainingDetail(trainingDetailDate)) closeTrainingDetail();
      }
      for (const renderPart of [renderCardioUI, renderHome, renderCardioPlansPage, renderTrainingPhasesPage, renderWeekView, renderCategories, renderPhase2Dashboard, renderPeriodComparePage, renderAnalysisDetailPage, renderAnalysisExtra, renderTemplates, renderTemplateRun, renderDetail, renderLog, renderProgression, renderHistory, renderBodyWeight]) {
        try { renderPart(); } catch { /* keep other views rendering */ }
      }
    } finally { renderWorkoutIndex = renderDateIndex = renderExerciseIndex = renderRecordEventCache = null; }
  }

  const setReferenceByContainer = new WeakMap();
  function setRirOptions(value) {
    const current=normalizeRir(value);
    const options=Array.from({length:21},(_,i)=>i/2);
    return '<option value="">–</option>'+options.map(rir=>`<option value="${rir}" ${rir===current?'selected':''}>${numberFormat.format(rir)}</option>`).join('');
  }

  function exerciseForSetContainer(container) {
    if (container === els.quickLogSets) return sessionExercises().find(e => e.id===quickLogExerciseId);
    if (container === els.editWorkoutSets) {
      const exerciseId = data.workouts.find(w => w.id===editWorkoutId)?.exerciseId;
      return data.exercises.find(e => e.id===exerciseId);
    }
    if (container === els.setsContainer) return selectedExercise();
    if (exerciseLogPanel && container === exerciseLogRefs().sets) return data.exercises.find(e => e.id===openExerciseLogId);
    return null;
  }

  function renumberSets(container = els.setsContainer) {
    if (!container) return;
    const weightStep = exerciseWeightStep(exerciseForSetContainer(container));
    [...container.querySelectorAll('.set-row')].forEach((row, index) => {
      const number = index + 1;
      row.querySelector('.set-number').textContent = `Set ${number}`;
      const rirControl=row.querySelector('.set-rir');
      if(rirControl) rirControl.setAttribute('aria-label',`${t("RIR för set ", "RIR for set ")}${number}${t(" (valfritt)", " (optional)")}`);
      const reference=row.querySelector('.set-reference');
      const prior=setReferenceByContainer.get(container);
      if(reference) reference.textContent=prior?.sets[index]?`${prior.referenceReason?t('Tidigare loggat: ','Previously logged: '):t("Förra: ", "Previous: ")}${setResultText(prior.sets[index],prior).replace(/RIR /g,"RIR\u00a0")}${prior.referenceReason?' · '+comparisonReasonText(prior.referenceReason):''}`:t("Förra: –", "Previous: –");
      row.querySelector('.set-options-toggle')?.setAttribute('aria-label',t('Alternativ för set ','Options for set ')+number);
      row.querySelector('.remove-set-btn')
        .setAttribute('aria-label', `${t("Ta bort set ", "Remove set ")}${number}`);
      row.querySelector('.reps')
        .setAttribute('aria-label', `${t("Reps för set ", "Reps for set ")}${number}`);
      row.querySelector('.weight')
        .setAttribute('aria-label', `${t("Vikt i kilogram för set ", "Weight in kilograms for set ")}${number}`);
      row.querySelectorAll('.stepper-btn').forEach((button) => {
        const fieldLabel = button.dataset.field === 'weight' ? t("vikt", "weight") : 'reps';
        const isWeight = button.dataset.field === 'weight';
        const negative = Number(button.dataset.step) < 0;
        const direction = negative ? t("Minska", "Decrease") : t("Öka", "Increase");
        if (isWeight) button.dataset.step = String(negative ? -weightStep : weightStep);
        button.setAttribute('aria-label', `${direction} ${fieldLabel}${t(" för set ", " for set ")}${number}${isWeight?' ('+formatKg(weightStep)+')':''}`);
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
        <button type="button" class="remove-set-btn" aria-label="${t("Ta bort set", "Remove set")}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg><span>${t("Ta bort", "Remove")}</span></button>
      </div>
      <div class="set-fields">
        <div class="field-control">
          <label for="${repsId}">Reps</label>
          <button type="button" class="stepper-btn" data-field="reps" data-step="-1" aria-label="${t("Minska reps", "Decrease reps")}">−</button>
          <input id="${repsId}" class="reps" type="${container === els.quickLogSets && quickLogOnSaved ? 'text' : 'number'}" min="1" step="1" inputmode="numeric" placeholder="8" value="${escapeHtml(values.reps ?? '')}">
          <button type="button" class="stepper-btn" data-field="reps" data-step="1" aria-label="${t("Öka reps", "Increase reps")}">+</button>
        </div>
        <div class="field-control">
          <label for="${weightId}">${t("Vikt (kg)", "Weight (kg)")}</label>
          <button type="button" class="stepper-btn" data-field="weight" data-step="-2.5" aria-label="${t("Minska vikt", "Decrease weight")}">−</button>
          <input id="${weightId}" class="weight" type="text" inputmode="decimal" placeholder="60" value="${escapeHtml(formatWeightInput(values.weight ?? ''))}">
          <button type="button" class="stepper-btn" data-field="weight" data-step="2.5" aria-label="${t("Öka vikt", "Increase weight")}">+</button>
        </div>
      </div>`;
    const fields = row.querySelector('.set-fields');
    fields.prepend(fields.lastElementChild);
    const extra=document.createElement('div');
    extra.className='set-extra';
    extra.innerHTML=`<span class="set-reference"></span><label class="set-rir-label">RIR <select class="set-rir">${setRirOptions(values.rir)}</select></label>`;
    row.append(extra);
    const rest = document.createElement('details');
    rest.className = 'set-rest-details';
    const initialRest = normalizeRestSeconds(values.restSeconds);
    rest.innerHTML = `<summary>${t('Vila före set', 'Rest before set')}${initialRest!==null?' · '+initialRest+' s':''}</summary><label>${t('Faktisk vila (sekunder, valfritt)', 'Actual rest (seconds, optional)')} <input class="set-rest-seconds" type="${container === els.quickLogSets && quickLogOnSaved ? 'text' : 'number'}" inputmode="numeric" min="0" max="86400" step="1" value="${initialRest??''}" placeholder="–"></label>`;
    rest.querySelector('input').addEventListener('input', event => {
      const value = rawRestNumber(event.target);
      rest.querySelector('summary').textContent = t('Vila före set', 'Rest before set') + (normalizeRestSeconds(value)!==null?' · '+value+' s':'');
    });
    row.append(rest);
    if (container === els.quickLogSets) {
      // Reuse the original inputs and event handlers in the compact sheet.
      const options = document.createElement('button');
      options.type = 'button';
      options.className = 'set-options-toggle';
      options.setAttribute('aria-expanded','false');
      options.innerHTML = '<span class="set-options-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></span>';
      const head = row.querySelector('.set-row-head');
      options.prepend(head.querySelector('.set-number'));
      const panel = document.createElement('div');
      panel.className = 'set-options-panel';
      panel.id = 'set-options-'+setRowCounter;
      panel.hidden = true;
      options.setAttribute('aria-controls',panel.id);
      panel.append(rest,head.querySelector('.remove-set-btn'));
      head.replaceWith(options);
      extra.replaceWith(extra.querySelector('.set-reference'),extra.querySelector('.set-rir-label'));
      for (const control of fields.querySelectorAll('.field-control')) {
        const label = control.querySelector('label');
        label.textContent = control.querySelector('.weight') ? 'Kg' : 'Reps';
        const value = document.createElement('div');
        value.className = 'compact-set-value';
        const input = control.querySelector('input');
        input.before(value); value.append(label,input);
      }
      const rirLabel=row.querySelector('.set-rir-label');
      rirLabel.firstChild.remove();
      const caption=document.createElement('span'); caption.textContent='RIR'; rirLabel.prepend(caption);
      row.append(panel);
      options.addEventListener('click', () => {
        panel.hidden=!panel.hidden;
        options.setAttribute('aria-expanded',String(!panel.hidden));
      });
    }
    container.appendChild(row);
    renumberSets(container);
    return row;
  }

  function resetSets(sets = null, container = els.setsContainer, referenceWorkout = null) {
    if (!container) return;
    invalidateSetUndo(container);
    if(referenceWorkout) setReferenceByContainer.set(container,referenceWorkout);
    else setReferenceByContainer.delete(container);
    container.innerHTML = '';
    // Exakt antal rader som angivna sets: förra passet med 2 sets ger 2 rader.
    if (Array.isArray(sets) && sets.length) {
      sets.forEach((set) => createSetRow({ reps: set?.reps ?? '', weight: set?.weight ?? '', rir:set?.rir, restSeconds:set?.restSeconds }, container));
    } else { createSetRow({}, container); createSetRow({}, container); createSetRow({}, container); }
  }

  function prefillSetsFromLatest(exercise, container = els.setsContainer, referenceWorkout = undefined) {
    const latest = referenceWorkout !== undefined ? referenceWorkout : exercise ? latestWorkout(exercise.id) : null;
    const previousSets = Array.isArray(latest?.sets) && latest.sets.length
      ? latest.sets.map((set) => ({ reps: set.reps, weight: set.weight }))
      : null;
    resetSets(previousSets, container, latest);
    return latest;
  }

  function rawRestNumber(input) { return input?.type === 'text' ? (/^\d+$/.test(input.value.trim()) ? Number(input.value) : NaN) : input?.valueAsNumber; }

  function parseSetRow(row, index, strictSession = false) {
    const repsInput = row.querySelector('.reps');
    const weightInput = row.querySelector('.weight');
    const repsValue = repsInput.value.trim();
    const weightValue = weightInput.value.trim();
    const rirInput = row.querySelector('.set-rir');
    const restInput = row.querySelector('.set-rest-seconds');
    const rawRest = restInput?.value ?? '';
    // A genuinely empty planned placeholder is not a set. Any entered
    // value requires a complete valid set; do not silently drop partial data.
    if (!repsInput.validity.badInput && !restInput?.validity.badInput &&
        !repsValue && !weightValue && !rirInput?.value && !rawRest) {
      repsInput.removeAttribute('aria-invalid');
      weightInput.removeAttribute('aria-invalid');
      restInput?.removeAttribute('aria-invalid');
      return undefined;
    }
    const reps = /^\d+$/.test(repsValue) ? Number(repsValue) : NaN;
    if (repsInput.validity.badInput || !Number.isInteger(reps) || reps <= 0 || (strictSession && reps > 1000)) {
      markInvalid(repsInput, `${t("Kontrollera reps i set ", "Check reps in set ")}${index + 1}${strictSession?t(": 1–1000 reps.", ": 1–1000 reps."):t(": minst 1 rep.", ": at least 1 rep.")}`);
      return null;
    }
    const weight = parseDecimal(weightValue);
    if (!Number.isFinite(weight) || weight < 0 || (strictSession && weight > 2000)) {
      markInvalid(weightInput, `${t("Kontrollera vikt i set ", "Check weight in set ")}${index + 1}${(strictSession?t(": 0–2000 kg.", ": 0–2000 kg."):t(": minst 0 kg, decimalkomma går bra.", ": at least 0 kg; a decimal point or comma is accepted."))}`);
      return null;
    }
    repsInput.removeAttribute('aria-invalid');
    weightInput.removeAttribute('aria-invalid');
    const rir=normalizeRir(rirInput?.value);
    const restSeconds = normalizeRestSeconds(rawRestNumber(restInput));
    if (restInput && (restInput.validity.badInput || (rawRest!=='' && restSeconds===null))) {
      const panel = restInput.closest('.set-options-panel');
      if (panel) {
        panel.hidden=false;
        row.querySelector('.set-options-toggle').setAttribute('aria-expanded','true');
      }
      restInput.closest('details').open = true;
      markInvalid(restInput, t('Ange vilan i hela sekunder (0–86400).', 'Enter rest in whole seconds (0–86400).'));
      return null;
    }
    return { reps, weight, ...(rir!==null?{rir}:{}), ...(restSeconds!==null?{restSeconds}:{}) };
  }

  function parseSets(container) {
    const sets = [];
    const strictSession = container === els.quickLogSets && Boolean(quickLogOnSaved);
    const rows = container ? [...container.querySelectorAll('.set-row')] : [];
    for (const [index,row] of rows.entries()) {
      const set = parseSetRow(row,index,strictSession);
      if (set === null) return null;
      if (set !== undefined) sets.push(set);
    }
    if (!sets.length) {
      const firstReps = container?.querySelector('.reps');
      if (firstReps) markInvalid(firstReps, t("Fyll i minst ett giltigt set.", "Enter at least one valid set."));
      else showToast(t("Fyll i minst ett giltigt set.", "Enter at least one valid set."));
      return null;
    }
    return sets;
  }

  function prefillSetsForSelected() {
    const exercise = selectedExercise();
    const today = localDateString();
    const todaysWorkout = exercise ? workoutForDate(exercise.id, today) : null;
    if (els.workoutDate) {
      els.workoutDate.value = today;
      els.workoutDate.removeAttribute('aria-invalid');
    }
    resetWeightNextInput($('logIncreaseWeightNext'), $('logWeightReminder'), exercise?.id, today, todaysWorkout);
    if (els.workoutNote) els.workoutNote.value = todaysWorkout?.note || '';
    if (els.workoutRir) {
      els.workoutRir.value = normalizeRir(todaysWorkout?.rir) === null
        ? '' : String(normalizeRir(todaysWorkout.rir));
    }
    if (els.exerciseNote) els.exerciseNote.value = exercise ? normalizeNote(exercise.note) : '';
    if (todaysWorkout) resetSets(todaysWorkout.sets,els.setsContainer,comparableWorkout(exercise.id,today,todaysWorkout.templateId,analysisLoadType(todaysWorkout)).workout);
    else prefillSetsFromLatest(exercise,els.setsContainer,exercise?comparableWorkout(exercise.id,today).workout:null);
  }

  function showView(view) {
    if(currentView==='account'&&view!=='account'&&!backupRestoreBusy)resetBackupSecurity();
    if (view !== currentView) {
      invalidateSetUndo();
      if (!$('templateEditorBackdrop').hidden && !templateEditorSaving) { weekTemplateEditorResume = null; closeTemplateEditor(); }
    }
    if (view !== 'exercise') {phaseCloseFilter(false);exerciseMarkerClose(false,true);}
    if (view !== 'templates' && $('trainingDeleteDialog')?.open) closeTrainingDeleteDialog();
    if (currentView === 'week' && view !== 'week') {
      if (weekTemplateEditorResume) {
        weekTemplateEditorResume = null;
        if (!$('templateEditorBackdrop').hidden) closeTemplateEditor();
      }
      if (weekTemplatePreview) closeTrainingDetail();
    }
    if (currentView === 'trainingPhases' && view !== 'trainingPhases') globalThis.GymloggTrainingPhases?.leave($('trainingPhasesContent'));
    if (view!==currentView&&($('cardioDialog')?.open||currentView==='cardio'))globalThis.GymloggCardio?.leave();
    if (currentView==='cardioPlans'&&view!=='cardioPlans')globalThis.GymloggCardioPlans?.leave($('cardioPlansScreen'));
    if (view === 'cardio' && currentView !== 'cardio') globalThis.GymloggCardio?.reset();
    if (view === 'overview' && currentView !== view) homeTemplateId = null;
    if(currentView==='weight'&&view!=='weight'&&$('bodyWeightDialog')?.open)$('bodyWeightDialog').close();
    currentView = view;
    if (els.overviewView) { els.overviewView.hidden = view !== 'overview'; els.overviewView.style.setProperty('display', view !== 'overview' ? 'none' : 'grid', 'important'); }
    if (els.categoriesView) els.categoriesView.hidden = view !== 'categories';
    if (els.exerciseView) els.exerciseView.hidden = view !== 'exercise';
    if (els.stopwatchView) els.stopwatchView.hidden = view !== 'stopwatch';
    const garminView = els.garminView || $('viewGarmin');
    if (garminView) garminView.hidden = view !== 'garmin';
    const bodyWeightView = $('bodyWeightView');
    if (bodyWeightView) bodyWeightView.hidden = view !== 'weight';
    const templatesView = els.templatesView || $('templatesView');
    const templateRunView = els.templateRunView || $('templateRunView');
    if (templatesView) templatesView.hidden = view !== 'templates';
    if (templateRunView) templateRunView.hidden = view !== 'templateRun';
    const weekView = $('weekView');
    if (weekView) weekView.hidden = view !== 'week';
    const trainingPhasesView = $('trainingPhasesView');
    if (trainingPhasesView) trainingPhasesView.hidden = view !== 'trainingPhases';
    const cardioView = $('cardioView');
    if(cardioView)cardioView.hidden=view!=='cardio';
    const cardioPlansView=$('cardioPlansView');if(cardioPlansView)cardioPlansView.hidden=view!=='cardioPlans';
    const analysisView = els.analysisView || $('analysisView');
    const accountView = els.accountView || $('accountView');
    if (analysisView) analysisView.hidden = view !== 'analysis';
    const periodCompareView = $('periodCompareView');
    if (periodCompareView) periodCompareView.hidden = view !== 'periodCompare';
    const analysisDetailView=$('analysisDetailView');
    if(analysisDetailView)analysisDetailView.hidden=view!=='analysisDetail';
    if (accountView) accountView.hidden = view !== 'account';
    document.querySelectorAll('main .view').forEach((el) => { el.style.setProperty('display', el.hidden ? 'none' : 'grid', 'important'); });
    // v100: Analys bor på navStopwatch (ID oförändrat); Konto har ingen
    // aktiv bottennav. Stoppursrouten delar samma navpost som Analys.
    const activeTab = view === 'exercise' ? ((returnView === 'analysis'||returnView==='analysisDetail'||returnView==='periodCompare') ? 'stopwatch' : returnView === 'templateRun' ? 'templates' : returnView)
      : (view === 'cardio' || view === 'cardioPlans') ? (globalThis.GymloggCardio?.originTab()||'templates')
      : view === 'templateRun' ? 'templates'
      : (view === 'week' || view === 'trainingPhases') ? 'overview'
      : view === 'weight' ? (location.hash==='#/hem/vikt'?'overview':'garmin')
      : view === 'analysis' || view === 'periodCompare' || view === 'analysisDetail' || view === 'stopwatch' ? 'stopwatch'
      : view === 'account' ? null
      : view;
    for (const [el, tab] of [[els.navOverview, 'overview'], [els.navCategories, 'categories'], [els.navTemplates || $('navTemplates'), 'templates'], [els.navGarmin || $('navGarmin'), 'garmin'], [els.navStopwatch, 'stopwatch']]) {
      if (!el) continue;
      const isActive = tab === activeTab;
      el.classList.toggle('active', isActive);
      if (isActive) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    }
    if(view==='exercise')renderExerciseBack();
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
    if(quickLogExerciseId&&!els.quickLogBackdrop.hidden&&quickLogOnSaved&&!closeQuickLog()) {
      const session=data.activeTemplateSession;
      if(session)window.history.replaceState(null,'','#/templates/'+encodeURIComponent(session.templateId)+'/run');
      return;
    }
    invalidateSetUndo();
    const verifyMatch = window.location.hash.match(/^#\/verify(?:\?(.+))?$/);
    if (verifyMatch) { openVerificationView(verifyMatch[1] || ''); return; }
    if (landingMode === 'verify') { verificationToken = ''; authOverlay = false; showLandingMode('login',{focus:false}); renderAccount(); }
    const resetMatch = window.location.hash.match(/^#\/reset(?:\?(.+))?$/);
    if (resetMatch) {
      openResetView(resetMatch[1] || '');
      return;
    }
    if (landingMode === 'reset') {
      clearPasswordReset();
      authOverlay = false;
      showLandingMode('login', { focus: false });
      renderAccount();
    }
    // Deep links cannot open training views until a session is available.
    if (document.body.classList.contains('account-required')) return;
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
        historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
        saveData();
      }
      setLogExpanded(pendingDetailFocus === 'reps');
      render();
      prefillSetsForSelected();
      showView('exercise');
      window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
      window.requestAnimationFrame(focusDetail);
      return;
    }
    const templateRunMatch = window.location.hash.match(/^#\/templates\/([^/]+)\/run$/);
    if (templateRunMatch) {
      let templateId = templateRunMatch[1];
      try { templateId = decodeURIComponent(templateId); } catch { /* keep raw */ }
      const template = templateById(templateId);
      if (!template) {
        window.history.replaceState(null, '', '#/templates');
        showView('templates'); render(); return;
      }
      if (data.activeTemplateSession && data.activeTemplateSession.templateId !== template.id) {
        window.history.replaceState(null, '', '#/templates/' + encodeURIComponent(data.activeTemplateSession.templateId) + '/run');
        handleRoute(); return;
      }
      if (!data.activeTemplateSession) {
        // A deep link may start a pass, but don't expose the logging screen
        // until its session identity is durably stored.
        window.history.replaceState(null,'','#/templates');showView('templates');render();
        startTemplate(template.id);return;
      }
      showView('templateRun'); render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        (els.templateRunHeading || $('templateRunHeading'))?.focus?.({ preventScroll: true });
      });
      return;
    }
    if(window.location.hash==='#/cardio/plans'){
      showView('cardioPlans');render();
      window.scrollTo({left:0,top:0,behavior:'instant'});
      $('cardioPlansHeading')?.focus({preventScroll:true});
      return;
    }
    if (window.location.hash === '#/cardio' || window.location.hash === '#/cardio/new') {
      const add=window.location.hash.endsWith('/new');
      if(add)window.history.replaceState(null,'','#/cardio');
      showView('cardio');render();
      window.scrollTo({left:0,top:0,behavior:'instant'});
      if(add)globalThis.GymloggCardio?.open();
      else $('cardioHeading')?.focus({preventScroll:true});
      // A configured Garmin connection reuses its existing throttled overview
      // endpoint, only when the cached data is stale.
      if(loadGarminSettings()){
        const fetchedAt=Date.parse(loadGarminCache()?.fetchedAt||'');
        if(!Number.isFinite(fetchedAt)||Date.now()-fetchedAt>GARMIN_AUTO_REFRESH_MS)
          window.setTimeout(()=>refreshGarminOverview({automatic:true}),0);
      }
      return;
    }
    if (window.location.hash === '#/training-phases') {
      showView('trainingPhases'); render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        $('trainingPhasesHeading')?.focus({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/week') {
      if (currentView !== 'week') weekOffset = 0;
      showView('week'); render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        $('weekHeading')?.focus({ preventScroll: true });
      });
      return;
    }
    const analysisDetailMatch=window.location.hash.match(/^#\/analysis\/(progress|volume|sets)$/);
    if(analysisDetailMatch){
      const key=analysisDetailMatch[1],returning=currentView==='exercise'&&returnView==='analysisDetail'&&analysisDetailKey===key;
      if(currentView==='analysis')analysisPeriodReturnScroll=window.scrollY;
      if(!returning)analysisDetailScroll=0;
      analysisDetailKey=key;showView('analysisDetail');render();
      window.requestAnimationFrame(()=>{
        window.scrollTo({left:0,top:returning?analysisDetailScroll:0,behavior:'instant'});
        $('analysisDetailHeading')?.focus({preventScroll:true});
      });
      return;
    }
    if (window.location.hash === '#/analysis/period') {
      if(currentView==='analysis')analysisPeriodReturnScroll=window.scrollY;
      showView('periodCompare');render();
      window.requestAnimationFrame(() => {
        window.scrollTo({left:0,top:0,behavior:'instant'});
        $('periodCompareHeading')?.focus({preventScroll:true});
      });
      return;
    }
    if (window.location.hash === '#/analysis') {
      const returningFromCompare=currentView==='periodCompare'||currentView==='analysisDetail';
      const shortcut=currentView==='exercise'&&returnView==='analysis'?analysisShortcutReturn:null;
      const returnKey=currentView==='analysisDetail'?analysisDetailKey:'compare';
      showView('analysis'); render();
      window.requestAnimationFrame(() => {
        if(currentView!=='analysis'||window.location.hash!=='#/analysis')return;
        window.scrollTo({ left: 0, top: shortcut?shortcut.scrollY:returningFromCompare?analysisPeriodReturnScroll:0, behavior: 'instant' });
        const heading=(els.analysisView || $('analysisView'))?.querySelector('h1, h2, [tabindex="-1"]');
        if(shortcut){
          const trigger=[...($('analysisContent')?.querySelectorAll('[data-analysis-exercise-id]')||[])].find(el=>el.dataset.analysisExerciseId===shortcut.id);
          (trigger||heading)?.focus({preventScroll:true});
        }else if(returningFromCompare)$('analysisContent')?.querySelector('.phase2-section-link[data-phase2-key="'+returnKey+'"]')?.focus({preventScroll:true});
        else heading?.focus({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/account') {
      showView('account'); render();
      try { renderAccount(); } catch { /* kontostatus uppdateras av initAccount */ }
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        (els.accountView || $('accountView'))?.querySelector('h1, h2, [tabindex="-1"]')?.focus?.({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/templates') {
      showView('templates'); render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: Math.max(0, templatesScrollY), behavior: 'instant' });
        (els.templatesHeading || $('templatesHeading'))?.focus?.({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/garmin/vikt' || window.location.hash === '#/vikt' || window.location.hash === '#/hem/vikt') {
      if(window.location.hash==='#/hem/vikt'&&currentView==='overview')overviewScrollY=window.scrollY;
      showView('weight');
      render();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        $('bodyWeightHeading')?.focus?.({ preventScroll: true });
      });
      return;
    }
    if (window.location.hash === '#/garmin') {
      showView('garmin');
      render();
      openGarminView();
      window.requestAnimationFrame(() => {
        window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        (els.garminHeading || $('garminHeading'))?.focus?.({ preventScroll: true });
      });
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

  async function openExercise(id, { focus = 'heading', analysisShortcut = false } = {}) {
    if (!data.exercises.some((exercise) => exercise.id === id)) return false;
    // Keep the dashboard origin distinct from the existing analysis detail
    // and period-comparison return positions. Touch activation need not focus
    // the clicked button, so the caller explicitly identifies the shortcut.
    const shortcut=analysisShortcut&&currentView==='analysis'?{id,scrollY:window.scrollY}:null;
    if (['overview', 'categories', 'templates', 'templateRun', 'analysis', 'analysisDetail', 'periodCompare'].includes(currentView)) {
      returnView = currentView;
      if (currentView === 'overview') overviewScrollY = window.scrollY;
      else if (currentView === 'categories') categoriesScrollY = window.scrollY;
      else if (currentView === 'templates') templatesScrollY = window.scrollY;
      else if (currentView === 'analysisDetail') analysisDetailScroll = window.scrollY;
    }
    data.selectedExerciseId = id;
    historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    pendingDetailFocus = focus;
    if (!await saveData()) return false;
    analysisShortcutReturn=shortcut;
    const target = `#/exercise/${encodeURIComponent(id)}`;
    if (window.location.hash === target) handleRoute();
    else window.location.hash = target;
    return true;
  }

  function closeExercise() {
    if (window.location.hash.startsWith('#/exercise/')) {
      window.location.hash = returnView === 'analysisDetail' ? '#/analysis/'+analysisDetailKey : returnView === 'periodCompare' ? '#/analysis/period' : returnView === 'analysis' ? '#/analysis' : returnView === 'categories' ? '#/categories'
        : returnView === 'templates' ? '#/templates'
        : returnView === 'templateRun' && data.activeTemplateSession
          ? `#/templates/${encodeURIComponent(data.activeTemplateSession.templateId)}/run` : '#/';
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

  async function addOrSelectExercise(name, muscle, muscleRegion = '', rawLoadType = null, rawSecondaryMuscles = [], weightStep = null) {
    const loadType = normalizeLoadType(rawLoadType);
    const resolvedMuscle = muscle
      ? normalizeMuscle(muscle, name)
      : (inferMuscleFromName(name) || 'Övrigt');
    const existing = findExerciseByName(name);
    if (existing) {
      const previousMuscle = existing.muscle;
      const previousRegion = existing.muscleRegion;
      const previousLoadType = existing.loadType;
      const previousSecondary = existing.secondaryMuscles;
      const previousWeightStep = existing.weightStepKg;
      const previousOrder = existing.order;
      const previousSelected = data.selectedExerciseId;
      if (existing.muscle === 'Övrigt' && resolvedMuscle !== 'Övrigt') {
        existing.muscle = resolvedMuscle;
        delete existing.muscleRegion;
        existing.order = nextExerciseOrder(resolvedMuscle);
      }
      const region = normalizeMuscleRegion(muscleRegion, existing.muscle);
      if (region && !existing.muscleRegion) existing.muscleRegion = region;
      // Creating an already-known exercise may fill an unspecified type, but cannot reclassify a known exercise.
      if (loadType && loadType !== 'unknown' && (!existing.loadType || existing.loadType === 'unknown')) existing.loadType = loadType;
      if (previousSecondary === undefined && rawSecondaryMuscles.length)
        existing.secondaryMuscles = normalizeSecondaryMuscles(rawSecondaryMuscles, existing.muscle);
      else if (Array.isArray(previousSecondary))
        existing.secondaryMuscles = normalizeSecondaryMuscles(previousSecondary, existing.muscle);
      if (previousWeightStep === undefined && weightStep !== null) existing.weightStepKg = weightStep;
      data.selectedExerciseId = existing.id;
      openCategoryGroup = normalizeMuscle(existing.muscle, existing.name);
      if (!await saveData()) {
        existing.muscle = previousMuscle;
        if (previousRegion) existing.muscleRegion = previousRegion; else delete existing.muscleRegion;
        if (previousLoadType) existing.loadType = previousLoadType; else delete existing.loadType;
        if (previousSecondary !== undefined) existing.secondaryMuscles = previousSecondary; else delete existing.secondaryMuscles;
        if (previousWeightStep !== undefined) existing.weightStepKg = previousWeightStep; else delete existing.weightStepKg;
        existing.order = previousOrder;
        data.selectedExerciseId = previousSelected;
        render();
        return existing;
      }
      render();
      showToast(`${existing.name}${t(" finns under ", " is in ")}${uiMuscle(normalizeMuscle(existing.muscle, existing.name))}.`);
      return existing;
    }
    const region = normalizeMuscleRegion(muscleRegion, resolvedMuscle);
    const exercise = { id: uid(), name, muscle: resolvedMuscle, ...(region ? { muscleRegion: region } : {}),
      ...(loadType ? { loadType } : {}), ...(weightStep!==null?{weightStepKg:weightStep}:{}), secondaryMuscles: normalizeSecondaryMuscles(rawSecondaryMuscles, resolvedMuscle), favorite: false, order: nextExerciseOrder(resolvedMuscle), createdAt: new Date().toISOString() };
    const previousSelected = data.selectedExerciseId;
    data.exercises.push(exercise);
    data.selectedExerciseId = exercise.id;
    openCategoryGroup = resolvedMuscle;
    if (!await saveData()) {
      data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
      data.selectedExerciseId = previousSelected;
      render();
      return exercise;
    }
    render();
    showToast(`${name}${t(" lades till under ", " was added under ")}${uiMuscle(resolvedMuscle)}.`);
    return exercise;
  }

  function markInvalid(input, message) {
    input.setAttribute('aria-invalid', 'true');
    input.focus({ preventScroll: true });
    if (input.closest('#quickLogSets')) showSetFormToast(els.quickLogSets,message);
    else showToast(message);
  }

  $('favoriteList').addEventListener('click', handleExerciseListClick);
  $('addExerciseToggle').addEventListener('click', () => {
    const form = $('exercisesSection');
    form.hidden = !form.hidden;
    $('addExerciseToggle').setAttribute('aria-expanded', String(!form.hidden));
    $('addExerciseToggle').textContent = form.hidden ? t("＋ Lägg till", "＋ Add") : t("Stäng", "Close");
    // Announce the expanded form without opening the mobile keyboard.
    if (!form.hidden) $('addExerciseToggle')?.focus({ preventScroll: true });
  });
  bindMuscleRegionSelect($('exerciseMuscleRegion'), els.exerciseMuscle, els.exerciseName);
  bindSecondaryMuscles('exerciseSecondaryMuscles', $('exerciseLoadType'), els.exerciseMuscle, els.exerciseName);
  els.exerciseForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = els.exerciseName.value.trim();
    const muscle = els.exerciseMuscle.value.trim();
    if (!name) {
      markInvalid(els.exerciseName, t("Skriv ett namn på övningen.", "Enter a name for the exercise."));
      return;
    }
    els.exerciseName.removeAttribute('aria-invalid');
    const step = readWeightStep($('exerciseWeightStep'));
    if (!step.ok) return;
    await addOrSelectExercise(name, muscle, $('exerciseMuscleRegion')?.value, $('exerciseLoadType')?.value, readSecondaryMuscles('exerciseSecondaryMuscles'), step.value);
    els.exerciseForm.reset();
    refreshSecondaryMuscles('exerciseSecondaryMuscles', els.exerciseMuscle, els.exerciseName, [], true);
    refreshMuscleRegionSelect($('exerciseMuscleRegion'), els.exerciseMuscle, els.exerciseName, '');
  });


  async function deleteExerciseById(id) {
    const exercise = data.exercises.find((item) => item.id === id);
    if (!exercise) return;
    const affected=Boolean(data.activeTemplateSession&&sessionExerciseIds().includes(exercise.id));
    const expected=affected?expectedQuickDraftRaw():{ok:true,raw:undefined};if(!expected.ok)return;
    if (!window.confirm(`${t("Ta bort ", "Delete ")}${exercise.name}${t(" och alla dess pass?", " and all its workouts?")}`)) return;
    const snapshot = snapshotData();
    const wasSelected = data.selectedExerciseId === exercise.id;
    data.exercises = data.exercises.filter((item) => item.id !== exercise.id);
    data.workouts = data.workouts.filter((workout) => workout.exerciseId !== exercise.id);
    data.templates = (data.templates || []).map((template) => ({
      ...template, exerciseIds: template.exerciseIds.filter((id) => id !== exercise.id),
    })).filter((template) => template.exerciseIds.length).map(template => ({
      ...template, setCounts: templateSetCounts(template.setCounts, template.exerciseIds),
    }));
    if (data.activeTemplateSession) {
      if (Array.isArray(data.activeTemplateSession.exerciseIds)) {
        data.activeTemplateSession.exerciseIds =
          data.activeTemplateSession.exerciseIds.filter((id) => id !== exercise.id);
      }
      data.activeTemplateSession.setCounts = templateSetCounts(data.activeTemplateSession.setCounts, data.activeTemplateSession.exerciseIds || []);
      data.activeTemplateSession.completedExerciseIds =
        (data.activeTemplateSession.completedExerciseIds || []).filter((id) => id !== exercise.id);
      data.activeTemplateSession.draftWorkouts = (data.activeTemplateSession.draftWorkouts || []).filter(item => item.exerciseId !== exercise.id);
      if (!templateById(data.activeTemplateSession.templateId)) data.activeTemplateSession = null;
    }
    if (wasSelected) {
      data.selectedExerciseId = sortedExercises()[0]?.id ?? null;
      historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    }
    const undo = deletionUndo(snapshot, `${exercise.name}${t(" återställdes.", " restored.")}`);
    if (!await saveData({expectedDraftRaw:expected.raw})) { data = snapshot; render(); return; }
    if(affected){if(data.activeTemplateSession)retireQuickDraftExercise(snapshot.activeTemplateSession,exercise.id);else retireQuickDraftSession(snapshot.activeTemplateSession);}
    render();
    if (wasSelected) {
      prefillSetsForSelected();
      if (currentView === 'exercise') closeExercise();
    }
    showToast(`${exercise.name}${t(" togs bort.", " deleted.")}`, {
      label: t("Ångra", "Undo"),
      onClick: undo,
    });
  }


  function clearExerciseDragStyles(state) {
    state.list?.classList.remove('is-reordering');
    state.cards?.forEach((card) => {
      card.classList.remove('is-dragging', 'drag-active', 'is-drag-target');
      card.style.removeProperty('transform');
      card.style.removeProperty('transition');
      card.style.removeProperty('position');
      card.style.removeProperty('z-index');
      card.style.removeProperty('touch-action');
      card.style.removeProperty('user-select');
      card.style.removeProperty('-webkit-user-select');
      card.style.removeProperty('box-shadow');
      card.style.removeProperty('opacity');
    });
  }

  function cancelExerciseDrag() {
    if (!exerciseDrag) return;
    window.clearTimeout(exerciseDrag.timer);
    clearExerciseDragStyles(exerciseDrag);
    exerciseDrag = null;
  }

  function activateExerciseDrag(state) {
    if (exerciseDrag !== state || state.active) return;
    state.active = true;
    state.rects = state.cards.map((card) => {
      const rect = card.getBoundingClientRect();
      return { top: rect.top, height: rect.height, center: rect.top + rect.height / 2 };
    });
    const gap = state.rects.length > 1 ? Math.max(0,state.rects[1].top-state.rects[0].top-state.rects[0].height) : 0;
    state.stride = state.rects[state.originalIndex].height + gap;
    state.list.classList.add('is-reordering');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    state.cards.forEach((card) => {
      if (card !== state.card) card.style.transition = reduceMotion ? 'none' : 'transform 160ms ease';
    });
    state.card.classList.add('is-dragging', 'drag-active');
    Object.assign(state.card.style, {
      position: 'relative',
      zIndex: '5',
      touchAction: 'none',
      userSelect: 'none',
      webkitUserSelect: 'none',
      boxShadow: '0 14px 30px rgba(0,0,0,.55)',
      opacity: '.97',
      transform: 'translateY(0) scale(1.02)',
    });
    try { state.card.setPointerCapture(state.pointerId); } catch { /* pointer may already be released */ }
    feedbackHaptic(15);
  }

  function updateExerciseDrag(state, clientY) {
    const original = state.rects[state.originalIndex];
    const minDy = state.rects[0].center - original.center - 1;
    const maxDy = state.rects[state.rects.length - 1].center - original.center + 1;
    const dy = Math.max(minDy, Math.min(maxDy, clientY - state.startY));
    const draggedCenter = original.center + dy;
    state.targetIndex = state.rects.reduce((count, rect, index) => (
      index !== state.originalIndex && rect.center < draggedCenter ? count + 1 : count
    ), 0);
    state.card.style.transform = `translateY(${dy}px) scale(1.02)`;
    state.cards.forEach((card, index) => {
      if (index === state.originalIndex) return;
      let shift = 0;
      if (state.targetIndex > state.originalIndex && index > state.originalIndex && index <= state.targetIndex) {
        shift = -state.stride;
      } else if (state.targetIndex < state.originalIndex && index >= state.targetIndex && index < state.originalIndex) {
        shift = state.stride;
      }
      card.style.transform = shift ? `translateY(${shift}px)` : '';
      card.classList.toggle('is-drag-target', index === state.targetIndex);
    });
  }

  async function finishExerciseDrag(state, commit = true) {
    if (exerciseDrag !== state) return;
    window.clearTimeout(state.timer);
    exerciseDrag = null;
    if (!state.active) return;
    suppressExerciseClickUntil = Date.now() + 600;
    clearExerciseDragStyles(state);
    if (!commit || state.targetIndex === state.originalIndex) return;

    const ordered = exercisesInGroup(state.group);
    const dragged = ordered.find((exercise) => exercise.id === state.exerciseId);
    if (!dragged) return;
    const previousOrders = new Map(ordered.map((exercise) => [exercise.id, exercise.order]));
    const shownIds = state.cards.map((card) => card.dataset.exerciseCardId);
    const anchorId = shownIds[state.targetIndex];
    const withoutDragged = ordered.filter((exercise) => exercise.id !== dragged.id);
    let insertIndex = withoutDragged.findIndex((exercise) => exercise.id === anchorId);
    if (insertIndex < 0) insertIndex = withoutDragged.length;
    else if (state.targetIndex > state.originalIndex) insertIndex += 1;
    withoutDragged.splice(insertIndex, 0, dragged);
    withoutDragged.forEach((exercise, order) => { exercise.order = order; });
    if (!await saveData()) {
      ordered.forEach((exercise) => { exercise.order = previousOrders.get(exercise.id); });
    }
    renderCategories();
  }

  function onExercisePointerDown(event) {
    if (exerciseDrag || (event.button !== undefined && event.button !== 0)) return;
    if (event.target.closest('[data-favorite-id], [data-log-id], [data-exercise-log-panel]')) return;
    const card = event.target.closest('[data-exercise-card-id][data-can-reorder="true"]');
    const list = card?.closest('.category-exercise-list');
    const section = card?.closest('[data-muscle-group]');
    if (!card || !list || !section) return;
    const cards = [...list.querySelectorAll('[data-exercise-card-id]')];
    const originalIndex = cards.indexOf(card);
    if (cards.length < 2 || originalIndex < 0) return;
    const state = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      card,
      cards,
      list,
      group: section.dataset.muscleGroup,
      exerciseId: card.dataset.exerciseCardId,
      startX: event.clientX,
      startY: event.clientY,
      originalIndex,
      targetIndex: originalIndex,
      active: false,
      rects: null,
      stride: 0,
      timer: null,
    };
    exerciseDrag = state;
    state.timer = window.setTimeout(() => activateExerciseDrag(state), 400);
  }

  function onExercisePointerMove(event) {
    const state = exerciseDrag;
    if (!state || event.pointerId !== state.pointerId) return;
    if (!state.active) {
      if (Math.hypot(event.clientX - state.startX, event.clientY - state.startY) > 10) {
        cancelExerciseDrag();
      }
      return;
    }
    event.preventDefault();
    updateExerciseDrag(state, event.clientY);
  }

  function onExercisePointerEnd(event, commit) {
    const state = exerciseDrag;
    if (!state || event.pointerId !== state.pointerId) return;
    if (state.active) event.preventDefault();
    finishExerciseDrag(state, commit);
  }

  async function handleExerciseListClick(event) {
    const categoryToggle = event.target.closest('[data-category-toggle]');
    if (categoryToggle) {
      const group = categoryToggle.dataset.categoryToggle;
      const nextOpen = categoryToggle.getAttribute('aria-expanded') !== 'true';
      if (searchKey(categorySearchQuery)) {
        searchCategoryGroup = nextOpen ? group : null;
      } else {
        openCategoryGroup = nextOpen ? group : null;
      }
      renderCategories();
      document.querySelector(`[data-category-tile="${CSS.escape(group)}"]`)
        ?.focus({ preventScroll: true });
      return;
    }
    const favoriteButton = event.target.closest('[data-favorite-id]');
    if (favoriteButton) {
      const exercise = data.exercises.find((item) => item.id === favoriteButton.dataset.favoriteId);
      if (!exercise) return;
      const previous = Boolean(exercise.favorite);
      exercise.favorite = !previous;
      if (!await saveData()) { exercise.favorite = previous; render(); return; }
      renderCategories();
      document.querySelector(`[data-favorite-id="${CSS.escape(exercise.id)}"]`)?.focus({ preventScroll: true });
      return;
    }
    const logButton = event.target.closest('[data-log-id]');
    if (logButton) { toggleExerciseLog(logButton.dataset.logId, logButton); return; }
    const deleteButton = event.target.closest('[data-delete-id]');
    if (deleteButton) { await deleteExerciseById(deleteButton.dataset.deleteId); return; }

    const selectButton = event.target.closest('[data-select-id]');
    if (selectButton) {
      await openExercise(selectButton.dataset.selectId, { focus: 'heading' });
    }
  }

  els.categoryList?.addEventListener('click', handleExerciseListClick);

  els.categoryList?.addEventListener('pointerdown', onExercisePointerDown);
  els.categoryList?.addEventListener('pointermove', onExercisePointerMove, { passive: false });
  els.categoryList?.addEventListener('pointerup', (event) => onExercisePointerEnd(event, true), { passive: false });
  els.categoryList?.addEventListener('pointercancel', (event) => onExercisePointerEnd(event, false), { passive: false });
  els.categoryList?.addEventListener('contextmenu', (event) => {
    if (exerciseDrag && event.target.closest('[data-exercise-card-id]')) event.preventDefault();
  });
  els.categoryList?.addEventListener('click', (event) => {
    if (Date.now() < suppressExerciseClickUntil) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  document.addEventListener('touchmove', (event) => {
    if (exerciseDrag?.active) event.preventDefault();
  }, { passive: false });
  els.categoryList?.addEventListener('keydown', async (event) => {
    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const selectButton = event.target.closest('[data-select-id]');
    if (!selectButton) return;
    const exercise = data.exercises.find((item) => item.id === selectButton.dataset.selectId);
    if (!exercise) return;
    event.preventDefault();
    const ordered = exercisesInGroup(normalizeMuscle(exercise.muscle, exercise.name));
    const index = ordered.indexOf(exercise);
    const targetIndex = index + (event.key === 'ArrowUp' ? -1 : 1);
    if (index < 0 || targetIndex < 0 || targetIndex >= ordered.length) return;
    const previousOrders = new Map(ordered.map((item) => [item.id, item.order]));
    [ordered[index], ordered[targetIndex]] = [ordered[targetIndex], ordered[index]];
    ordered.forEach((item, order) => { item.order = order; });
    if (!await saveData()) ordered.forEach((item) => { item.order = previousOrders.get(item.id); });
    renderCategories();
    document.querySelector(`[data-select-id="${CSS.escape(exercise.id)}"]`)?.focus({ preventScroll: true });
  });


  els.backBtn?.addEventListener('click', closeExercise);

  function invalidateSetUndo(container = null) {
    if (container) setFormEpochs.set(container, (setFormEpochs.get(container) || 0) + 1);
    if (setToastContainer && (!container || setToastContainer === container)) hideToast();
  }

  function getSetFormScope(container) {
    if (!container?.isConnected || container.closest('[hidden], [inert]')
      || document.body.classList.contains('account-required') || setSavingContainers.has(container)) return null;
    const form = container.closest('form');
    if (!form) return null;
    let identity, date, templateSession = null;
    if (container === els.quickLogSets) {
      if (!quickLogExerciseId || els.quickLogBackdrop?.hidden || quickLogSaving) return null;
      identity = quickLogExerciseId;
      date = els.quickLogDate?.value || '';
      if (quickLogOnSaved) {
        const session = data.activeTemplateSession;
        if (!session || !sessionExerciseIds(session).includes(identity)) return null;
        templateSession = [session.templateId, session.startedAt, session.date];
      }
    } else if (container === els.editWorkoutSets) {
      if (!editWorkoutId || els.editWorkoutBackdrop?.hidden || !data.workouts.some(w => w.id === editWorkoutId)) return null;
      identity = editWorkoutId;
      date = els.editWorkoutDate?.value || '';
    } else if (container === els.setsContainer) {
      if (currentView !== 'exercise' || !logExpanded || !selectedExercise()) return null;
      identity = selectedExercise().id;
      date = els.workoutDate?.value || '';
    } else if (exerciseLogPanel && container === exerciseLogRefs().sets) {
      if (!openExerciseLogId || currentView !== 'categories' || exerciseLogSaving
        || !data.exercises.some(exercise => exercise.id === openExerciseLogId)) return null;
      identity = openExerciseLogId;
      date = exerciseLogRefs().date?.value || '';
    } else return null;
    return {form, key: JSON.stringify([currentView, window.location.hash, identity, date, templateSession]),
      epoch: setFormEpochs.get(container) || 0};
  }

  function showSetFormToast(container, message, action = null) {
    showToast(message, action);
    setToastContainer = container;
    // In a workout sheet the action row is already sticky. Keep the Undo
    // within it, on a separate line, so Save/Cancel and the rest timer remain
    // visible; restore the ordinary toast position on timeout, close or save.
    const dialog = container.closest('.modal-dialog');
    const actions = dialog && container.closest('form')?.querySelector('.modal-actions');
    if (els.toast && actions && !dialog.closest('[hidden]')) {
      els.toast.dataset.setUndoModal = 'true';
      actions.prepend(els.toast);
    }
  }

  function removeSetWithUndo(container, row) {
    const scope = getSetFormScope(container);
    if (!scope || row?.parentNode !== container) return;
    const rows = [...container.querySelectorAll('.set-row')];
    const position = rows.indexOf(row);
    if (position < 0) return;
    if (rows.length <= 1) {
      showSetFormToast(container, t('Minst ett set måste finnas kvar.', 'At least one set must remain.'));
      return;
    }
    const next = rows[position+1] || null;
    // Detach, do not reconstruct: typed values (even unfinished/invalid), the
    // per-set RIR, actual rest, and the details state remain on this
    // exact DOM node. Rest timers are neither restarted nor rewound by Undo.
    row.remove();
    renumberSets(container);
    if(container===els.quickLogSets)persistQuickLogDraft();
    showSetFormToast(container, t('Setet togs bort.', 'Set removed.'), {
      label: t('Ångra', 'Undo'), onClick: () => {
        const current = getSetFormScope(container);
        if (!current || current.form !== scope.form || current.key !== scope.key
          || current.epoch !== scope.epoch || row.isConnected) return;
        const remaining = [...container.querySelectorAll('.set-row')];
        container.insertBefore(row, next?.parentNode === container ? next : remaining[position] || null);
        renumberSets(container);
        if(container===els.quickLogSets)persistQuickLogDraft();
        row.tabIndex = -1;
        row.focus({preventScroll:true});
        showSetFormToast(container, t('Setet återställdes.', 'Set restored.'));
      },
    });
  }

  function beginSetSave(container) {
    invalidateSetUndo(container);
    setSavingContainers.add(container);
  }
  function endSetSave(container) { setSavingContainers.delete(container); }

  function attachSetContainer(container) {
    if (!container) return;
    const form = container.closest('form');
    // Date is a scope boundary. Changing it, even back again, ends this undo.
    const onDateChange = event => {
      if (event.target.matches('input[type="date"]')) invalidateSetUndo(container);
    };
    form?.addEventListener('input', onDateChange);
    form?.addEventListener('change', onDateChange);
    // +/- ska aldrig fokusera sifferrutan (och därmed öppna tangentbordet):
    // preventDefault på pointerdown/mousedown stoppar fokusflytten, men
    // click-eventet nedan körs ändå. Touch täcks av pointerdown; på
    // touchstart blurar vi bara en redan fokuserad ruta (preventDefault där
    // skulle döda click på mobil).
    const preventStepperFocus = (event) => {
      if (event.target.closest('.stepper-btn')) event.preventDefault();
    };
    container.addEventListener('pointerdown', preventStepperFocus);
    container.addEventListener('mousedown', preventStepperFocus);
    container.addEventListener('touchstart', (event) => {
      if (event.target.closest('.stepper-btn')
        && document.activeElement?.matches?.('.reps, .weight')) {
        document.activeElement.blur();
      }
    }, { passive: true });
    container.addEventListener('click', (event) => {
      const removeButton = event.target.closest('.remove-set-btn');
      if (removeButton) {
        removeSetWithUndo(container, removeButton.closest('.set-row'));
        return;
      }
      const stepper = event.target.closest('.stepper-btn');
      if (!stepper) return;
      const row = stepper.closest('.set-row');
      const input = row.querySelector(stepper.dataset.field === 'weight' ? '.weight' : '.reps');
      const step = Number(stepper.dataset.step);
      input.removeAttribute('aria-invalid');
      if (stepper.dataset.field === 'weight') {
        const weightStep = exerciseWeightStep(exerciseForSetContainer(container));
        input.value = steppedWeight(input.value, step < 0 ? -weightStep : weightStep);
      } else {
        const current = Number(input.value);
        const base = Number.isInteger(current) && current > 0 ? current : 0;
        input.value = String(Math.max(1, base + step));
      }
      // Fokusera INTE inputen: tangentbordet ska bara öppnas när man
      // klickar på själva sifferrutan. Stäng det om det redan är öppet.
      if (document.activeElement === input) input.blur();
      stepper.blur?.();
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
    // Adding a row must not move focus into a numeric input on mobile.
    const heading = row?.querySelector('.set-number');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }

  attachSetContainer(els.setsContainer);
  attachSetContainer(els.quickLogSets);
  attachSetContainer(els.editWorkoutSets);
  els.addSetBtn?.addEventListener('click', () => addSetTo(els.setsContainer));
  els.quickAddSetBtn?.addEventListener('click', () => addSetTo(els.quickLogSets));
  els.editWorkoutAddSetBtn?.addEventListener('click', () => addSetTo(els.editWorkoutSets));

  async function saveWorkout(exercise, date, sets, note = '', rir = null, increaseWeightNext = undefined) {
    // Upsert: same exercise + date is always the same single pass, so
    // going in/out of logging during a pass never adds extra passes.
    const existing = workoutForDate(exercise.id, date);
    const previousWorkouts = chronologicalWorkouts(exercise.id)
      .filter((workout) => workout.id !== existing?.id);
    const isBackdated = previousWorkouts.length
      && date < previousWorkouts[previousWorkouts.length - 1].date;
    const previous = existing ? JSON.parse(JSON.stringify(existing)) : null;
    const loadType = knownLoadType(exercise.loadType);
    const workout = existing || { id: uid(), exerciseId: exercise.id, date, sets, ...(loadType ? { loadType } : {}), ...snapshotExerciseMuscles(exercise) };
    workout.sets = sets.map((set) => ({ ...set }));
    if (typeof increaseWeightNext === 'boolean') workout.increaseWeightNext = increaseWeightNext;
    const normalizedNote = normalizeNote(note);
    if (normalizedNote) workout.note = normalizedNote;
    else delete workout.note;
    const normalizedRir = normalizeRir(rir);
    if (normalizedRir !== null) workout.rir = normalizedRir;
    else delete workout.rir;
    if (!existing) data.workouts.push(workout);
    if (!await saveData()) {
      if (existing) {
        Object.assign(existing, previous);
        // Object.assign alone cannot roll back a newly introduced optional field.
        if (!Object.hasOwn(previous,'increaseWeightNext')) delete existing.increaseWeightNext;
      }
      else data.workouts = data.workouts.filter((item) => item.id !== workout.id);
      render();
      return false;
    }
    render();
    feedbackHaptic();
    // Rekord kommer från samma historiska motor som PR-vyn (ingen
    // automatisk coachning, ingen upprepad PR när en logg redigeras).
    if (!existing && !isBackdated) {
      const labels=(prEventsByWorkout(exercise.id).get(workout.id)||[]).filter(label=>label!==t('PR uppskattat 1RM','Estimated 1RM PR'));
      if (labels.length) { showToast(`${t("Nytt personligt rekord! ", "New personal record! ")}${exercise.name} · ${labels[0]}.`); return true; }
    }
    showToast(existing
      ? `${exercise.name}${t(": passet uppdaterades · ", ": workout updated · ")}${sets.length}${t(" set.", sets.length===1?" set.":" sets.")}`
      : `${exercise.name}: ${sets.length}${t(" set sparade.", sets.length===1?" set saved.":" sets saved.")}`);
    return true;
  }

  els.exerciseNote?.addEventListener('change', () => {
    persistExerciseNote(selectedExercise(), els.exerciseNote.value);
  });
  els.quickLogExerciseNote?.addEventListener('change', () => {
    if (quickLogOnSaved) return;
    const exercise = data.exercises.find((item) => item.id === quickLogExerciseId);
    persistExerciseNote(exercise, els.quickLogExerciseNote.value);
  });

  els.workoutDate?.addEventListener('change', () => {
    const exercise = selectedExercise(), date = els.workoutDate.value;
    resetWeightNextInput($('logIncreaseWeightNext'), $('logWeightReminder'), exercise?.id,
      date, exercise && date ? workoutForDate(exercise.id, date) : null);
  });
  els.logForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const exercise = selectedExercise();
    if (!exercise) { showToast(t("Välj en övning först.", "Select an exercise first.")); return; }
    const date = els.workoutDate.value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      markInvalid(els.workoutDate, t("Välj ett giltigt datum.", "Choose a valid date."));
      return;
    }
    els.workoutDate.removeAttribute('aria-invalid');
    const sets = parseSets(els.setsContainer);
    if (!sets || setSavingContainers.has(els.setsContainer)) return;
    const checkbox = $('logIncreaseWeightNext');
    const increaseWeightNext = checkbox.checked;
    beginSetSave(els.setsContainer);
    checkbox.disabled = true;
    try {
      if (!await persistExerciseNote(exercise, els.exerciseNote?.value ?? exercise.note)) return;
      if (await saveWorkout(exercise, date, sets, els.workoutNote?.value || '', els.workoutRir?.value ?? null, increaseWeightNext)) {
        els.workoutDate.value = date;
        const savedWorkout = workoutForDate(exercise.id, date);
        resetSets(sets,els.setsContainer,comparableWorkout(exercise.id,date,savedWorkout?.templateId).workout);
        resetWeightNextInput(checkbox, $('logWeightReminder'), exercise.id, date, savedWorkout);
      }
    } finally {
      checkbox.disabled = false;
      endSetSave(els.setsContainer);
    }
  });

  function openModal(backdrop, dialog) {
    if (setToastContainer && !dialog?.contains(setToastContainer)) invalidateSetUndo();
    if (backdrop) backdrop.hidden = false;
    if (dialog) dialog.hidden = false;
    document.body?.classList.add('modal-open');
  }

  function closeModal(backdrop, dialog) {
    if (setToastContainer && dialog?.contains(setToastContainer)) hideToast();
    if (backdrop) backdrop.hidden = true;
    if (dialog) dialog.hidden = true;
    if (![els.quickLogBackdrop, els.editExerciseBackdrop, els.editWorkoutBackdrop, els.templateEditorBackdrop || $('templateEditorBackdrop'), $('templateSessionExerciseBackdrop')]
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

  function quickDraftScope(session) { return session ? JSON.stringify([session.templateId,session.startedAt,session.date,session.editorSessionId||'']) : ''; }
  function quickDraftBasis(session,id) {
    const stable = value => Array.isArray(value)?value.map(stable):isPlainObject(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])])):value;
    return JSON.stringify([session?.editorRevisions?.[id]||'',stable(draftWorkout(id,session))]);
  }
  function advanceQuickDraftBasis(session,id) {
    session.editorRevisions={...(session.editorRevisions||{}),[id]:uid()};
  }
  function expectedQuickDraftRaw() {
    try{return {ok:true,raw:readQuickDrafts().raw};}
    catch {showToast(t('Utkasten kunde inte läsas. Försök igen innan du sparar eller avbryter passet.','Could not read the drafts. Try again before saving or cancelling the workout.'));return {ok:false};}
  }
  function assertQuickDraftRaw(expected) {
    if(expected!==undefined && localStorage.getItem(QUICKLOG_DRAFT_KEY)!==expected)throw sessionWriteConflict();
  }
  function readQuickDrafts() {
    const raw=localStorage.getItem(QUICKLOG_DRAFT_KEY);
    const value=raw ? JSON.parse(raw) : null;
    return {raw,scope:typeof value?.scope==='string'?value.scope:'',drafts:Array.isArray(value?.drafts)?value.drafts:[]};
  }
  function validQuickDraft(item, session, id) {
    return item?.exerciseId===id && item.basis===quickDraftBasis(session,id) && Array.isArray(item.form?.rows)
      && item.form.rows.length>0 && item.form.rows.every(row=>['weight','reps','rir','rest'].every(key=>typeof row[key]==='string'))
      && ['rir','note','exerciseNote'].every(key=>typeof item.form[key]==='string')
      && (!Object.hasOwn(item.form,'increaseWeightNext') || typeof item.form.increaseWeightNext==='boolean');
  }
  function pendingQuickDrafts(session=data.activeTemplateSession) {
    if (!session) return [];
    try {
      const store=readQuickDrafts();
      if (store.scope!==quickDraftScope(session)) return [];
      return store.drafts.filter(item=>sessionExerciseIds(session).includes(item?.exerciseId)&&validQuickDraft(item,session,item.exerciseId));
    } catch { return []; }
  }
  function quickDraftForm() {
    return {rows:[...els.quickLogSets.querySelectorAll('.set-row')].map(row=>({
      reps:row.querySelector('.reps').value, weight:row.querySelector('.weight').value, rir:row.querySelector('.set-rir').value,
      rest:row.querySelector('.set-rest-seconds').value,
      options:!row.querySelector('.set-options-panel').hidden, restOpen:row.querySelector('.set-rest-details').open
    })),rir:els.quickLogRir.value,note:els.quickLogNote.value,exerciseNote:els.quickLogExerciseNote.value,increaseWeightNext:$('quickLogIncreaseWeightNext').checked,advanced:$('quickLogAdvanced').open};
  }
  function quickDraftContent(form) {
    return JSON.stringify({...form,increaseWeightNext:form.increaseWeightNext===true,advanced:false,rows:form.rows.map(row=>({...row,options:false,restOpen:false}))});
  }
  function restoreQuickDraft(form,latest) {
    resetSets(form.rows.map(()=>({})),els.quickLogSets,latest);
    [...els.quickLogSets.querySelectorAll('.set-row')].forEach((row,index)=>{
      const value=form.rows[index];
      row.querySelector('.reps').value=value.reps; row.querySelector('.weight').value=value.weight;
      row.querySelector('.set-rir').value=value.rir; const rest=row.querySelector('.set-rest-seconds');rest.value=value.rest;
      rest.dispatchEvent(new Event('input'));
      // Legacy draft check flags are intentionally ignored; all entered values survive.
      row.querySelector('.set-options-panel').hidden=!value.options;
      row.querySelector('.set-options-toggle').setAttribute('aria-expanded',String(Boolean(value.options)));
      row.querySelector('.set-rest-details').open=Boolean(value.restOpen);
    });
    els.quickLogRir.value=form.rir;els.quickLogNote.value=form.note;els.quickLogExerciseNote.value=form.exerciseNote;
    // A legacy recovered form did not contain this optional control.
    $('quickLogIncreaseWeightNext').checked=form.increaseWeightNext===true;
    $('quickLogAdvanced').open=Boolean(form.advanced);
    els.quickLogExerciseNote.oninput?.();
  }
  function quickDraftStatus(kind) {
    const status=$('quickLogDraftStatus');
    status.hidden=!kind;
    status.dataset.state=kind||'';
    const messages={
      saved:t('Utkast sparat på enheten.','Draft saved on this device.'),
      restored:t('Osparade ändringar återställda.','Unsaved edits restored.'),
      failed:t('Utkastet kunde inte sparas. Försök igen innan du lämnar övningen.','Could not save your draft. Try again before leaving this exercise.'),
      stale:t('Utkastet har ändrats i en annan flik. Ladda om innan du sparar.','The draft changed in another tab. Reload before saving.')
    };
    status.textContent=messages[kind]||'';
  }
  function initQuickDraft(session,id,latest) {
    quickLogDraftContext=null;
    quickDraftStatus(null);
    if(!session)return;
    const context={scope:quickDraftScope(session),id,basis:quickDraftBasis(session,id),expected:null,baseline:quickDraftContent(quickDraftForm()),failed:false,stale:false};
    quickLogDraftContext=context;
    try {
      const store=readQuickDrafts();context.expected=store.raw;
      const item=store.scope===context.scope && store.drafts.find(entry=>validQuickDraft(entry,session,id));
      if(item){
        // Rest input restoration emits synthetic input events. Do not write a
        // half-restored form back over the durable raw draft during hydration.
        quickLogDraftContext=null;
        try {restoreQuickDraft(item.form,latest);} finally {quickLogDraftContext=context;}
        quickDraftStatus('restored');
      }
    } catch { context.failed=true;quickDraftStatus('failed'); }
  }
  function persistQuickLogDraft() {
    const c=quickLogDraftContext;
    if(!c||!quickLogOnSaved||els.quickLogBackdrop.hidden)return true;
    const session=data.activeTemplateSession;
    if(c.stale||c.scope!==quickDraftScope(session)||c.basis!==quickDraftBasis(session,c.id)){c.stale=true;quickDraftStatus('stale');return false;}
    try {
      const store=readQuickDrafts();
      if(store.raw!==c.expected){c.stale=true;quickDraftStatus('stale');return false;}
      const form=quickDraftForm(), dirty=quickDraftContent(form)!==c.baseline;
      const existing=store.scope===c.scope?store.drafts:[];
      const drafts=existing.filter(entry=>entry.exerciseId!==c.id);
      if(dirty)drafts.push({exerciseId:c.id,basis:c.basis,form});
      if(!dirty&&!existing.some(entry=>entry.exerciseId===c.id)){c.failed=false;quickDraftStatus(null);return true;}
      const raw=JSON.stringify({scope:c.scope,drafts});
      if(raw!==store.raw)localStorage.setItem(QUICKLOG_DRAFT_KEY,raw);
      c.expected=raw;c.failed=false;quickDraftStatus(dirty?'saved':null);
      return true;
    } catch {c.failed=true;quickDraftStatus('failed');return false;}
  }
  function discardQuickLogDraft({durable=false}={}) {
    const c=quickLogDraftContext;
    if(!c)return true;
    try {
      const store=readQuickDrafts();
      if(store.raw!==c.expected){c.stale=true;quickDraftStatus('stale');return durable;}
      if(store.scope!==c.scope||!store.drafts.some(item=>item.exerciseId===c.id))return true;
      const raw=JSON.stringify({scope:c.scope,drafts:store.drafts.filter(item=>item.exerciseId!==c.id)});
      localStorage.setItem(QUICKLOG_DRAFT_KEY,raw);c.expected=raw;return true;
    } catch {quickDraftStatus('failed');return durable;}
  }
  function retireQuickDraftSession(session) {
    if(!session)return;
    try {
      const store=readQuickDrafts();
      if(store.scope===quickDraftScope(session))localStorage.setItem(QUICKLOG_DRAFT_KEY,JSON.stringify({scope:'',drafts:[]}));
    } catch { /* durable session identity prevents obsolete draft restoration */ }
  }
  function retireQuickDraftExercise(session,id,priorBasis=undefined) {
    try {
      const store=readQuickDrafts();
      if(store.scope!==quickDraftScope(session))return;
      // Targeted removal may race with re-adding this exercise in another
      // tab. Never delete a newly created raw draft with a different basis.
      const drafts=store.drafts.filter(item=>item.exerciseId!==id||(priorBasis!==undefined&&item.basis!==priorBasis));
      if(drafts.length!==store.drafts.length)localStorage.setItem(QUICKLOG_DRAFT_KEY,JSON.stringify({scope:store.scope,drafts}));
    } catch { /* removed exercise cannot be resumed */ }
  }

  function openQuickLog(exerciseId, trigger = null, { onSaved = null, date = null } = {}) {
    const exercise = (onSaved ? sessionExercises() : data.exercises).find((item) => item.id === exerciseId);
    if (!exercise) return;
    if (!els.quickLogBackdrop || !els.quickLogSets) {
      openExercise(exerciseId, { focus: 'reps' });
      return;
    }
    quickLogExerciseId = exercise.id;
    quickLogReturnFocus = trigger;
    quickLogOnSaved = onSaved;
    const logDate = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : localDateString();
    const hint = els.quickLogExerciseNote?.closest('.field')?.querySelector('.exercise-note-optional');
    if (hint) hint.textContent = onSaved ? t("(sparas med passet)", "(saved with the workout)") : t("(sparas alltid)", "(always saved)");
    const sessionDraft = onSaved ? draftWorkout(exercise.id) : null;
    const sameDateWorkout = onSaved ? sessionDraft : workoutForDate(exercise.id, logDate);
    const session = onSaved && data.activeTemplateSession;
    const reference = comparableWorkout(exercise.id,logDate,session?.templateId||sameDateWorkout?.templateId,sameDateWorkout?analysisLoadType(sameDateWorkout):null);
    const latest = reference.workout;
    const todaySaved = onSaved ? workoutForDate(exercise.id,logDate) : null;
    const prefillWorkout = latest || todaySaved;
    if (els.quickLogTitle) { els.quickLogTitle.textContent = exercise.name; els.quickLogTitle.classList.remove('truncate'); }
    if (els.quickLogMeta) {
      els.quickLogMeta.textContent = sameDateWorkout
        ? `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))} · ${onSaved ? t("Redigerar utkast", "Editing draft") : t("Redigerar passet", "Editing workout")} ${formatDate(logDate)}`
        : latest
          ? `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))} · ${reference.reason?t("Tidigare loggat", "Previously logged")+" ("+comparisonReasonText(reference.reason)+")":t("Förra i samma kontext", "Previous in same context")}: ${formatDate(latest.date)}`
          : `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))} · ${todaySaved?t("Förifyllt från dagens tidigare logg", "Prefilled from today's earlier log"):t("Inga pass ännu", "No workouts yet")}`;
    }
    if (els.quickLogDate) {
      els.quickLogDate.value = logDate;
      els.quickLogDate.readOnly = Boolean(onSaved);
      els.quickLogDate.removeAttribute('aria-invalid');
    }
    if (els.quickLogNote) els.quickLogNote.value = sameDateWorkout?.note || '';
    if (els.quickLogRir) {
      els.quickLogRir.value = normalizeRir(sameDateWorkout?.rir) === null
        ? '' : String(normalizeRir(sameDateWorkout.rir));
    }
    if (els.quickLogExerciseNote) els.quickLogExerciseNote.value = sessionDraft ? sessionDraft.exerciseNote : normalizeNote(exercise.note);
    els.quickLogForm.noValidate = true;
    $('quickLogFixedDate').hidden = !onSaved;
    $('quickLogFixedDate').textContent = onSaved ? formatDate(logDate) : '';
    els.quickLogDate.closest('.date-field').hidden = Boolean(onSaved);
    $('quickLogSetHint').textContent = onSaved
      ? t('Alla ifyllda set sparas i passutkastet.', 'All filled sets are saved in the workout draft.')
      : t('Alla ifyllda set sparas.', 'All filled sets are saved.');
    const advanced = $('quickLogAdvanced');
    advanced.open = Boolean(sameDateWorkout?.note || normalizeRir(sameDateWorkout?.rir)!==null);
    const notePreview = $('quickLogNotePreview');
    const syncNotePreview = () => {
      const note=els.quickLogExerciseNote.value.trim();
      notePreview.hidden=!note;
      notePreview.textContent=note ? t('Övningsanteckning: ', 'Exercise note: ')+note : '';
    };
    syncNotePreview();
    els.quickLogExerciseNote.oninput=syncNotePreview;
    const targetCount = plannedSets(session, exercise.id);
    // Reopening a saved draft must retain the actual set count, even if it differs from the plan.
    if (sameDateWorkout) resetSets(sameDateWorkout.sets, els.quickLogSets, latest);
    else if (targetCount) {
      const previous = prefillWorkout?.sets || [];
      // Keep previous values for overlapping rows, leave newly planned rows empty.
      resetSets(Array.from({ length: targetCount }, (_, index) => previous[index] ? {reps:previous[index].reps,weight:previous[index].weight} : {}), els.quickLogSets, latest);
    } else if (prefillWorkout && prefillWorkout!==latest) {
      resetSets(prefillWorkout.sets.map(set=>({reps:set.reps,weight:set.weight})),els.quickLogSets,latest);
    } else prefillSetsFromLatest(exercise, els.quickLogSets, latest);
    resetWeightNextInput($('quickLogIncreaseWeightNext'), $('quickLogWeightReminder'), exercise.id, logDate, sameDateWorkout);
    initQuickDraft(session,exercise.id,latest);
    const context = $('sessionContext');
    context.textContent = '';
    if (session) {
      const ids = sessionExerciseIds(session);
      context.textContent = templateById(session.templateId).name + t(" · Övning ", " · Exercise ") + (ids.indexOf(exercise.id)+1) + t(" av ", " of ") + ids.length;
    }
    const hasNext = session && sessionExerciseIds(session).some(id => id !== exercise.id && !session.completedExerciseIds.includes(id));
    els.quickLogSave.textContent = hasNext ? t("Spara och nästa", "Save and next") : onSaved ? t("Spara övning", "Save exercise") : t("Spara pass", "Save workout");
    openModal(els.quickLogBackdrop, els.quickLogDialog);
    els.quickLogDialog.scrollTop = 0;
  }

  function closeQuickLog({discard=false,saved=false}={}) {
    if (quickLogSaving && !saved) return false;
    if (quickLogDraftContext) {
      if (!saved && discard) {
        const dirty=quickDraftContent(quickDraftForm())!==quickLogDraftContext.baseline;
        if (dirty&&!window.confirm(t('Kasta osparade ändringar i övningen? Tidigare sparade set påverkas inte.','Discard unsaved exercise edits? Previously saved sets are unaffected.'))) return false;
        if(!discardQuickLogDraft()&&!quickLogDraftContext.stale)return false;
      } else if(!saved&&!persistQuickLogDraft())return false;
    }
    quickLogDraftContext=null;quickDraftStatus(null);
    invalidateSetUndo(els.quickLogSets);
    const exerciseId = quickLogExerciseId;
    const trigger = quickLogReturnFocus;
    const inSession=Boolean(quickLogOnSaved);
    quickLogExerciseId = null;
    quickLogReturnFocus = null;
    quickLogOnSaved = null;
    if (els.quickLogDate) els.quickLogDate.readOnly = false;
    els.quickLogForm.noValidate = false;
    closeModal(els.quickLogBackdrop, els.quickLogDialog);
    if(currentView==='templateRun')renderTemplateRun();
    focusReturn(trigger, exerciseId ? `[${inSession?'data-template-log-id':'data-log-id'}="${CSS.escape(exerciseId)}"]` : null);
    return true;
  }

  // --- Logg-dropdown i övningskortet (v85) -------------------------------
  // Panelen klonas från #exerciseLogTemplate in i kortet efter
  // .log-workout-btn och är gömd (hidden) initiellt. "Logga pass" togglar
  // hidden + aria-expanded + kortets .is-log-open; bara ett kort öppet i
  // taget. Den öppna panelen är en enda återanvänd nod så ifyllda värden
  // överlever omrendering av listan (sök/favorit/spara).
  function exerciseLogRefs() {
    if (!exerciseLogPanel) return {};
    return {
      meta: exerciseLogPanel.querySelector('[data-exercise-log-meta]'),
      date: exerciseLogPanel.querySelector('[data-exercise-log-date]'),
      sets: exerciseLogPanel.querySelector('[data-exercise-log-sets]'),
      rir: exerciseLogPanel.querySelector('[data-exercise-log-rir]'),
      note: exerciseLogPanel.querySelector('[data-exercise-log-note]'),
      exerciseNote: exerciseLogPanel.querySelector('[data-exercise-log-exercise-note]'),
      increaseWeightNext: exerciseLogPanel.querySelector('[data-exercise-log-increase-weight-next]'),
      weightReminder: exerciseLogPanel.querySelector('[data-exercise-log-weight-reminder]'),
      save: exerciseLogPanel.querySelector('[data-exercise-log-save]'),
    };
  }

  function ensureExerciseLogPanel() {
    if (exerciseLogPanel) return exerciseLogPanel;
    const template = $('exerciseLogTemplate');
    const panel = template?.content?.querySelector('[data-exercise-log-panel]');
    if (!panel) return null;
    exerciseLogPanel = panel.cloneNode(true);
    exerciseLogPanel.hidden = true;
    // The current design routes category logs to the dedicated exercise
    // view; if the optional inline template is used, match the same controls.
    const inlineForm = exerciseLogPanel.querySelector('[data-exercise-log-form]');
    const inlineMeta = exerciseLogPanel.querySelector('[data-exercise-log-meta]');
    const inlineSets = exerciseLogPanel.querySelector('[data-exercise-log-sets]');
    if (inlineForm && inlineMeta && inlineSets) {
      if (!exerciseLogPanel.querySelector('[data-exercise-log-increase-weight-next]')) {
        const label = document.createElement('label');
        label.className = 'weight-next-control';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.dataset.exerciseLogIncreaseWeightNext = '';
        const title = document.createElement('span');
        title.textContent = t('Öka vikten nästa gång', 'Increase weight next time');
        label.append(checkbox, title);
        inlineSets.after(label);
      }
      if (!exerciseLogPanel.querySelector('[data-exercise-log-weight-reminder]')) {
        const message = document.createElement('p');
        message.className = 'weight-next-reminder';
        message.dataset.exerciseLogWeightReminder = '';
        message.hidden = true;
        inlineMeta.after(message);
      }
    }
    const refs = exerciseLogRefs();
    refs.date?.addEventListener('change', () => {
      const exerciseId = openExerciseLogId, date = refs.date.value;
      resetWeightNextInput(refs.increaseWeightNext, refs.weightReminder, exerciseId,
        date, exerciseId && date ? workoutForDate(exerciseId,date) : null);
    });
    attachSetContainer(refs.sets);
    exerciseLogPanel.querySelector('[data-exercise-log-add-set]')
      ?.addEventListener('click', () => addSetTo(exerciseLogRefs().sets));
    exerciseLogPanel.querySelector('[data-exercise-log-cancel]')
      ?.addEventListener('click', () => closeExerciseLog({ focusButton: true }));
    refs.exerciseNote?.addEventListener('change', () => {
      const exercise = data.exercises.find((item) => item.id === openExerciseLogId);
      if (exercise) persistExerciseNote(exercise, refs.exerciseNote.value);
    });
    exerciseLogPanel.querySelector('[data-exercise-log-form]')
      ?.addEventListener('submit', submitExerciseLog);
    return exerciseLogPanel;
  }

  function fillExerciseLogPanel(exercise) {
    const refs = exerciseLogRefs();
    const today = localDateString();
    const sameDateWorkout = workoutForDate(exercise.id, today);
    const latest = latestWorkout(exercise.id);
    const changed=latest&&globalThis.GymloggAnalysis.executionSegment(exercise,latest.date)!==globalThis.GymloggAnalysis.executionSegment(exercise,today);
    if (refs.meta) {
      refs.meta.textContent = sameDateWorkout
        ? `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))}${t(" · Redigerar passet ", " · Editing workout ")}${formatDate(today)}`
        : latest
          ? `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))}${changed?t(" · Tidigare loggat: ", " · Previously logged: "):t(" · Förra: ", " · Previous: ")}${formatDate(latest.date)} · ${formatSets(latest)}${changed?' · '+comparisonReasonText('different-execution'):''}`
          : `${uiMuscle(normalizeMuscle(exercise.muscle, exercise.name))}${t(" · Inga pass ännu", " · No workouts yet")}`;
    }
    if (refs.date) { refs.date.value = today; refs.date.removeAttribute('aria-invalid'); }
    resetWeightNextInput(refs.increaseWeightNext, refs.weightReminder, exercise.id, today, sameDateWorkout);
    if (refs.note) refs.note.value = sameDateWorkout?.note || '';
    if (refs.rir) {
      refs.rir.value = normalizeRir(sameDateWorkout?.rir) === null
        ? '' : String(normalizeRir(sameDateWorkout.rir));
    }
    if (refs.exerciseNote) refs.exerciseNote.value = normalizeNote(exercise.note);
    const reference=comparableWorkout(exercise.id,today,sameDateWorkout?.templateId,sameDateWorkout?analysisLoadType(sameDateWorkout):null).workout;
    if (sameDateWorkout) resetSets(sameDateWorkout.sets, refs.sets, reference);
    else prefillSetsFromLatest(exercise, refs.sets, reference);
  }

  // Sätter aria-expanded/.is-log-open per kort och placerar panelen:
  // öppen (hidden av) i det öppna kortet, gömd klon i övriga kort.
  function syncExerciseLogPanel(categoryList = els.categoryList || $('categoryList')) {
    if (!categoryList) return;
    if (openExerciseLogId && !data.exercises.some((item) => item.id === openExerciseLogId)) {
      openExerciseLogId = null;
    }
    const templatePanel = $('exerciseLogTemplate')?.content
      ?.querySelector('[data-exercise-log-panel]');
    let openCardFound = false;
    categoryList.querySelectorAll('[data-exercise-card-id]').forEach((card) => {
      const button = card.querySelector('[data-log-id]');
      const isOpen = Boolean(openExerciseLogId)
        && card.dataset.exerciseCardId === openExerciseLogId;
      card.classList.toggle('is-log-open', isOpen);
      button?.setAttribute('aria-expanded', String(isOpen));
      card.querySelectorAll('[data-exercise-log-panel]').forEach((panel) => {
        if (panel !== exerciseLogPanel) panel.remove();
      });
      if (isOpen && exerciseLogPanel && button) {
        openCardFound = true;
        button.after(exerciseLogPanel);
        exerciseLogPanel.hidden = false;
      } else if (templatePanel && button
        && !card.querySelector('[data-exercise-log-panel]')) {
        const clone = templatePanel.cloneNode(true);
        clone.hidden = true;
        button.after(clone);
      }
    });
    if (exerciseLogPanel && !openCardFound) {
      invalidateSetUndo(exerciseLogRefs().sets);
      exerciseLogPanel.hidden = true;
    }
  }

  function closeExerciseLog({ focusButton = false } = {}) {
    if (exerciseLogPanel) invalidateSetUndo(exerciseLogRefs().sets);
    const exerciseId = openExerciseLogId;
    openExerciseLogId = null;
    if (exerciseLogPanel) exerciseLogPanel.hidden = true;
    syncExerciseLogPanel();
    if (focusButton && exerciseId) {
      document.querySelector(`[data-log-id="${CSS.escape(exerciseId)}"]`)
        ?.focus({ preventScroll: true });
    }
  }

  function toggleExerciseLog(exerciseId, button) {
    // Logga-pass-dropdownen finns bara i muskelgrupperna.
    if (!button?.closest?.('[data-muscle-group]')) return;
    const exercise = data.exercises.find((item) => item.id === exerciseId);
    if (!exercise) return;
    if (!ensureExerciseLogPanel()) { openQuickLog(exerciseId, button); return; }
    if (openExerciseLogId === exercise.id) { closeExerciseLog(); return; }
    fillExerciseLogPanel(exercise);
    openExerciseLogId = exercise.id;
    syncExerciseLogPanel();
    wireLogClock(exerciseLogPanel.querySelector('[data-log-clock]'));
    renderInlineStopwatches();
    window.requestAnimationFrame(() => {
      exerciseLogPanel?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }

  async function submitExerciseLog(event) {
    event.preventDefault();
    if (exerciseLogSaving) return;
    const exercise = data.exercises.find((item) => item.id === openExerciseLogId);
    if (!exercise) { closeExerciseLog(); return; }
    const refs = exerciseLogRefs();
    const date = refs.date?.value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      if (refs.date) markInvalid(refs.date, t("Välj ett giltigt datum.", "Choose a valid date."));
      return;
    }
    refs.date?.removeAttribute('aria-invalid');
    const sets = parseSets(refs.sets);
    if (!sets) return;
    const increaseWeightNext = refs.increaseWeightNext?.checked;
    beginSetSave(refs.sets);
    exerciseLogSaving = true;
    if (refs.save) refs.save.disabled = true;
    if (refs.increaseWeightNext) refs.increaseWeightNext.disabled = true;
    try {
      if (!await persistExerciseNote(exercise, refs.exerciseNote?.value ?? exercise.note)) return;
      if (await saveWorkout(exercise, date, sets, refs.note?.value || '', refs.rir?.value ?? null, increaseWeightNext)) {
        closeExerciseLog({ focusButton: true });
      }
    } finally {
      endSetSave(refs.sets);
      exerciseLogSaving = false;
      if (refs.increaseWeightNext) refs.increaseWeightNext.disabled = false;
      const save = exerciseLogRefs().save;
      if (save) save.disabled = false;
    }
  }

  els.quickLogDate?.addEventListener('change', () => {
    if (quickLogOnSaved || !quickLogExerciseId || quickLogSaving) return;
    const date = els.quickLogDate.value;
    resetWeightNextInput($('quickLogIncreaseWeightNext'), $('quickLogWeightReminder'), quickLogExerciseId,
      date, date ? workoutForDate(quickLogExerciseId, date) : null);
  });
  els.quickLogCancel?.addEventListener('click', (event) => {
    event.preventDefault();
    closeQuickLog({discard:true});
  });
  els.quickLogSave?.addEventListener('click', () => {
    if (els.quickLogSave.type !== 'submit') els.quickLogForm?.requestSubmit();
  });
  els.quickLogBackdrop?.addEventListener('click', (event) => {
    if (event.target === els.quickLogBackdrop) closeQuickLog();
  });
  async function stageTemplateWorkout(exercise, sets, note, rir, exerciseNote, increaseWeightNext = undefined) {
    const session = data.activeTemplateSession;
    if (!session || templateSessionSaving || !sessionExerciseIds(session).includes(exercise.id)) return false;
    if (sets.length > 100 || sets.some(set => set.reps > 1000 || set.weight > 2000)) {
      showToast(t("Kontrollera antal set, reps och vikt.", "Check the number of sets, reps and weight."));
      return false;
    }
    const previous = snapshotData();
    const previousDraft = draftWorkout(exercise.id, session);
    const authoredWeightReminder = typeof increaseWeightNext === 'boolean' ? increaseWeightNext : previousDraft?.increaseWeightNext;
    const exerciseIndex = normalizeExerciseIndex(previousDraft?.exerciseIndex)
      ?? normalizeExerciseIndex(sessionExerciseIds(session).indexOf(exercise.id));
    const loadType = previousDraft ? normalizeLoadType(previousDraft.loadType) : knownLoadType(exercise.loadType);
    session.draftWorkouts = (session.draftWorkouts || []).filter(item => item.exerciseId !== exercise.id);
    session.draftWorkouts.push({ exerciseId: exercise.id, sets: sets.map(set => ({...set})),
      note: normalizeNote(note), rir: normalizeRir(rir), exerciseNote: normalizeNote(exerciseNote),
      ...(typeof authoredWeightReminder === 'boolean' ? { increaseWeightNext: authoredWeightReminder } : {}),
      ...(loadType ? { loadType } : {}),
      ...(previousDraft ? workoutMuscleContext(previousDraft) : snapshotExerciseMuscles(exercise)),
      ...(exerciseIndex !== null ? { exerciseIndex } : {}) });
    if (!session.completedExerciseIds.includes(exercise.id)) session.completedExerciseIds.push(exercise.id);
    advanceQuickDraftBasis(session,exercise.id);
    if (!await saveData({ sync: false, expectedDraftRaw:quickLogDraftContext?.expected })) { data = previous; render(); return false; }
    render();
    hideToast(); // klarmarkeringen räcker; täck inte knappen Spara pass
    feedbackHaptic();
    return true;
  }

  for(const event of ['input','change'])els.quickLogForm.addEventListener(event,()=>{if(!quickLogSaving)persistQuickLogDraft();});
  els.quickLogForm.addEventListener('click',event=>{
    if(!quickLogSaving&&event.target.closest('.stepper-btn,.remove-set-btn,#quickAddSetBtn,#toastActionBtn'))persistQuickLogDraft();
  });
  els.quickLogForm.addEventListener('toggle',event=>{if(event.target.matches('details')&&!quickLogSaving&&quickLogDraftContext&&quickDraftContent(quickDraftForm())!==quickLogDraftContext.baseline)persistQuickLogDraft();},true);
  window.addEventListener('beforeunload',event=>{if(quickLogDraftContext?.failed&&quickDraftContent(quickDraftForm())!==quickLogDraftContext.baseline){event.preventDefault();event.returnValue='';}});
  window.addEventListener('pagehide',()=>{if(!quickLogSaving)persistQuickLogDraft();});
  window.addEventListener('storage',event=>{
    if(event.key!==QUICKLOG_DRAFT_KEY&&event.key!==null)return;
    if(quickLogDraftContext){
      // A queued storage event may describe an older state than the value
      // already restored by this tab. Compare the current value, not payload.
      try {if(readQuickDrafts().raw!==quickLogDraftContext.expected){quickLogDraftContext.stale=true;quickDraftStatus('stale');}}
      catch {quickLogDraftContext.failed=true;quickDraftStatus('failed');}
    } else if(currentView==='templateRun'&&!quickLogExerciseId)renderTemplateRun();
  });
  els.quickLogForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (quickLogSaving) return;
    const exercise = (quickLogOnSaved ? sessionExercises() : data.exercises).find((item) => item.id === quickLogExerciseId);
    if (!exercise) { closeQuickLog(); return; }
    const date = quickLogOnSaved ? data.activeTemplateSession?.date : (els.quickLogDate?.value || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      if (els.quickLogDate) markInvalid(els.quickLogDate, t("Välj ett giltigt datum.", "Choose a valid date."));
      return;
    }
    els.quickLogDate?.removeAttribute('aria-invalid');
    if(quickLogOnSaved&&!persistQuickLogDraft())return;
    const sets = parseSets(els.quickLogSets);
    if (!sets) return;
    beginSetSave(els.quickLogSets);
    quickLogSaving = true;
    if (els.quickLogSave) els.quickLogSave.disabled = true;
    els.quickLogForm.inert=true;
    try {
      const onSaved = quickLogOnSaved;
      const exerciseNote = els.quickLogExerciseNote?.value ?? exercise.note;
      const increaseWeightNext = $('quickLogIncreaseWeightNext').checked;
      const saved = onSaved
        ? await stageTemplateWorkout(exercise, sets, els.quickLogNote?.value || '', els.quickLogRir?.value ?? null, exerciseNote, increaseWeightNext)
        : await persistExerciseNote(exercise, exerciseNote)
          && await saveWorkout(exercise, date, sets, els.quickLogNote?.value || '', els.quickLogRir?.value ?? null, increaseWeightNext);
      if (saved) {
        if(onSaved)discardQuickLogDraft({durable:true});
        closeQuickLog({saved:true});
        if (onSaved) await onSaved(exercise.id);
      }
    } finally {
      endSetSave(els.quickLogSets);
      quickLogSaving = false;
      els.quickLogForm.inert=false;
      if (els.quickLogSave) els.quickLogSave.disabled = false;
    }
  });

  function clearCategorySearch() {
    categorySearchQuery = '';
    searchCategoryGroup = undefined;
    if (els.categorySearch) els.categorySearch.value = '';
    renderCategories();
    els.categorySearch?.focus({ preventScroll: true });
  }
  els.categorySearch?.addEventListener('input', () => {
    categorySearchQuery = els.categorySearch.value;
    searchCategoryGroup = undefined;
    renderCategories();
  });
  els.categorySearch?.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); clearCategorySearch(); }
  });
  els.categorySearchClear?.addEventListener('click', clearCategorySearch);

  // --- Ändra övningar i pågående mallpass -----------------------------------
  // Ändringar gäller bara det pågående passets övningar och utkast.
  function ensureTemplateAddSwapButton() {
    let btn = els.templateAddSwapExerciseBtn || $('templateAddSwapExerciseBtn')
      || document.querySelector('[data-template-add-swap-exercise]');
    if (!btn) {
      const list = els.templateRunList || $('templateRunList');
      if (!list?.parentNode) return null;
      btn = document.createElement('button');
      btn.id = 'templateAddSwapExerciseBtn';
      btn.type = 'button';
      btn.className = 'template-add-swap-btn btn-edit';
      btn.dataset.templateAddSwapExercise = '';
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.innerHTML = `<span class="template-add-swap-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16 16.5 3.5a2.83 2.83 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/></svg></span><span>${t("Ändra pass", "Edit workout")}</span>`;
      list.parentNode.insertBefore(btn, list.nextSibling);
    }
    els.templateAddSwapExerciseBtn = btn;
    if (!btn.dataset.templateSessionBound) {
      btn.dataset.templateSessionBound = '1';
      btn.addEventListener('click', () => openTemplateSessionEditor(btn));
    }
    return btn;
  }

  function ensureTemplateSessionEditor() {
    let backdrop = $('templateSessionExerciseBackdrop');
    if (backdrop) return backdrop;
    if (!$('templateSessionExerciseStyle')) {
      const style = document.createElement('style');
      style.id = 'templateSessionExerciseStyle';
      style.textContent = `
        #templateSessionExerciseBackdrop{position:fixed;inset:0;z-index:60;display:flex;
          align-items:flex-end;justify-content:center;
          padding:12px 12px calc(12px + env(safe-area-inset-bottom));
          background:rgb(0 0 0/.55);overscroll-behavior:contain}
        #templateSessionExerciseBackdrop[hidden]{display:none!important}
        #templateSessionExerciseDialog{display:flex;flex-direction:column;gap:14px;
          width:min(100%,620px);max-width:100%;max-height:min(92dvh,840px);min-width:0;
          overflow-y:auto;overscroll-behavior:contain;padding:20px 16px calc(16px + env(safe-area-inset-bottom));
          background:var(--card,#111113);color:var(--text,#fafafa);
          border:1px solid var(--line-strong,rgb(255 255 255/.18));border-radius:var(--radius);
          box-shadow:0 24px 60px rgb(0 0 0/.5)}
        #templateSessionExerciseDialog h2{margin:0;overflow-wrap:anywhere}
        #templateSessionExerciseDialog .template-session-note{margin:0;color:var(--muted,#a1a1aa);
          font-size:.9rem;line-height:1.45}
        #templateSessionExerciseForm{display:grid;gap:14px;min-width:0}
        #templateSessionExerciseForm [hidden]{display:none!important}
        .template-session-actions{display:flex;gap:8px;min-width:0}
        .template-session-actions>*{flex:1;min-width:0;min-height:50px;white-space:nowrap}
        #templateSessionExerciseForm[data-mode="remove"] .template-session-actions{
          display:grid;grid-template-columns:1fr 1.35fr}
        #templateSessionExerciseForm[data-mode="remove"] .template-session-actions>*{
          white-space:normal;overflow-wrap:anywhere;padding-inline:8px}
        #templateSessionExerciseForm[data-mode="remove"] #templateSessionHint{
          padding:9px 10px;background:var(--panel-2,#191b17);border-radius:11px;font-size:13px}
        #templateSessionExerciseForm [data-template-session-mode]:disabled{opacity:.42;cursor:not-allowed}`;
      document.head?.appendChild(style);
    }
    backdrop = document.createElement('div');
    backdrop.id = 'templateSessionExerciseBackdrop';
    backdrop.className = 'modal-backdrop template-session-backdrop';
    backdrop.hidden = true;
    backdrop.innerHTML = `
      <div id="templateSessionExerciseDialog" class="modal-dialog template-session-dialog"
           role="dialog" aria-modal="true" aria-labelledby="templateSessionExerciseTitle">
        <h2 id="templateSessionExerciseTitle">${t("Ändra pass", "Edit workout")}</h2>
        <p class="template-session-note">${t("Gäller bara det här passet. Passmallen ändras inte.", "Applies only to this workout. The template is unchanged.")}</p>
        <form id="templateSessionExerciseForm">
          <div class="segmented" role="group" aria-label="${t("Välj åtgärd", "Choose action")}">
            <button type="button" data-template-session-mode="add" aria-pressed="true">${t("Lägg till", "Add")}</button>
            <button type="button" data-template-session-mode="swap" aria-pressed="false">${t("Byt ut", "Swap")}</button>
            <button type="button" data-template-session-mode="remove" aria-pressed="false">${t("Ta bort", "Remove")}</button>
          </div>
          <div class="field" id="templateSessionSwapTargetWrap" hidden>
            <label for="templateSessionSwapTarget">${t("Byt ut den här övningen", "Swap this exercise")}</label>
            <select id="templateSessionSwapTarget"></select>
          </div>
          <div class="field" id="templateSessionRemoveTargetWrap" hidden>
            <label for="templateSessionRemoveTarget">${t("Välj övning att hoppa över", "Select exercise to skip")}</label>
            <select id="templateSessionRemoveTarget"></select>
          </div>
          <div class="segmented" id="templateSessionSourceWrap" role="group" aria-label="${t("Befintlig eller helt ny övning", "Existing or new exercise")}">
            <button type="button" data-template-session-source="existing" aria-pressed="true">${t("Befintlig", "Existing")}</button>
            <button type="button" data-template-session-source="new" aria-pressed="false">${t("Helt ny", "New")}</button>
          </div>
          <div class="field" id="templateSessionExistingWrap">
            <label for="templateSessionExisting" id="templateSessionExistingLabel">${t("Välj övning", "Choose exercise")}</label>
            <select id="templateSessionExisting"></select>
          </div>
          <div id="templateSessionNewWrap" hidden>
            <div class="field">
              <label for="templateSessionNewName">${t("Namn på nya övningen", "Name of the new exercise")}</label>
              <input id="templateSessionNewName" type="text" autocomplete="off"
                     placeholder="${t("T.ex. Kabelrodd", "E.g. cable row")}" maxlength="80">
            </div>
            <div class="field" style="margin-top:12px">
              <label for="templateSessionNewMuscle">${t("Muskelgrupp", "Muscle group")}</label>
              <select id="templateSessionNewMuscle">
                <option value="">${t("Automatiskt", "Automatic")}</option>
                ${MUSCLE_GROUPS.map((group) => `<option value="${escapeHtml(group)}">${escapeHtml(uiMuscle(group))}</option>`).join('')}
              </select>
            </div>
            <div class="field" style="margin-top:12px">
              <label for="templateSessionNewMuscleRegion">${t("Primärt fokus (valfritt)", "Primary focus (optional)")}</label>
              <select id="templateSessionNewMuscleRegion"><option value="">${t("Ej angivet", "Not specified")}</option></select>
            </div>
            <div class="field" style="margin-top:12px">
              <label for="templateSessionNewLoadType">${t("Belastningstyp (valfritt)", "Load type (optional)")}</label>
              <select id="templateSessionNewLoadType" aria-describedby="templateSessionLoadTypeHelp">
                <option value="unknown">${t("Ej angiven", "Not specified")}</option>
                <option value="external">${t("Extern vikt", "External weight")}</option>
                <option value="bodyweight">${t("Kroppsvikt / extra vikt", "Bodyweight / added weight")}</option>
                <option value="assisted">${t("Assisterad övning", "Assisted exercise")}</option>
              </select>
              <small class="muted" id="templateSessionLoadTypeHelp">${t("Vid kroppsvikt är loggad vikt extra belastning; vid assistans är det hjälpvikt.", "For bodyweight exercises, log the added weight; for assisted exercises, log the assistance weight.")}</small>
            </div>
            <div class="field" style="margin-top:12px">
              <label for="templateSessionNewWeightStep">${t("Viktsteg (kg, valfritt)", "Weight step (kg, optional)")}</label>
              <input id="templateSessionNewWeightStep" type="text" inputmode="decimal" autocomplete="off" placeholder="${t('2,5','2.5')}" aria-describedby="templateSessionNewWeightStepHelp">
              <small class="muted" id="templateSessionNewWeightStepHelp">${t("Tomt = 2,5 kg per tryck på +/−.", "Blank = 2.5 kg per +/− press.")}</small>
            </div>
          </div>
          <p class="template-session-note" id="templateSessionHint" aria-live="polite"></p>
          <div class="template-session-actions">
            <button type="button" class="ghost" id="templateSessionCancel">${t("Avbryt", "Cancel")}</button>
            <button type="submit" class="primary" id="templateSessionSave">${t("Lägg till i passet", "Add to workout")}</button>
          </div>
        </form>
      </div>`;
    document.body?.appendChild(backdrop);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeTemplateSessionEditor();
    });
    $('templateSessionCancel')?.addEventListener('click', closeTemplateSessionEditor);
    backdrop.querySelectorAll('[data-template-session-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.disabled || templateSessionRemoveBusy) return;
        templateSessionEditorMode = button.dataset.templateSessionMode;
        refreshTemplateSessionEditor();
      });
    });
    backdrop.querySelectorAll('[data-template-session-source]').forEach((button) => {
      button.addEventListener('click', () => {
        templateSessionEditorSource = button.dataset.templateSessionSource;
        refreshTemplateSessionEditor();
        // Ingen autofocus på namn-fältet för helt ny övning: tangentbordet
        // ska bara öppnas när användaren själv trycker i fältet.
      });
    });
    $('templateSessionRemoveTarget')?.addEventListener('change', refreshTemplateSessionRemoveHint);
    bindMuscleRegionSelect($('templateSessionNewMuscleRegion'), $('templateSessionNewMuscle'), $('templateSessionNewName'));
    bindSecondaryMuscles('templateSessionSecondaryMuscles', $('templateSessionNewLoadType'), $('templateSessionNewMuscle'), $('templateSessionNewName'));
    $('templateSessionExerciseForm')?.addEventListener('submit', applyTemplateSessionExercise);
    return backdrop;
  }

  function refreshTemplateSessionRemoveHint() {
    const session = data.activeTemplateSession;
    const hint = $('templateSessionHint');
    if (!session || !hint || templateSessionEditorMode !== 'remove') return;
    const targetId = $('templateSessionRemoveTarget')?.value || '';
    const draft = draftWorkout(targetId, session);
    const raw = pendingQuickDrafts(session).some(item => item.exerciseId === targetId);
    if (draft || raw) {
      hint.textContent = t(
        "Övningens sparade set och osparade ändringar tas bort ur det här utkastet. Du får bekräfta först.",
        "The exercise’s saved sets and unsaved edits will be removed from this draft. You will be asked to confirm first."
      );
    } else {
      hint.textContent = t(
        "Inga set loggade. Övningen tas bara bort från det påbörjade passet.",
        "No sets logged. The exercise is removed only from this workout."
      );
    }
    const saveBtn = $('templateSessionSave');
    if (saveBtn) saveBtn.disabled = templateSessionRemoveBusy || !sessionExerciseIds(session).includes(targetId);
  }

  function refreshTemplateSessionEditor() {
    const session = data.activeTemplateSession;
    const template = session ? templateById(session.templateId) : null;
    if (!template) return;
    const ids = sessionExerciseIds(session, template);
    const inSession = new Set(ids);
    const completed = new Set(session.completedExerciseIds || []);
    const byId = new Map(sessionExercises(session).map((exercise) => [exercise.id, exercise]));

    if (!ids.length && templateSessionEditorMode !== 'add') templateSessionEditorMode = 'add';
    const removing = templateSessionEditorMode === 'remove';
    $('templateSessionExerciseForm').dataset.mode = templateSessionEditorMode;
    document.querySelectorAll('[data-template-session-mode]').forEach((button) => {
      button.disabled = button.dataset.templateSessionMode !== 'add' && !ids.length;
      button.setAttribute('aria-pressed', String(button.dataset.templateSessionMode === templateSessionEditorMode));
    });
    document.querySelectorAll('[data-template-session-source]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.templateSessionSource === templateSessionEditorSource));
    });

    const swapWrap = $('templateSessionSwapTargetWrap');
    if (swapWrap) swapWrap.hidden = templateSessionEditorMode !== 'swap';
    const swapSelect = $('templateSessionSwapTarget');
    if (swapSelect) {
      const previous = swapSelect.value;
      // Föreslå nästa oklara övning först — den man oftast behöver byta ut.
      const nextId = ids.find((id) => !completed.has(id)) || ids[0] || '';
      swapSelect.innerHTML = ids.map((id) => {
        const exercise = byId.get(id);
        if (!exercise) return '';
        return `<option value="${escapeHtml(id)}">${escapeHtml(exercise.name)}${completed.has(id) ? t(" · klar", " · done") : ''}</option>`;
      }).join('');
      swapSelect.value = ids.includes(previous) ? previous : nextId;
    }

    const removeWrap = $('templateSessionRemoveTargetWrap');
    removeWrap.hidden = !removing;
    const removeSelect = $('templateSessionRemoveTarget');
    if (removing) {
      const previous = removeSelect.value;
      const nextId = ids.find((id) => !completed.has(id)) || ids[0] || '';
      const pending = new Set(pendingQuickDrafts(session).map(item => item.exerciseId));
      removeSelect.replaceChildren(...ids.map((id) => {
        const name = byId.get(id)?.name || id;
        const suffix = draftWorkout(id, session) || pending.has(id) ? t(' (utkast)', ' (draft)') : '';
        return new Option(name + suffix, id);
      }));
      removeSelect.value = ids.includes(previous) ? previous : nextId;
    }
    $('templateSessionSourceWrap').hidden = removing;
    const saveBtn = $('templateSessionSave');
    saveBtn.classList.toggle('danger', removing);
    saveBtn.classList.toggle('primary', !removing);
    saveBtn.disabled = templateSessionRemoveBusy;
    if (removing) {
      $('templateSessionExistingWrap').hidden = true;
      $('templateSessionNewWrap').hidden = true;
      saveBtn.textContent = t('Ta bort från passet', 'Remove from workout');
      refreshTemplateSessionRemoveHint();
      return;
    }

    const candidates = sortedExercises().filter((exercise) => !inSession.has(exercise.id));
    if (!candidates.length && templateSessionEditorSource === 'existing') {
      templateSessionEditorSource = 'new';
      document.querySelectorAll('[data-template-session-source]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.templateSessionSource === 'new'));
      });
    }
    const existingWrap = $('templateSessionExistingWrap');
    if (existingWrap) existingWrap.hidden = templateSessionEditorSource !== 'existing';
    const newWrap = $('templateSessionNewWrap');
    if (newWrap) newWrap.hidden = templateSessionEditorSource !== 'new';
    const existingLabel = $('templateSessionExistingLabel');
    if (existingLabel) {
      existingLabel.textContent = templateSessionEditorMode === 'swap'
        ? t("Byt till befintlig övning", "Swap to an existing exercise") : t("Lägg till befintlig övning", "Add an existing exercise");
    }
    const existingSelect = $('templateSessionExisting');
    if (existingSelect) {
      const previous = existingSelect.value;
      existingSelect.innerHTML = candidates.length
        ? MUSCLE_GROUPS.map((group) => {
          const groupExercises = candidates
            .filter((exercise) => normalizeMuscle(exercise.muscle, exercise.name) === group);
          if (!groupExercises.length) return '';
          return `<optgroup label="${escapeHtml(uiMuscle(group))}">${groupExercises.map((exercise) =>
            `<option value="${escapeHtml(exercise.id)}">${escapeHtml(exercise.name)}</option>`).join('')}</optgroup>`;
        }).join('')
        : t("<option value=\"\">Inga andra övningar finns ännu</option>", "<option value=\"\">No other exercises yet</option>");
      if (candidates.some((exercise) => exercise.id === previous)) existingSelect.value = previous;
    }

    const hint = $('templateSessionHint');
    if (hint) {
      hint.textContent = templateSessionEditorMode === 'swap'
        ? t("Den nya övningen tar samma plats i passet. Den gamla övningens loggade set ligger kvar i utkastet.", "The new exercise takes the same place in the workout. The old exercise’s logged sets remain in the draft.")
        : t("Övningen läggs till sist i det här passet.", "The exercise is added to the end of this workout.");
    }
    if (saveBtn) {
      saveBtn.textContent = templateSessionEditorSource === 'new'
        ? (templateSessionEditorMode === 'swap' ? t("Skapa och byt ut", "Create and swap") : t("Skapa och lägg till", "Create and add"))
        : (templateSessionEditorMode === 'swap' ? t("Byt ut i passet", "Swap in workout") : t("Lägg till i passet", "Add to workout"));
    }
  }

  function openTemplateSessionEditor(trigger = null) {
    if (templateSessionRemoveBusy) return;
    const session = data.activeTemplateSession;
    if (!session || !templateById(session.templateId)) {
      showToast(t("Starta ett mallpass först.", "Start a template workout first."));
      return;
    }
    templateSessionEditorReturnFocus = trigger;
    templateSessionEditorMode = 'add';
    templateSessionEditorSource = 'existing';
    const backdrop = ensureTemplateSessionEditor();
    const nameInput = $('templateSessionNewName');
    if (nameInput) { nameInput.value = ''; nameInput.removeAttribute('aria-invalid'); }
    $('templateSessionRemoveTarget')?.replaceChildren();
    const weightStepInput = $('templateSessionNewWeightStep');
    if (weightStepInput) { weightStepInput.value = ''; weightStepInput.removeAttribute('aria-invalid'); }
    const muscleSelect = $('templateSessionNewMuscle');
    if (muscleSelect) muscleSelect.value = '';
    if ($('templateSessionNewLoadType')) $('templateSessionNewLoadType').value = 'unknown';
    refreshSecondaryMuscles('templateSessionSecondaryMuscles', muscleSelect, $('templateSessionNewName'), [], true);
    refreshMuscleRegionSelect($('templateSessionNewMuscleRegion'), muscleSelect, $('templateSessionNewName'), '');
    refreshTemplateSessionEditor();
    openModal(backdrop, $('templateSessionExerciseDialog'));
    // Öppna utan autofokus: tangentbord och listväljare visas först vid tryck.
  }

  function closeTemplateSessionEditor() {
    if (templateSessionRemoveBusy) return;
    const backdrop = $('templateSessionExerciseBackdrop');
    if (!backdrop || backdrop.hidden) return;
    closeModal(backdrop, $('templateSessionExerciseDialog'));
    const trigger = templateSessionEditorReturnFocus;
    templateSessionEditorReturnFocus = null;
    focusReturn(trigger, '#templateAddSwapExerciseBtn');
  }

  // Remove only the chosen exercise from the in-progress workout. A
  // completed workout, the template and exercise library are never touched;
  // earlier swap-outs intentionally retain their already staged sets.
  async function removeTemplateSessionExercise(targetId) {
    const session=data.activeTemplateSession;
    if(!session||templateSessionSaving||quickLogSaving||quickLogDraftContext||pendingLocalWrites)return false;
    const ids=sessionExerciseIds(session),index=ids.indexOf(targetId);
    if(index<0)return false;
    const exercise=sessionExercises(session).find(item=>item.id===targetId);
    if(!exercise)return false;
    const expected=expectedQuickDraftRaw();
    if(!expected.ok)return false;
    const oldBasis=quickDraftBasis(session,targetId);
    const raw=expected.raw?JSON.parse(expected.raw):null;
    // Even a malformed stored form for this exact basis warrants explicit
    // discard confirmation; do not throw while trying to validate its rows.
    const dirty=raw?.scope===quickDraftScope(session)&&Array.isArray(raw.drafts)
      && raw.drafts.some(item=>item?.exerciseId===targetId&&item.basis===oldBasis);
    const draft=draftWorkout(targetId,session);
    const hasData=Boolean(draft||dirty);
    if(hasData&&!window.confirm(t(
      `Ta bort ${exercise.name} från det här passet? Övningens loggade set i utkastet och eventuella osparade ändringar tas bort. Mallen och tidigare sparad historik påverkas inte.`,
      `Remove ${exercise.name} from this workout? Its logged sets in the draft and any unsaved edits will be discarded. The template and previously saved history are unaffected.`
    )))return false;

    const count=plannedSets(session,targetId),wasDone=(session.completedExerciseIds||[]).includes(targetId);
    const removedNewExercise=(session.draftExercises||[]).find(item=>item.id===targetId);
    const remaining=ids.filter(id=>id!==targetId);
    const model=data;
    const next={...session,exerciseIds:remaining,setCounts:templateSetCounts(session.setCounts,remaining),
      completedExerciseIds:(session.completedExerciseIds||[]).filter(id=>id!==targetId),
      draftWorkouts:(session.draftWorkouts||[]).filter(item=>item.exerciseId!==targetId),
      draftExercises:(session.draftExercises||[]).filter(item=>item.id!==targetId)};
    // Tombstone invalidates stale forms even if their best-effort cleanup
    // fails. Re-adding an existing exercise starts from fresh values.
    advanceQuickDraftBasis(next,targetId);
    templateSessionSaving=true;
    model.activeTemplateSession=next;
    try {
      if(!await saveData({sync:false,expectedDraftRaw:expected.raw})){
        if(data===model&&model.activeTemplateSession===next)model.activeTemplateSession=session;
        render();return false;
      }
    } finally {templateSessionSaving=false;}
    retireQuickDraftExercise(session,targetId,oldBasis);
    render();

    // Only undo an unlogged removal. Undo is scoped to the exact deletion
    // and may not override even a newer local write attempt or raw editor
    // change. It restores only this item, with a new editor basis.
    const epoch=localWriteEpoch,fingerprint=sessionFingerprint(next);
    const undo=!hasData?async()=>{
      const current=data.activeTemplateSession;
      if(data!==model||!current||templateSessionSaving||quickLogSaving||quickLogDraftContext||pendingLocalWrites
          ||localWriteEpoch!==epoch||sessionFingerprint(current)!==fingerprint
          ||document.body.classList.contains('account-required')){
        showToast(t('Kan inte ångra: passet har ändrats.','Cannot undo: the workout has changed.'));return;
      }
      const rawExpected=expectedQuickDraftRaw();if(!rawExpected.ok)return;
      const restoredIds=sessionExerciseIds(current);
      if(restoredIds.includes(targetId))return;
      restoredIds.splice(Math.min(index,restoredIds.length),0,targetId);
      const restored={...current,exerciseIds:restoredIds,setCounts:templateSetCounts(current.setCounts,restoredIds),
        completedExerciseIds:[...(current.completedExerciseIds||[])]};
      if(count!==null)restored.setCounts={...restored.setCounts,[targetId]:count};
      if(wasDone)restored.completedExerciseIds.push(targetId);
      if(removedNewExercise)restored.draftExercises=[...(current.draftExercises||[]),removedNewExercise];
      advanceQuickDraftBasis(restored,targetId);
      templateSessionSaving=true;model.activeTemplateSession=restored;
      try {
        if(!await saveData({sync:false,expectedDraftRaw:rawExpected.raw})){
          if(data===model&&model.activeTemplateSession===restored)model.activeTemplateSession=current;
          render();return;
        }
      } finally {templateSessionSaving=false;}
      render();showToast(t('Övningen återställdes i passet.','Exercise restored to this workout.'));
    }:null;
    showToast(`${exercise.name}${t(' togs bort från det här passet.',' removed from this workout.')}`,
      undo?{label:t('Ångra','Undo'),onClick:undo}:null);
    return true;
  }

  async function applyTemplateSessionExercise(event) {
    event.preventDefault();
    if (templateSessionRemoveBusy) return;
    if (templateSessionEditorMode === 'remove') {
      const form = $('templateSessionExerciseForm');
      const targetId = $('templateSessionRemoveTarget')?.value || '';
      if (!sessionExerciseIds().includes(targetId)) {
        showToast(t('Välj en övning först.', 'Select an exercise first.'));
        return;
      }
      templateSessionRemoveBusy = true;
      form.inert = true;
      $('templateSessionSave').disabled = true;
      let saved = false;
      try {
        saved = await removeTemplateSessionExercise(targetId);
      } finally {
        templateSessionRemoveBusy = false;
        form.inert = false;
        $('templateSessionSave').disabled = false;
      }
      if (saved) closeTemplateSessionEditor();
      else refreshTemplateSessionEditor();
      return;
    }
    const session = data.activeTemplateSession;
    const template = session ? templateById(session.templateId) : null;
    if (!template) { closeTemplateSessionEditor(); return; }
    const ids = sessionExerciseIds(session, template);
    const expected=templateSessionEditorMode==='swap'?expectedQuickDraftRaw():{ok:true,raw:undefined};if(!expected.ok)return;
    const snapshot = snapshotData();
    let replacedId=null;
    let exercise = null;
    let created = false;

    if (templateSessionEditorSource === 'new') {
      const nameInput = $('templateSessionNewName');
      const name = nameInput?.value.trim().slice(0, 80) || '';
      if (!name) {
        if (nameInput) markInvalid(nameInput, t("Skriv ett namn på övningen.", "Enter a name for the exercise."));
        return;
      }
      nameInput?.removeAttribute('aria-invalid');
      exercise = sessionExercises(session).find(item => item.name.trim().toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE')) || null;
      if (exercise && ids.includes(exercise.id)) {
        markInvalid(nameInput, `${exercise.name}${t(" finns redan i passet.", " is already in this workout.")}`);
        return;
      }
      const step = readWeightStep($('templateSessionNewWeightStep'));
      if (!step.ok) return;
      if (!exercise) {
        const muscleValue = $('templateSessionNewMuscle')?.value || '';
        const muscle = muscleValue
          ? normalizeMuscle(muscleValue, name)
          : (inferMuscleFromName(name) || 'Övrigt');
        const muscleRegion = normalizeMuscleRegion($('templateSessionNewMuscleRegion')?.value, muscle);
        const loadType = normalizeLoadType($('templateSessionNewLoadType')?.value);
        exercise = {
          id: uid(), name, muscle, ...(muscleRegion ? { muscleRegion } : {}), ...(loadType ? { loadType } : {}), ...(step.value!==null?{weightStepKg:step.value}:{}), secondaryMuscles: normalizeSecondaryMuscles(readSecondaryMuscles('templateSessionSecondaryMuscles'), muscle), favorite: false,
          order: nextExerciseOrder(muscle), createdAt: new Date().toISOString(),
        };
        session.draftExercises = [...(session.draftExercises || []), exercise];
        created = true;
      }
    } else {
      const selectedId = $('templateSessionExisting')?.value || '';
      exercise = data.exercises.find((item) => item.id === selectedId) || null;
      if (!exercise) { showToast(t("Välj en övning först.", "Select an exercise first.")); return; }
      if (ids.includes(exercise.id)) {
        showToast(`${exercise.name}${t(" finns redan i passet.", " is already in this workout.")}`);
        return;
      }
    }

    let message;
    if (templateSessionEditorMode === 'swap') {
      const targetId = $('templateSessionSwapTarget')?.value || '';
      const index = ids.indexOf(targetId);
      if (index < 0) { data = snapshot; showToast(t("Välj vilken övning som ska bytas ut.", "Choose which exercise to swap out.")); return; }
      if(pendingQuickDrafts(session).some(item=>item.exerciseId===targetId)&&!window.confirm(t('Övningen har osparade ändringar. Kasta dem och byt övning?', 'The exercise has unsaved edits. Discard them and swap exercise?'))) {data=snapshot;return;}
      const replaced = sessionExercises(session).find((item) => item.id === targetId);
      replacedId=targetId;advanceQuickDraftBasis(session,targetId);advanceQuickDraftBasis(session,exercise.id);
      ids[index] = exercise.id;
      const count = plannedSets(session, targetId);
      session.setCounts = templateSetCounts(session.setCounts, ids);
      if (count) session.setCounts = { ...session.setCounts, [exercise.id]: count };
      // Den utbytta övningens loggade set rörs inte; bara klarmarkeringen
      // följer inte med till ersättaren.
      session.completedExerciseIds = (session.completedExerciseIds || [])
        .filter((id) => id !== targetId && id !== exercise.id);
      message = `${replaced?.name || t("Övningen", "The exercise")}${t(" byttes mot ", " swapped for ")}${exercise.name}${t(" i det här passet.", " in this workout.")}`;
    } else {
      ids.push(exercise.id);
      message = created
        ? `${exercise.name}${t(" skapades och lades till i passet.", " created and added to the workout.")}`
        : `${exercise.name}${t(" lades till i passet.", " added to the workout.")}`;
    }
    session.exerciseIds = ids;
    session.completedExerciseIds = (session.completedExerciseIds || [])
      .filter((id) => ids.includes(id));

    if (!await saveData({ sync: false,expectedDraftRaw:expected.raw })) {
      data = snapshot;
      render();
      refreshTemplateSessionEditor();
      return;
    }
    if(replacedId)retireQuickDraftExercise(session,replacedId);
    render();
    closeTemplateSessionEditor();
    showToast(message, {
      label: t("Ångra", "Undo"),
      onClick: async () => {
        if (data.activeTemplateSession?.startedAt !== session.startedAt) return;
        const current = data.activeTemplateSession;
        data.activeTemplateSession = snapshot.activeTemplateSession;
        if(replacedId)advanceQuickDraftBasis(data.activeTemplateSession,replacedId);
        if (!await saveData({ sync: false })) data.activeTemplateSession = current;
        render(); showToast(t("Ändringen ångrades.", "Change undone."));
      },
    });
    document.querySelector(`[data-template-log-id="${CSS.escape(exercise.id)}"]`)
      ?.focus({ preventScroll: true });
  }

  function setTemplateEditorControls() {
    const inline = !$('templateDraftExercisePanel').hidden;
    // Keep the entire editor inert while its snapshot is being persisted.
    // In particular, late taps on a picker/stepper cannot change the draft
    // after Save has captured it.
    els.templateEditorForm.inert = templateEditorSaving;
    for (const id of ['templateEditorSave', 'templateEditorCancel', 'templateEditorDelete', 'templateDuplicateBtn'])
      $(id).disabled = templateEditorSaving || inline;
    $('templateNewExerciseBtn').disabled = templateEditorSaving;
    $('templateNewExerciseBtn').hidden = inline;
    $('templateNewExerciseBtn').setAttribute('aria-expanded', String(inline));
  }

  function closeTemplateDraftExercise() {
    $('templateDraftExercisePanel').hidden = true;
    setTemplateEditorControls();
  }

  function resetTemplateAuthoring() {
    templateDraftExercises = [];
    templateEditorDirty = false;
    $('templateCopyHint').hidden = true;
    closeTemplateDraftExercise();
  }

  function openTemplateDraftExercise() {
    if (templateEditorSaving) return;
    const name = $('templateDraftExerciseName'), muscle = $('templateDraftExerciseMuscle');
    name.value = ''; name.removeAttribute('aria-invalid');
    muscle.replaceChildren(new Option(t('Välj muskelgrupp', 'Choose muscle group'), ''),
      ...MUSCLE_GROUPS.map(group => new Option(uiMuscle(group), group)));
    muscle.removeAttribute('aria-invalid');
    $('templateDraftExerciseLoad').value = 'unknown';
    $('templateDraftExerciseWeightStep').value = '';
    $('templateDraftExerciseWeightStep').removeAttribute('aria-invalid');
    refreshMuscleRegionSelect($('templateDraftExerciseRegion'), muscle, name, '');
    refreshSecondaryMuscles('templateDraftExerciseSecondary', muscle, name, [], true);
    $('templateDraftExerciseOptions').open = false;
    $('templateDraftExercisePanel').hidden = false;
    setTemplateEditorControls();
    $('templateDraftExerciseTitle').focus({preventScroll:true});
  }

  function stageTemplateExercise() {
    if (templateEditorSaving || $('templateDraftExercisePanel').hidden) return;
    const nameInput = $('templateDraftExerciseName'), muscleInput = $('templateDraftExerciseMuscle');
    const name = nameInput.value.trim();
    if (name.length > 200) { markInvalid(nameInput, t('Använd högst 200 tecken.', 'Use no more than 200 characters.')); return; }
    if (!name) { markInvalid(nameInput, t('Skriv ett namn på övningen.', 'Enter an exercise name.')); return; }
    if ([...data.exercises, ...templateDraftExercises].some(exercise => exercise.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'))) {
      markInvalid(nameInput, t('Övningen finns redan. Välj den under Välj övningar eller använd ett annat namn.', 'This exercise already exists. Select it under Choose exercises or use a different name.')); return;
    }
    const muscle = muscleInput.value;
    if (!MUSCLE_GROUPS.includes(muscle)) { markInvalid(muscleInput, t('Välj muskelgrupp.', 'Choose a muscle group.')); return; }
    const weightInput = $('templateDraftExerciseWeightStep');
    if (weightInput.value.trim()) $('templateDraftExerciseOptions').open = true;
    const weightStep = readWeightStep(weightInput);
    if (!weightStep.ok) return;
    const muscleRegion = normalizeMuscleRegion($('templateDraftExerciseRegion').value, muscle);
    const loadType = normalizeLoadType($('templateDraftExerciseLoad').value);
    const exercise = { id: uid(), name, muscle, ...(muscleRegion ? {muscleRegion} : {}),
      ...(loadType ? {loadType} : {}), ...(weightStep.value !== null ? {weightStepKg:weightStep.value} : {}),
      secondaryMuscles: normalizeSecondaryMuscles(readSecondaryMuscles('templateDraftExerciseSecondary'), muscle),
      favorite:false, createdAt:new Date().toISOString() };
    templateDraftExercises.push(exercise);
    templateDraftExerciseIds.push(exercise.id);
    templateEditorDirty = true;
    closeTemplateDraftExercise();
    renderTemplatePicker();
    $('templateNewExerciseBtn').focus({preventScroll:true});
  }

  function duplicateSavedTemplate() {
    const original = editingTemplateId && templateById(editingTemplateId);
    if (!original || templateEditorSaving || !$('templateDraftExercisePanel').hidden) return;
    if (templateEditorDirty && !window.confirm(t('Duplicera den sparade mallen? Osparade ändringar följer inte med. Ursprungliga mallen ändras inte.', 'Duplicate the saved template? Unsaved edits are discarded. The original template is unchanged.'))) return;
    const suffix = t(' (kopia)', ' (copy)');
    let index = 1, name;
    do {
      const ending = suffix + (index > 1 ? ' ' + index : '');
      name = original.name.slice(0, 80 - ending.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + ending;
      index++;
    } while (data.templates.some(item => item.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE')));
    const ids = [...original.exerciseIds];
    const counts = templateSetCounts(original.setCounts, ids);
    openTemplateEditor(null, templateEditorReturnFocus, name);
    templateDraftExerciseIds = ids;
    templateDraftSetCounts = Object.assign(Object.create(null), counts);
    $('templateEditorTitle').textContent = t('Duplicera mall', 'Duplicate template');
    $('templateCopyHint').hidden = false;
    renderTemplatePicker();
  }

  function openTemplateEditor(templateId = null, trigger = null, presetName = '') {
    templateEditorEpoch++;
    invalidateSetUndo(els.templateSelectedList);
    const template = templateId ? templateById(templateId) : null;
    resetTemplateAuthoring();
    $('templateDuplicateBtn').hidden = !template;
    editingTemplateId = template?.id || null;
    $('templateEditorDelete').hidden = !template;
    const days = trainingDays(template?.id);
    $('templateDays').innerHTML = weekdays.map((name, i) =>
      `<button type="button" aria-label="${escapeHtml(uiWeekday(name))}" aria-pressed="${days.includes(i)}" data-day="${i}">${escapeHtml(uiWeekday(name).slice(0, 3))}</button>`).join('');
    templateDraftExerciseIds = template ? [...template.exerciseIds] : [];
    templateDraftSetCounts = Object.assign(Object.create(null), templateSetCounts(template?.setCounts, templateDraftExerciseIds));
    window.GymloggTemplateCardio?.begin(template?.id || null, data.cardioPlans, {t,uid});
    templateEditorReturnFocus = trigger;
    const title = els.templateEditorTitle || $('templateEditorTitle');
    if (title) title.textContent = template ? t("Redigera mall", "Edit template") : t("Ny mall", "New template");
    const nameInput = els.templateName || $('templateName');
    if (nameInput) { nameInput.value = template?.name || presetName; nameInput.removeAttribute('aria-invalid'); }
    renderTemplatePicker();
    openModal(els.templateEditorBackdrop || $('templateEditorBackdrop'),
      els.templateEditorDialog || $('templateEditorDialog'));
    // Focus the dialog heading for every entry point, not the name input.
    window.requestAnimationFrame(() => title?.focus({ preventScroll: true }));
  }

  function closeTemplateEditor() {
    if (templateEditorSaving) return;
    resetTemplateAuthoring();
    templateEditorEpoch++;
    invalidateSetUndo(els.templateSelectedList);
    const trigger = templateEditorReturnFocus;
    editingTemplateId = null;
    templateDraftExerciseIds = [];
    templateDraftSetCounts = Object.create(null);
    templateEditorReturnFocus = null;
    window.GymloggTemplateCardio?.clear();
    closeModal(els.templateEditorBackdrop || $('templateEditorBackdrop'),
      els.templateEditorDialog || $('templateEditorDialog'));
    const resume = weekTemplateEditorResume;
    weekTemplateEditorResume = null;
    if (resume && currentView==='week' && !document.body.classList.contains('account-required')) {
      if (!openWeekTemplatePreview(resume)) {
        if (resume.logDate) openTrainingDetail(resume.logDate,weekPreviewTrigger(resume));
        else weekPreviewTrigger(resume)?.focus({preventScroll:true});
      }
      return;
    }
    focusReturn(trigger, '#newTemplateBtn');
  }

  let templateSessionSaving = false;
  async function startTemplate(templateId) {
    const template = templateById(templateId);
    if (!template || templateSessionSaving) return;
    const replacing=Boolean(data.activeTemplateSession&&data.activeTemplateSession.templateId!==template.id);
    const expected=replacing?expectedQuickDraftRaw():{ok:true,raw:undefined};
    if(!expected.ok)return;
    if (replacing
        && !window.confirm(t("Ett annat pass pågår. Vill du kasta det osparade utkastet och starta det här passet? Tidigare sparad historik påverkas inte.", "Another workout is in progress. Discard its unsaved draft and start this workout? Previously saved history is unaffected."))) return;
    if (data.activeTemplateSession?.templateId !== template.id) {
      const previousSession = data.activeTemplateSession;
      data.activeTemplateSession = newTemplateSession(template);
      templateSessionSaving=true;
      try {
        if (!await saveData({ sync: false, expectedDraftRaw:expected.raw })) { data.activeTemplateSession = previousSession; return; }
        retireQuickDraftSession(previousSession);
        resetRestCountdown();
      } finally {templateSessionSaving=false;}
    }
    homeTemplateId = template.id;
    templatesScrollY = window.scrollY;
    const target = `#/templates/${encodeURIComponent(template.id)}/run`;
    if (window.location.hash === target) handleRoute();
    else window.location.hash = target;
  }

  async function endTemplateSession({ commit = false, expectedDraft = null } = {}) {
    const session = data.activeTemplateSession;
    if (!session || templateSessionSaving || quickLogSaving) return;
    const expected=expectedDraft||expectedQuickDraftRaw();if(!expected.ok)return;
    if(commit){
      const pending=pendingQuickDrafts(session);
      if(pending.length){
        const id=pending[0].exerciseId;
        document.querySelector(`[data-template-log-id="${CSS.escape(id)}"]`)?.click();
        showToast(t('Spara eller avbryt osparade övningsändringar först.','Save or discard unsaved exercise edits first.'));
        return;
      }
    }
    const drafts = session.draftWorkouts || [];
    if (commit && !drafts.length && !window.confirm(t("Inga nya set är loggade. Avsluta passet utan att spara något?", "No new sets have been logged. Finish the workout without saving anything?"))) return;
    const overlaps = commit && drafts.filter(item => workoutForDate(item.exerciseId, session.date));
    if (commit && overlaps.length && !window.confirm(`${t("Det finns redan ", "There are already ")}${overlaps.length}${t(" övningsloggar detta datum. Spara de nya värdena i stället? Övriga övningar påverkas inte.", " exercise logs on this date. Save the new values instead? Other exercises are unaffected.")}`)) return;
    templateSessionSaving = true;
    if (els.templateFinishBtn) els.templateFinishBtn.disabled = true;
    if (els.templateCancelBtn) els.templateCancelBtn.disabled = true;
    const snapshot = snapshotData();
    try {
      if (commit) {
        // Nya övningar får inte hamna i biblioteket förrän passet sparas.
        for (const exercise of session.draftExercises || []) {
          if (drafts.some(item => item.exerciseId === exercise.id)
              && !data.exercises.some(item => item.id === exercise.id)) {
            data.exercises.push({ ...exercise, order: nextExerciseOrder(exercise.muscle) });
          }
        }
        for (const draft of drafts) {
          const exercise = data.exercises.find(item => item.id === draft.exerciseId);
          if (!exercise) continue;
          let workout = workoutForDate(exercise.id, session.date);
          if (!workout) {
            workout = { id: uid(), exerciseId: exercise.id, date: session.date, ...workoutMuscleContext(draft) };
            data.workouts.push(workout);
          }
          workout.sets = draft.sets.map(set => ({...set}));
          if (typeof draft.increaseWeightNext === 'boolean') workout.increaseWeightNext = draft.increaseWeightNext;
          workout.templateId = session.templateId;
          const templateName = session.templateName || templateById(session.templateId)?.name;
          if (templateName) workout.templateName = templateName; else delete workout.templateName;
          const exerciseIndex = normalizeExerciseIndex(draft.exerciseIndex)
            ?? normalizeExerciseIndex(sessionExerciseIds(session).indexOf(exercise.id));
          if (exerciseIndex !== null) workout.exerciseIndex = exerciseIndex; else delete workout.exerciseIndex;
          const loadType = normalizeLoadType(draft.loadType);
          if (loadType) workout.loadType = loadType; else delete workout.loadType;
          if (draft.note) workout.note = draft.note; else delete workout.note;
          if (draft.rir !== null) workout.rir = draft.rir; else delete workout.rir;
          if (draft.exerciseNote) exercise.note = draft.exerciseNote; else delete exercise.note;
        }
      }
      data.activeTemplateSession = null;
      if (!await saveData({ sync: commit && drafts.length > 0, expectedDraftRaw:expected.raw })) { data = snapshot; render(); return; }
      retireQuickDraftSession(session);
      resetRestCountdown();
      render(); prefillSetsForSelected();
      if (window.location.hash === '#/templates') handleRoute();
      else window.location.hash = '#/templates';
      if (commit && drafts.length) feedbackHaptic();
      showToast(commit && drafts.length ? `${t("Passet sparades · ", "Workout saved · ")}${drafts.length}${t(" övningar.", drafts.length===1?" exercise.":" exercises.")}` : commit ? t("Passet avslutades utan nya loggar.", "Workout finished without new logs.") : t("Passet avbröts. Utkastet togs bort.", "Workout cancelled. Draft discarded."));
    } finally {
      templateSessionSaving = false;
      if (els.templateFinishBtn) els.templateFinishBtn.disabled = false;
      if (els.templateCancelBtn) els.templateCancelBtn.disabled = false;
    }
  }

  els.newTemplateBtn?.addEventListener('click', () => openTemplateEditor(null, els.newTemplateBtn));
  (els.templatesView || $('templatesView'))?.addEventListener('click', async (event) => {
    const preset = event.target.closest('[data-template-preset]');
    if (preset) { openTemplateEditor(null, preset, preset.dataset.templatePreset); return; }
    const start = event.target.closest('[data-start-template-id]');
    if (start) { await startTemplate(start.dataset.startTemplateId); return; }
    const edit = event.target.closest('[data-edit-template-id]');
    if (edit) { openTemplateEditor(edit.dataset.editTemplateId, edit); return; }
  });

  $('templateEditorDelete').addEventListener('click', async () => {
    const template = editingTemplateId && templateById(editingTemplateId);
    if (!template) return;
    const active = data.activeTemplateSession?.templateId === template.id;
    const expected=active?expectedQuickDraftRaw():{ok:true,raw:undefined};if(!expected.ok)return;
    const warning = active ? t(" Det pågående passet avslutas också.", " The workout in progress will also end.") : '';
    if (!window.confirm(`${t("Ta bort passmallen ”", "Delete workout template “")}${template.name}”?${warning}${t(" Sparad träningshistorik finns kvar.", " Saved workout history will be retained.")}`)) return;
    const snapshot = snapshotData();
    data.templates = data.templates.filter(item => item.id !== template.id);
    if (active) data.activeTemplateSession = null;
    const undo = deletionUndo(snapshot, `${template.name}${t(" återställdes.", " restored.")}`);
    if (!await saveData({expectedDraftRaw:expected.raw})) { data = snapshot; render(); return; }
    if (active) { retireQuickDraftSession(snapshot.activeTemplateSession); resetRestCountdown(); }
    render();
    closeTemplateEditor();
    showToast(`${template.name}${t(" togs bort.", " deleted.")}`, {
      label: t("Ångra", "Undo"), onClick: undo,
    });
  });

  (els.templateRunView || $('templateRunView'))?.addEventListener('click', async (event) => {
    const log = event.target.closest('[data-template-log-id]');
    if (log && !templateSessionSaving) {
      openQuickLog(log.dataset.templateLogId, log, {
        date: data.activeTemplateSession?.date || null,
        onSaved: async (exerciseId) => {
          render();
          const next = document.querySelector('.template-run-item.next [data-template-log-id]');
          if (currentView === 'templateRun') next?.click();
        },
      });
    }
  });
  (els.templateRunView || $('templateRunView'))?.addEventListener('change', async (event) => {
    const checkbox = event.target.closest('[data-template-done-id]');
    if (!checkbox || !data.activeTemplateSession || templateSessionSaving || quickLogSaving) return;
    const id = checkbox.dataset.templateDoneId;
    const completed = new Set(data.activeTemplateSession.completedExerciseIds || []);
    if (checkbox.checked) completed.add(id); else completed.delete(id);
    const previous = data.activeTemplateSession.completedExerciseIds;
    data.activeTemplateSession.completedExerciseIds = [...completed];
    if (!await saveData({ sync: false })) { data.activeTemplateSession.completedExerciseIds = previous; renderTemplateRun(); return; }
    renderTemplateRun();
    document.querySelector(`[data-template-done-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  });
  els.templateFinishBtn?.addEventListener('click', () => endTemplateSession({ commit: true }));
  els.templateCancelBtn?.addEventListener('click', () => {
    if(templateSessionSaving||quickLogSaving)return;
    const expected=expectedQuickDraftRaw();if(!expected.ok)return;
    if (window.confirm(t("Avbryta passet? Alla osparade set i utkastet tas bort. Tidigare sparad historik påverkas inte.", "Cancel workout? All unsaved sets in the draft will be removed. Previously saved history is unaffected."))) {
      endTemplateSession({expectedDraft:expected});
    }
  });

  function removeTemplateDraftExercise(id) {
    const index = templateDraftExerciseIds.indexOf(id);
    if (index < 0) return;
    const scope = templateEditorEpoch;
    const count = templateDraftSetCounts[id];
    const next = templateDraftExerciseIds[index+1];
    const container = els.templateSelectedList || $('templateSelectedList');
    const setPicked = checked => {
      const checkbox = document.querySelector(`[data-template-pick-id="${CSS.escape(id)}"]`);
      if (checkbox) checkbox.checked = checked;
    };
    templateEditorDirty = true;
    templateDraftExerciseIds = templateDraftExerciseIds.filter(item => item !== id);
    delete templateDraftSetCounts[id];
    setPicked(false); renderTemplateSelected();
    showSetFormToast(container, t('Övningen togs bort från mallen.', 'Exercise removed from template.'), {
      label: t('Ångra','Undo'), onClick: () => {
        if (scope !== templateEditorEpoch || els.templateEditorBackdrop.hidden ||
            document.body.classList.contains('account-required') ||
            templateDraftExerciseIds.includes(id) || ![...data.exercises, ...templateDraftExercises].some(item => item.id === id)) return;
        const nextIndex = templateDraftExerciseIds.indexOf(next);
        templateDraftExerciseIds.splice(nextIndex >= 0 ? nextIndex : Math.min(index,templateDraftExerciseIds.length),0,id);
        if (count) templateDraftSetCounts[id] = count;
        setPicked(true); renderTemplateSelected();
        showSetFormToast(container, t('Övningen återställdes.', 'Exercise restored.'));
      },
    });
  }

  bindMuscleRegionSelect($('templateDraftExerciseRegion'), $('templateDraftExerciseMuscle'), $('templateDraftExerciseName'));
  bindSecondaryMuscles('templateDraftExerciseSecondary', $('templateDraftExerciseLoad'), $('templateDraftExerciseMuscle'), $('templateDraftExerciseName'));
  $('templateNewExerciseBtn').addEventListener('click', openTemplateDraftExercise);
  $('templateDraftExerciseCancel').addEventListener('click', () => {
    closeTemplateDraftExercise(); $('templateNewExerciseBtn').focus({preventScroll:true});
  });
  $('templateDraftExerciseAdd').addEventListener('click', stageTemplateExercise);
  $('templateDraftExercisePanel').addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('input[type="text"]')) {
      event.preventDefault(); stageTemplateExercise();
    }
  });
  $('templateDuplicateBtn').addEventListener('click', duplicateSavedTemplate);
  for (const type of ['input', 'change']) els.templateEditorForm.addEventListener(type, event => {
    if (!event.target.closest('#templateDraftExercisePanel')) templateEditorDirty = true;
  });
  els.templateEditorForm.addEventListener('click', event => {
    if (event.target.closest('[data-day],[data-template-move-id],[data-template-remove-id],[data-template-set-id],[data-tc-day-mode],[data-tc-weekday],[data-template-cardio-action="stage"]')) templateEditorDirty = true;
  });

  (els.templateExercisePicker || $('templateExercisePicker'))?.addEventListener('change', (event) => {
    const checkbox = event.target.closest('[data-template-pick-id]');
    if (!checkbox) return;
    const id = checkbox.dataset.templatePickId;
    if (!checkbox.checked) { removeTemplateDraftExercise(id); return; }
    if (!templateDraftExerciseIds.includes(id)) templateDraftExerciseIds.push(id);
    renderTemplateSelected();
  });
  (els.templateSelectedList || $('templateSelectedList'))?.addEventListener('click', (event) => {
    const step = event.target.closest('[data-template-set-id]');
    if (step) {
      const id = step.dataset.templateSetId;
      if (!templateDraftExerciseIds.includes(id)) return;
      const direction = Number(step.dataset.setStep);
      const next = Math.max(0, Math.min(MAX_TEMPLATE_SETS, (templateDraftSetCounts[id] || 0) + direction));
      if (next) templateDraftSetCounts[id] = next;
      else delete templateDraftSetCounts[id];
      // Update just this control so repeated taps and keyboard focus are uninterrupted.
      const stepper = step.closest('.template-set-stepper');
      stepper.querySelector('output').textContent = next || 'Auto';
      stepper.querySelector('[data-set-step="-1"]').disabled = !next;
      stepper.querySelector('[data-set-step="1"]').disabled = next === MAX_TEMPLATE_SETS;
      if (step.disabled) stepper.querySelector('button:not(:disabled)')?.focus({preventScroll: true});
      return;
    }
    const move = event.target.closest('[data-template-move-id]');
    if (move) {
      const index = templateDraftExerciseIds.indexOf(move.dataset.templateMoveId);
      const next = index + Number(move.dataset.direction);
      if (index < 0 || next < 0 || next >= templateDraftExerciseIds.length) return;
      [templateDraftExerciseIds[index], templateDraftExerciseIds[next]] =
        [templateDraftExerciseIds[next], templateDraftExerciseIds[index]];
      renderTemplateSelected();
      return;
    }
    const remove = event.target.closest('[data-template-remove-id]');
    if (remove) {
      removeTemplateDraftExercise(remove.dataset.templateRemoveId);
    }
  });
  $('templateDays').addEventListener('click', event => {
    const button = event.target.closest('[data-day]');
    if (button) button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  });
  els.templateEditorCancel?.addEventListener('click', (event) => {
    event.preventDefault(); closeTemplateEditor();
  });
  els.templateEditorSave?.addEventListener('click', () => {
    if (els.templateEditorSave.type !== 'submit') els.templateEditorForm?.requestSubmit();
  });
  (els.templateEditorBackdrop || $('templateEditorBackdrop'))?.addEventListener('click', (event) => {
    if (event.target === (els.templateEditorBackdrop || $('templateEditorBackdrop'))) closeTemplateEditor();
  });
  els.templateEditorForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (templateEditorSaving || !$('templateDraftExercisePanel').hidden || document.body.classList.contains('account-required')) return;
    const nameInput = els.templateName || $('templateName');
    const name = nameInput?.value.trim().slice(0, 80) || '';
    if (!name) { if (nameInput) markInvalid(nameInput, t("Skriv ett namn på mallen.", "Enter a name for the template.")); return; }
    if (!templateDraftExerciseIds.length) { showToast(t("Välj minst en övning till mallen.", "Select at least one exercise for the template.")); return; }
    const duplicate = (data.templates || []).some((item) => item.id !== editingTemplateId
      && item.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'));
    if (duplicate) { if (nameInput) markInvalid(nameInput, t("En annan mall har redan det namnet.", "Another template already has that name.")); return; }
    const staged = templateDraftExercises.filter(exercise => templateDraftExerciseIds.includes(exercise.id));
    if (templateDraftExerciseIds.some(id => !data.exercises.some(exercise => exercise.id === id) && !staged.some(exercise => exercise.id === id))) {
      showToast(t('En vald övning är inte längre tillgänglig. Öppna mallen igen.', 'A selected exercise is no longer available. Reopen the template.')); return;
    }
    if (staged.some(exercise => data.exercises.some(existing => existing.id === exercise.id || existing.name.toLocaleLowerCase('sv-SE') === exercise.name.toLocaleLowerCase('sv-SE')))) {
      showToast(t('En ny övning finns redan i biblioteket. Ta bort den från utkastet och välj den befintliga.', 'A new exercise already exists in your library. Remove it from the draft and select the existing exercise.')); renderTemplatePicker(); return;
    }
    if (editingTemplateId && !templateById(editingTemplateId)) { closeTemplateEditor(); return; }
    const templateId = editingTemplateId || uid();
    const preparedCardioPlans = window.GymloggTemplateCardio?.prepare(templateId, data.cardioPlans);
    if (preparedCardioPlans === null) return;
    const days = Array.from($('templateDays').querySelectorAll('[aria-pressed="true"]'), el => Number(el.dataset.day));
    templateEditorEpoch++;
    invalidateSetUndo(els.templateSelectedList);
    const model = data;
    const snapshot = snapshotData();
    templateEditorSaving = true;
    setTemplateEditorControls();
    for (const exercise of staged) data.exercises.push({...exercise, order: nextExerciseOrder(exercise.muscle)});
    const now = new Date().toISOString();
    if (editingTemplateId) {
      const template = templateById(editingTemplateId);
      if (!template) { closeTemplateEditor(); return; }
      template.name = name;
      template.exerciseIds = [...templateDraftExerciseIds];
      template.setCounts = templateSetCounts(templateDraftSetCounts, templateDraftExerciseIds);
      template.updatedAt = now;
      // Pågående pass har en egen övningslista och påverkas inte av mallredigering.
    } else {
      data.templates = data.templates || [];
      data.templates.push({
        id: templateId, name, exerciseIds: [...templateDraftExerciseIds],
        setCounts: templateSetCounts(templateDraftSetCounts, templateDraftExerciseIds), createdAt: now, updatedAt: now,
      });
    }
    if (preparedCardioPlans !== undefined) data.cardioPlans = preparedCardioPlans;
    const saved = await saveData();
    templateEditorSaving = false;
    setTemplateEditorControls();
    if (!saved) { if (data === model) data = snapshot; render(); renderTemplatePicker(); return; }
    if (data !== model) {
      closeTemplateEditor();
      showToast(t('Lokal data ändrades under sparningen. Kontrollera mallen igen.', 'Local data changed during save. Check the template again.'));
      return;
    }
    let savedDays = true;
    try {
      if (days.length) localStorage.setItem(profileKey('gymlogg-days-' + templateId), JSON.stringify(days));
      else localStorage.removeItem(profileKey('gymlogg-days-' + templateId));
    } catch { savedDays = false; }
    homeTemplateId = null;
    render();
    closeTemplateEditor();
    if (!savedDays) { showToast(t("Mallen sparades men schemat kunde inte sparas på enheten.", "Template saved, but its schedule could not be saved on this device.")); return; }
    showToast(`${name}${t(" sparades.", " saved.")}`);
  });


  function setExerciseCopyMode(copySource = null) {
    editExerciseCopySource = copySource;
    const isCopy = !!copySource;
    $('editExerciseHeading').textContent = isCopy ? t('Duplicera övning', 'Duplicate exercise') : t('Redigera övning', 'Edit exercise');
    $('editExerciseDuplicate').hidden = isCopy;
    $('editExerciseCopyHint').hidden = !isCopy;
    $('editExerciseCopyHint').textContent = t(
      'Inställningarna i formuläret och övningsanteckningen kopieras. Originalet ändras inte. Ingen träningshistorik kopieras.',
      'Form settings and the exercise note are copied. The original is unchanged. No workout history is copied.');
    els.editExerciseSave.textContent = isCopy ? t('Spara kopia', 'Save copy') : t('Spara', 'Save');
    $('editExerciseLoadTypeHelp').textContent = isCopy
      ? t('Vid kroppsvikt är loggad vikt extra belastning; vid assistans är det hjälpvikt.', 'For bodyweight exercises, logged weight is extra load; for assisted exercises, it is assistance weight.')
      : t('Vid kroppsvikt är loggad vikt extra belastning; vid assistans är det hjälpvikt. Vald typ gäller nya loggningar. Tidigare loggar ändras inte.', 'For bodyweight exercises, logged weight is extra load; for assisted exercises, it is assistance weight. The selected type applies to new logs. Earlier logs are unchanged.');
    if (isCopy) els.editExerciseName.maxLength = 200;
    else els.editExerciseName.removeAttribute('maxlength');
  }

  function uniqueExerciseCopyName(base) {
    for (let number = 1; ; number++) {
      const suffix = ' (' + t('kopia', 'copy') + (number > 1 ? ' ' + number : '') + ')';
      let prefix = base.slice(0, 200 - suffix.length).trimEnd();
      if (/[\uD800-\uDBFF]$/.test(prefix)) prefix = prefix.slice(0, -1);
      const candidate = prefix + suffix;
      if (!findExerciseByName(candidate)) return candidate;
    }
  }

  function openEditExercise(trigger = null) {
    const exercise = selectedExercise();
    if (!exercise || !els.editExerciseBackdrop) return;
    editExerciseReturnFocus = trigger;
    setExerciseCopyMode();
    if (els.editExerciseName) {
      els.editExerciseName.value = exercise.name;
      els.editExerciseName.removeAttribute('aria-invalid');
    }
    if (els.editExerciseMuscle) {
      els.editExerciseMuscle.value = normalizeMuscle(exercise.muscle, exercise.name);
    }
    refreshMuscleRegionSelect($('editExerciseMuscleRegion'), els.editExerciseMuscle, els.editExerciseName, exercise.muscleRegion || '');
    if ($('editExerciseLoadType')) $('editExerciseLoadType').value = normalizeLoadType(exercise.loadType) || 'unknown';
    const weightStepInput = $('editExerciseWeightStep');
    if (weightStepInput) {
      weightStepInput.value = formatWeightInput(normalizeWeightStep(exercise.weightStepKg) ?? '');
      weightStepInput.removeAttribute('aria-invalid');
    }
    refreshSecondaryMuscles('editExerciseSecondaryMuscles', els.editExerciseMuscle, els.editExerciseName, exercise.secondaryMuscles || [], true);
    openModal(els.editExerciseBackdrop, els.editExerciseDialog);
    window.requestAnimationFrame(() => {
      $('editExerciseHeading')?.focus({ preventScroll: true });
    });
  }

  function closeEditExercise() {
    if (editExerciseCopySaving) return;
    setExerciseCopyMode();
    const trigger = editExerciseReturnFocus;
    editExerciseReturnFocus = null;
    closeModal(els.editExerciseBackdrop, els.editExerciseDialog);
    focusReturn(trigger, '#editExerciseBtn');
  }

  bindMuscleRegionSelect($('editExerciseMuscleRegion'), els.editExerciseMuscle, els.editExerciseName);
  bindSecondaryMuscles('editExerciseSecondaryMuscles', $('editExerciseLoadType'), els.editExerciseMuscle, els.editExerciseName);
  els.editExerciseBtn?.addEventListener('click', () => openEditExercise(els.editExerciseBtn));
  $('editExerciseDuplicate')?.addEventListener('click', () => {
    const source = selectedExercise();
    if (!source || editExerciseCopySource || editExerciseCopySaving) return;
    // Keep the visible draft fields intact; nothing is written to the original.
    setExerciseCopyMode({ id: source.id, note: normalizeNote(source.note), weightStepKg: source.weightStepKg });
    els.editExerciseName.value = uniqueExerciseCopyName(els.editExerciseName.value.trim() || source.name);
    els.editExerciseName.removeAttribute('aria-invalid');
    $('editExerciseHeading')?.focus({ preventScroll: true });
    els.editExerciseDialog.scrollTop = 0;
  });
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
    if (editExerciseCopySaving) return;
    const exercise = selectedExercise();
    if (!exercise || (editExerciseCopySource && editExerciseCopySource.id !== exercise.id)) { closeEditExercise(); return; }
    const name = els.editExerciseName?.value.trim() || '';
    if (!name) {
      if (els.editExerciseName) markInvalid(els.editExerciseName, t("Skriv ett namn på övningen.", "Enter a name for the exercise."));
      return;
    }
    const duplicate = data.exercises.some((item) => (editExerciseCopySource || item.id !== exercise.id)
      && item.name.toLocaleLowerCase('sv-SE') === name.toLocaleLowerCase('sv-SE'));
    if (duplicate) {
      if (els.editExerciseName) markInvalid(els.editExerciseName, t("En annan övning har redan det namnet.", "Another exercise already has that name."));
      return;
    }
    const step = readWeightStep($('editExerciseWeightStep'));
    if (!step.ok) return;
    if (editExerciseCopySource) {
      if (name.length > 200) {
        markInvalid(els.editExerciseName, t('Namnet får vara högst 200 tecken.', 'The name can be at most 200 characters.'));
        return;
      }
      const muscle = normalizeMuscle(els.editExerciseMuscle?.value || exercise.muscle, name);
      const region = normalizeMuscleRegion($('editExerciseMuscleRegion')?.value, muscle);
      const loadType = normalizeLoadType($('editExerciseLoadType')?.value);
      const copied = { id: uid(), name, muscle, ...(region ? { muscleRegion: region } : {}),
        ...(loadType ? { loadType } : {}),
        ...(step.value !== null || editExerciseCopySource.weightStepKg !== undefined ? { weightStepKg: step.value } : {}),
        ...(editExerciseCopySource.note ? { note: editExerciseCopySource.note } : {}),
        secondaryMuscles: normalizeSecondaryMuscles(readSecondaryMuscles('editExerciseSecondaryMuscles'), muscle),
        favorite: false, order: nextExerciseOrder(muscle), createdAt: new Date().toISOString() };
      const model = data;
      const previousSelected = data.selectedExerciseId;
      data.exercises.push(copied);
      data.selectedExerciseId = copied.id;
      editExerciseCopySaving = true;
      els.editExerciseForm.inert = true;
      els.editExerciseSave.disabled = els.editExerciseCancel.disabled = true;
      const saved = await saveData();
      editExerciseCopySaving = false;
      els.editExerciseForm.inert = false;
      els.editExerciseSave.disabled = els.editExerciseCancel.disabled = false;
      if (!saved) {
        if (data === model) {
          data.exercises = data.exercises.filter((item) => item.id !== copied.id);
          if (data.selectedExerciseId === copied.id) data.selectedExerciseId = previousSelected;
        }
        render();
        return;
      }
      if (data !== model) {
        closeEditExercise();
        showToast(t('Lokal data ändrades under sparningen. Kontrollera övningen igen.', 'Local data changed during save. Check the exercise again.'));
        return;
      }
      openCategoryGroup = muscle;
      historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
      pendingDetailFocus = 'heading';
      closeEditExercise();
      window.location.hash = '#/exercise/' + encodeURIComponent(copied.id);
      showToast(t('Övningen duplicerades.', 'Exercise duplicated.'));
      return;
    }
    const previous = { name: exercise.name, muscle: exercise.muscle, muscleRegion: exercise.muscleRegion, loadType: exercise.loadType, secondaryMuscles: exercise.secondaryMuscles, order: exercise.order, weightStepKg: exercise.weightStepKg };
    const previousGroup = normalizeMuscle(previous.muscle, previous.name);
    exercise.name = name;
    exercise.muscle = normalizeMuscle(els.editExerciseMuscle?.value || exercise.muscle, name);
    const region = normalizeMuscleRegion($('editExerciseMuscleRegion')?.value, exercise.muscle);
    if (region) exercise.muscleRegion = region; else delete exercise.muscleRegion;
    const loadType = normalizeLoadType($('editExerciseLoadType')?.value);
    if (loadType) exercise.loadType = loadType; else delete exercise.loadType;
    exercise.secondaryMuscles = normalizeSecondaryMuscles(readSecondaryMuscles('editExerciseSecondaryMuscles'), exercise.muscle);
    if (step.value !== null || previous.weightStepKg !== undefined) exercise.weightStepKg = step.value;
    if (exercise.muscle !== previousGroup) exercise.order = nextExerciseOrder(exercise.muscle);
    if (!await saveData()) {
      exercise.name = previous.name;
      exercise.muscle = previous.muscle;
      if (previous.muscleRegion) exercise.muscleRegion = previous.muscleRegion; else delete exercise.muscleRegion;
      if (previous.loadType) exercise.loadType = previous.loadType; else delete exercise.loadType;
      if (previous.secondaryMuscles !== undefined) exercise.secondaryMuscles = previous.secondaryMuscles; else delete exercise.secondaryMuscles;
      if (previous.weightStepKg !== undefined) exercise.weightStepKg = previous.weightStepKg; else delete exercise.weightStepKg;
      exercise.order = previous.order;
      render();
      return;
    }
    render();
    renumberSets(els.setsContainer);
    if (exerciseLogPanel) renumberSets(exerciseLogRefs().sets);
    closeEditExercise();
    showToast(`${name}${t(" uppdaterades.", " updated.")}`);
  });

  function openEditWorkout(workoutId, trigger = null) {
    const workout = data.workouts.find((item) => item.id === workoutId);
    if (!workout || !els.editWorkoutBackdrop) return;
    editWorkoutId = workout.id;
    editWorkoutReturnFocus = trigger;
    const exercise = data.exercises.find((item) => item.id === workout.exerciseId);
    if (els.editWorkoutTitle) {
      els.editWorkoutTitle.textContent = exercise ? `${t("Redigera pass – ", "Edit workout – ")}${exercise.name}` : t("Redigera pass", "Edit workout");
    }
    if (els.editWorkoutDate) {
      els.editWorkoutDate.value = workout.date;
      els.editWorkoutDate.removeAttribute('aria-invalid');
    }
    $('editWorkoutIncreaseWeightNext').checked = workout.increaseWeightNext === true;
    if (els.editWorkoutNote) els.editWorkoutNote.value = workout.note || '';
    if (els.editWorkoutRir) els.editWorkoutRir.value = normalizeRir(workout.rir) === null ? '' : String(normalizeRir(workout.rir));
    resetSets(workout.sets, els.editWorkoutSets, comparableWorkout(workout.exerciseId,workout.date,workout.templateId,analysisLoadType(workout)).workout);
    openModal(els.editWorkoutBackdrop, els.editWorkoutDialog);
    window.requestAnimationFrame(() => {
      $('editWorkoutTitle')?.focus({ preventScroll: true });
    });
  }

  function closeEditWorkout() {
    invalidateSetUndo(els.editWorkoutSets);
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
      if (els.editWorkoutDate) markInvalid(els.editWorkoutDate, t("Välj ett giltigt datum.", "Choose a valid date."));
      return;
    }
    els.editWorkoutDate?.removeAttribute('aria-invalid');
    const sets = parseSets(els.editWorkoutSets);
    if (!sets || setSavingContainers.has(els.editWorkoutSets)) return;
    const checkbox = $('editWorkoutIncreaseWeightNext');
    const increaseWeightNext = checkbox.checked;
    beginSetSave(els.editWorkoutSets);
    checkbox.disabled = true;
    try {
      const previousWorkouts = JSON.parse(JSON.stringify(data.workouts));
      workout.date = date;
      workout.sets = sets;
      // Preserve absent legacy metadata unless the actual user marks it; an
      // existing true can be explicitly cleared, and false remains explicit.
      if (increaseWeightNext || Object.prototype.hasOwnProperty.call(workout,'increaseWeightNext')) {
        workout.increaseWeightNext = increaseWeightNext;
      }
      const note = normalizeNote(els.editWorkoutNote?.value || '');
      if (note) workout.note = note;
      else delete workout.note;
      const rir = normalizeRir(els.editWorkoutRir?.value ?? null);
      if (rir !== null) workout.rir = rir;
      else delete workout.rir;
      data.workouts = mergeDuplicateWorkouts(data.workouts);
      if (!await saveData()) {
        data.workouts = previousWorkouts;
        render();
        return;
      }
      render();
      prefillSetsForSelected();
      closeEditWorkout();
      showToast(t("Passet uppdaterades.", "Workout updated."));
    } finally {
      checkbox.disabled = false;
      endSetSave(els.editWorkoutSets);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || document.body.classList.contains('account-required')) return;
    const sessionBackdrop = $('templateSessionExerciseBackdrop');
    if (sessionBackdrop && !sessionBackdrop.hidden) closeTemplateSessionEditor();
    else if (els.templateEditorBackdrop && !els.templateEditorBackdrop.hidden) { if (weekTemplateEditorResume) event.preventDefault(); closeTemplateEditor(); }
    else if (editWorkoutId) closeEditWorkout();
    else if (editExerciseReturnFocus || (els.editExerciseBackdrop && !els.editExerciseBackdrop.hidden)) closeEditExercise();
    else if (quickLogExerciseId) closeQuickLog();
  });

  (els.logToggle || $('logToggle'))?.addEventListener('click', () => {
    setLogExpanded(!logExpanded);
  });

  els.historyToggle?.addEventListener('click', () => {
    historyExpanded = !historyExpanded;
    if (!historyExpanded) historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    renderHistory();
  });
  (els.historyMoreBtn || $('historyMoreBtn'))?.addEventListener('click', () => changeExerciseHistoryPage(1));
  (els.historyPrevBtn || $('historyPrevBtn'))?.addEventListener('click', () => changeExerciseHistoryPage(-1));
  (els.historyCollapseBtn || $('historyCollapseBtn'))?.addEventListener('click', () => {
    historyExpanded = false;
    historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    renderHistory();
    els.historyToggle?.focus({ preventScroll: true });
  });

  els.historyList?.addEventListener('click', async (event) => {
    const editButton = event.target.closest('[data-edit-workout-id]');
    if (editButton) { openEditWorkout(editButton.dataset.editWorkoutId, editButton); return; }
    const button = event.target.closest('[data-delete-workout-id]');
    if (!button || !window.confirm(t("Ta bort det här passet?", "Delete this workout?"))) return;
    const model = data;
    const removed = data.workouts.find(workout => workout.id === button.dataset.deleteWorkoutId);
    if (!removed) return;
    const previous = data.workouts;
    data.workouts = previous.filter(workout => workout.id !== removed.id);
    if (!await saveData()) { data.workouts = previous; render(); return; }
    render();
    prefillSetsForSelected();
    showToast(t("Passet togs bort.", "Workout deleted."), {
      label: t("Ångra", "Undo"),
      onClick: async () => {
        if (data !== model || pendingLocalWrites || document.body.classList.contains('account-required')
            || !data.exercises.some(item => item.id === removed.exerciseId)
            || data.workouts.some(item => item.id === removed.id)
            || workoutForDate(removed.exerciseId, removed.date)) {
          showToast(t('Kan inte ångra: data har ändrats.', 'Cannot undo: data has changed.')); return;
        }
        const before = data.workouts;
        data.workouts = [...before, removed];
        const restoring = data.workouts;
        if (!await saveData()) {
          if (data === model && model.workouts === restoring) model.workouts = before;
          render(); prefillSetsForSelected(); return;
        }
        render(); prefillSetsForSelected(); showToast(t("Passet återställdes.", "Workout restored."));
      },
    });
  });

  function loadStopwatch() {
    try {
      const raw = JSON.parse(localStorage.getItem(profileKey('gymlogg-stopwatch-v1')) || 'null');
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
    try { localStorage.setItem(profileKey('gymlogg-stopwatch-v1'), JSON.stringify(stopwatch)); } catch { /* best effort */ }
  }

  function stopwatchElapsed() {
    return stopwatch.elapsedBefore
      + (stopwatch.running && stopwatch.startedAt ? Math.max(0, Date.now() - stopwatch.startedAt) : 0);
  }

  // The workout rest countdown is independent of the standalone lap
  // stopwatch. Preferences and timestamps stay on this local profile.
  function loadRestClock() {
    const fallback = {mode:'stopwatch',minutes:2,remainingMs:120000,deadline:null,completed:false};
    try {
      const raw = JSON.parse(localStorage.getItem(REST_CLOCK_KEY) || 'null');
      if (!raw || typeof raw !== 'object') return fallback;
      const minutes = [1,2,3].includes(raw.minutes) ? raw.minutes : 2;
      const max = minutes * 60000;
      let deadline = typeof raw.deadline==='number' && Number.isFinite(raw.deadline) && raw.deadline>0
        ? Math.min(raw.deadline, Date.now()+max) : null;
      let remainingMs = typeof raw.remainingMs==='number' && Number.isFinite(raw.remainingMs)
        ? Math.max(0, Math.min(max, raw.remainingMs)) : max;
      let mode = raw.mode==='timer' ? 'timer' : 'stopwatch';
      if (deadline!==null && (deadline <= Date.now() || mode==='stopwatch')) {
        remainingMs = Math.max(0,deadline-Date.now()); deadline = null;
      }
      return {mode,minutes,remainingMs,deadline,completed:remainingMs===0&&deadline===null};
    } catch { return fallback; }
  }

  function saveRestClock() {
    try { localStorage.setItem(REST_CLOCK_KEY, JSON.stringify(restClock)); } catch { /* local best effort */ }
  }

  function restCountdownRemaining(now = Date.now()) {
    return restClock.deadline===null ? restClock.remainingMs
      : Math.max(0, Math.min(restClock.minutes*60000, restClock.deadline-now));
  }

  function formatRestCountdown(ms) {
    const seconds = Math.max(0,Math.ceil(ms/1000));
    return String(Math.floor(seconds/60)).padStart(2,'0') + ':' + String(seconds%60).padStart(2,'0');
  }

  function refreshRestCountdown(notify = true) {
    if (restClock.deadline !== null && restCountdownRemaining() <= 0) {
      restClock.deadline = null; restClock.remainingMs = 0; restClock.completed = true;
      saveRestClock();
      // A one-off haptic hint where available; no permissions or sound
      // required. A suspended browser cannot guarantee a background alert.
      if (notify && restClock.mode==='timer' && document.visibilityState==='visible'
          && !document.body.classList.contains('account-required')
          && (currentView==='templateRun' || (els.quickLogBackdrop && !els.quickLogBackdrop.hidden))) {
        try { navigator.vibrate?.(180); } catch { /* unavailable */ }
      }
    }
    if (restClock.deadline===null && restCountdownInterval!==null) {
      window.clearInterval(restCountdownInterval); restCountdownInterval=null;
    }
    renderInlineStopwatches();
  }

  function syncRestCountdown() {
    if (restClock.deadline!==null && restCountdownInterval===null) {
      restCountdownInterval=window.setInterval(refreshRestCountdown,100);
    }
    refreshRestCountdown();
  }

  function resetRestCountdown() {
    restClock.deadline=null;restClock.remainingMs=restClock.minutes*60000;restClock.completed=false;
    saveRestClock();syncRestCountdown();
  }

  function toggleRestCountdown() {
    if (restClock.deadline!==null) {
      restClock.remainingMs=restCountdownRemaining();restClock.deadline=null;
      restClock.completed=restClock.remainingMs===0;
    } else {
      if(restClock.remainingMs<=0)restClock.remainingMs=restClock.minutes*60000;
      restClock.completed=false;restClock.deadline=Date.now()+restClock.remainingMs;
    }
    saveRestClock();syncRestCountdown();
  }

  function setRestMode(mode) {
    if (!['stopwatch','timer'].includes(mode) || mode===restClock.mode) return;
    if(restClock.mode==='timer' && restClock.deadline!==null) {
      restClock.remainingMs=restCountdownRemaining();restClock.deadline=null;
      restClock.completed=restClock.remainingMs===0;
    }
    // Preserve a separate lap session. Pause a simple in-workout stopwatch
    // when changing mode so the hidden rest clock doesn't keep counting.
    if(mode==='timer' && stopwatch.running && !stopwatch.laps.length) toggleStopwatch();
    restClock.mode=mode;saveRestClock();syncRestCountdown();
  }

  function setRestMinutes(minutes) {
    if (![1,2,3].includes(minutes) || minutes===restClock.minutes) return;
    restClock.minutes=minutes;resetRestCountdown();
  }

  function formatStopwatch(ms) {
    const tenths = Math.floor(ms / 100);
    const hours = Math.floor(tenths / 36000);
    const minutes = Math.floor((tenths % 36000) / 600);
    const seconds = Math.floor((tenths % 600) / 10);
    const tenth = tenths % 10;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    const decimal = t(',', '.');
    return hours > 0 ? `${hours}:${mm}:${ss}${decimal}${tenth}` : `${mm}:${ss}${decimal}${tenth}`;
  }

  function renderStopwatch() {
    const elapsed = stopwatchElapsed();
    if (els.stopwatchDisplay) els.stopwatchDisplay.textContent = formatStopwatch(elapsed);
    if (els.stopwatchStartBtn) {
      els.stopwatchStartBtn.textContent = stopwatch.running
        ? t('Pausa', 'Pause')
        : (elapsed > 0 ? t('Fortsätt', 'Resume') : t('Starta', 'Start'));
    }
    if (els.stopwatchLapBtn) els.stopwatchLapBtn.disabled = !stopwatch.running || elapsed <= 0;
    if (els.stopwatchResetBtn) {
      els.stopwatchResetBtn.disabled = elapsed <= 0 && !stopwatch.laps.length;
    }
    renderInlineStopwatches(elapsed);
    if (els.stopwatchStatus) {
      els.stopwatchStatus.textContent = stopwatch.running ? t('Stoppuret går', 'Stopwatch running') : (elapsed > 0 ? t('Pausat', 'Paused') : t('Redo', 'Ready'));
    }
    if (els.lapEmpty) els.lapEmpty.hidden = stopwatch.laps.length > 0;
    if (els.lapList) {
      els.lapList.innerHTML = stopwatch.laps.map((total, index) => {
        const split = total - (stopwatch.laps[index - 1] || 0);
        return { total, split, number: index + 1 };
      }).reverse().map((lap) => `
        <li class="lap-item">
          <span>${t(`Varv ${lap.number}`, `Lap ${lap.number}`)}</span>
          <span>${escapeHtml(formatStopwatch(lap.split))}</span>
          <span>${escapeHtml(formatStopwatch(lap.total))}</span>
        </li>`).join('');
    }
  }


  // --- Stoppur i loggningen: exakt en klocka per loggyta (snabblogg,
  // mall), kopplad till samma timer som Stoppur-fliken. Ingen klocka
  // inuti övnings-delsidan (detalj).
  // HTML:ens [data-log-clock] kopplas när den finns; JS injicerar
  // bara en klocka på ytor som saknar en — aldrig en andra.
  function renderInlineStopwatches(elapsed = stopwatchElapsed()) {
    const timer=restClock.mode==='timer',remaining=restCountdownRemaining();
    const running=timer?restClock.deadline!==null&&!restClock.completed:stopwatch.running;
    const resumable=timer?remaining<restClock.minutes*60000&&remaining>0:elapsed>0;
    for (let i = inlineStopwatches.length - 1; i >= 0; i -= 1) {
      const widget = inlineStopwatches[i];
      if (!widget.root.isConnected) { inlineStopwatches.splice(i, 1); continue; }
      const value=timer?formatRestCountdown(remaining):formatStopwatch(elapsed);
      if (widget.display && widget.display.textContent!==value) widget.display.textContent=value;
      if (widget.toggleBtn) {
        const label=running?t('Pausa','Pause'):resumable?t('Fortsätt','Resume'):t('Starta','Start');
        if(widget.toggleBtn.textContent!==label)widget.toggleBtn.textContent=label;
        widget.toggleBtn.setAttribute('aria-pressed',String(running));
      }
      if(widget.resetBtn){
        widget.resetBtn.disabled=timer?(!running && remaining===restClock.minutes*60000):elapsed<=0&&!stopwatch.laps.length;
        if(widget.renderMode!==restClock.mode)widget.resetBtn.setAttribute('aria-label',timer?t('Nollställ timern','Reset timer'):t('Nollställ stoppuret','Reset stopwatch'));
      }
      widget.root.classList.toggle('is-running',running);
      widget.root.classList.toggle('rest-countdown',timer);
      widget.root.classList.toggle('rest-countdown-done',timer&&restClock.completed);
      if(widget.renderMode!==restClock.mode){
        widget.modeButtons?.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.restMode===restClock.mode)));
        if(widget.minuteGroup)widget.minuteGroup.hidden=!timer;
        widget.renderMode=restClock.mode;
      }
      if(widget.renderMinutes!==restClock.minutes){
        widget.minuteButtons?.forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.restMinutes)===restClock.minutes)));
        widget.renderMinutes=restClock.minutes;
      }
      if(widget.doneLabel)widget.doneLabel.hidden=!(timer&&restClock.completed);
    }
  }

  function toggleStopwatch() {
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
  }

  function resetStopwatch() {
    if (stopwatchElapsed() <= 0 && !stopwatch.laps.length) return;
    stopwatch = { running: false, startedAt: null, elapsedBefore: 0, laps: [] };
    saveStopwatch();
    syncStopwatchTimer();
  }

  function ensureInlineStopwatchStyles() {
    if ($('inlineStopwatchStyles')) return;
    const style = document.createElement('style');
    style.id = 'inlineStopwatchStyles';
    // "Stoppur" överst till vänster, tiden under texten, knapparna
    // (Nollställ + Starta/Pausa) till höger på tidens rad. Wrapper-
    // elementen görs display:contents så ikon/text/tid/knappar blir
    // gridceller direkt i klockan trots nästlad markup.
    style.textContent = `
      .log-clock,.inline-stopwatch{display:grid!important;
        grid-template-columns:auto minmax(0,1fr) auto auto!important;
        grid-template-rows:auto auto!important;column-gap:8px!important;
        row-gap:6px!important;align-items:center!important;min-width:0;
        padding:10px 10px 10px 12px!important;border-radius:var(--radius)!important}
      .log-clock-main,.log-clock-head,.log-clock-actions,
      .inline-stopwatch-main,.inline-stopwatch-timerow,
      .inline-stopwatch-actions{display:contents!important}
      .log-clock-icon{grid-row:1!important;grid-column:1!important}
      .log-clock-label,.inline-stopwatch-label{grid-row:1!important;
        grid-column:2/-1!important;display:block!important;
        justify-self:start!important;text-align:left}
      .inline-stopwatch-label{grid-column:1/-1!important;
        color:var(--muted,#64748b);font-size:.78rem;font-weight:750;
        letter-spacing:.1em;text-transform:uppercase;white-space:nowrap}
      .log-clock-time,.inline-stopwatch-time{grid-row:2!important;
        grid-column:2!important;justify-self:start!important;
        align-self:center!important;min-width:0!important;
        font-size:1.35rem!important;font-variant-numeric:tabular-nums;white-space:nowrap}
      .inline-stopwatch-time{grid-column:1/3!important;color:var(--text,#0f172a);
        line-height:1;font-weight:800;letter-spacing:-.02em}
      .inline-stopwatch.is-running .inline-stopwatch-time{color:var(--lime,#65a30d)}
      .log-clock-reset,.inline-stopwatch [data-stopwatch-action="reset"]{
        grid-row:2!important;grid-column:3!important;justify-self:end!important;
        width:auto!important;min-width:38px!important;padding:8px 12px!important;
        font-size:.88rem!important;font-weight:750!important;white-space:nowrap!important}
      .log-clock-toggle,.inline-stopwatch [data-stopwatch-action="toggle"]{
        grid-row:2!important;grid-column:4!important;justify-self:end!important;
        min-width:72px!important;padding:8px 14px!important;white-space:nowrap!important}
      .inline-stopwatch{margin:0 0 14px;border:1px solid var(--line,#e5e7eb);
        background:var(--inset,var(--card-2,#f8fafc))}
      .inline-stopwatch button{min-height:42px;white-space:nowrap}
      .inline-stopwatch .primary{background:var(--lime,#a6e86b);color:var(--lime-text,#14240a)}
      .stopwatch-layout{display:flex;flex-direction:column;align-items:stretch;gap:16px;min-width:0}
      .stopwatch-layout .stopwatch-main{display:flex;flex-direction:column;align-items:center;min-width:0;text-align:center}
      .stopwatch-layout .stopwatch-time,.stopwatch-layout .stopwatch-status{margin:0;text-align:center}
      .stopwatch-layout .stopwatch-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%;min-width:0}
      .stopwatch-layout .stopwatch-actions button{width:100%;min-width:0;white-space:nowrap}
      @media (max-width:380px){
        .log-clock,.inline-stopwatch{column-gap:6px!important;padding:9px 8px 9px 10px!important}
        .log-clock-time,.inline-stopwatch-time{font-size:1.2rem!important}
        .log-clock-reset,.inline-stopwatch [data-stopwatch-action="reset"]{padding-inline:9px!important;font-size:.82rem!important}
        .log-clock-toggle,.inline-stopwatch [data-stopwatch-action="toggle"]{min-width:64px!important;padding-inline:11px!important}}`;
    document.head?.appendChild(style);
  }

  function wireLogClock(root) {
    if (!root) return null;
    if (root.dataset.logClockWired) {
      return inlineStopwatches.find((widget) => widget.root === root) || null;
    }
    root.dataset.logClockWired = 'true';
    // Ingen extra väggklocka bredvid stoppuret.
    root.querySelectorAll('[data-clock-now],.inline-stopwatch-clock')
      .forEach((el) => el.remove());
    const label = root.querySelector('.log-clock-label,.inline-stopwatch-label');
    if (label) label.textContent = t('Stoppur', 'Stopwatch');
    if (!root.getAttribute('role')) root.setAttribute('role', 'group');
    root.setAttribute('aria-label', t('Stoppur', 'Stopwatch'));
    const buttons = [...root.querySelectorAll('button')];
    const toggleBtn = root.querySelector('[data-log-clock-toggle],[data-stopwatch-action="toggle"]')
      || buttons.find((btn) => /starta|pausa|fortsätt|start|pause|resume/i.test(btn.textContent))
      || buttons[0] || null;
    const resetBtn = root.querySelector('[data-log-clock-reset],[data-stopwatch-action="reset"]')
      || buttons.find((btn) => btn !== toggleBtn
        && /nollställ|reset/i.test(`${btn.textContent} ${btn.getAttribute('aria-label') || ''}`))
      || null;
    const display = root.querySelector(
      '[data-log-clock-time],[data-stopwatch-display],.log-clock-time,.inline-stopwatch-time,output,time');
    if (resetBtn && resetBtn.textContent.trim() !== t('Nollställ', 'Reset')) {
      resetBtn.textContent = t('Nollställ', 'Reset');
      resetBtn.removeAttribute('title');
    }
    for (const btn of [toggleBtn, resetBtn]) if (btn) btn.type = 'button';
    toggleBtn?.addEventListener('click', () => restClock.mode==='timer'?toggleRestCountdown():toggleStopwatch());
    resetBtn?.addEventListener('click', () => restClock.mode==='timer'?resetRestCountdown():resetStopwatch());
    // The existing stopwatch sheet remains unchanged. This mode switch
    // appears only in the workout/quick-log rest widgets.
    root.classList.add('rest-clock-enabled');
    const options=document.createElement('div');
    options.className='rest-clock-options';
    options.innerHTML=`<div class="rest-mode-options" role="group" aria-label="${t('Välj klocka','Choose clock')}"><button type="button" data-rest-mode="stopwatch" aria-pressed="false">${t('Stoppur','Stopwatch')}</button><button type="button" data-rest-mode="timer" aria-pressed="false">Timer</button></div><div class="rest-minute-options" role="group" aria-label="${t('Timerns minuter','Timer minutes')}" hidden>${[1,2,3].map(minute=>`<button type="button" data-rest-minutes="${minute}" aria-pressed="false" aria-label="${minute} ${t(minute===1?'minut':'minuter',minute===1?'minute':'minutes')}">${minute} min</button>`).join('')}</div>`;
    root.prepend(options);
    const doneLabel=document.createElement('span');doneLabel.className='rest-countdown-status';
    doneLabel.setAttribute('role','status');doneLabel.hidden=true;doneLabel.textContent=t('Vilan klar','Rest complete');root.append(doneLabel);
    const modeButtons=[...options.querySelectorAll('[data-rest-mode]')];
    const minuteGroup=options.querySelector('.rest-minute-options');
    const minuteButtons=[...minuteGroup.querySelectorAll('[data-rest-minutes]')];
    for(const button of modeButtons)button.addEventListener('click',()=>setRestMode(button.dataset.restMode));
    for(const button of minuteButtons)button.addEventListener('click',()=>setRestMinutes(Number(button.dataset.restMinutes)));
    root.setAttribute('aria-label',t('Klocka för vila mellan set','Rest clock between sets'));
    const widget = { root, display, toggleBtn, resetBtn, modeButtons, minuteGroup, minuteButtons, doneLabel };
    inlineStopwatches.push(widget);
    return widget;
  }

  function createLogClock() {
    const root = document.createElement('div');
    root.className = 'log-clock';
    root.dataset.logClock = '';
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', t('Stoppur', 'Stopwatch'));
    root.innerHTML = `
      <span class="log-clock-main">
        <span class="log-clock-head"><span class="log-clock-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M10 3h4M12 3v3M12 12l3.5-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="14" r="7" fill="none" stroke="currentColor" stroke-width="2"/></svg></span><span class="log-clock-label">${t('Stoppur', 'Stopwatch')}</span></span>
        <output class="log-clock-time" data-log-clock-time aria-live="off">${formatStopwatch(0)}</output>
      </span>
      <span class="log-clock-actions">
        <button class="log-clock-toggle" data-log-clock-toggle type="button" aria-pressed="false">${t('Starta', 'Start')}</button>
        <button class="log-clock-reset" data-log-clock-reset type="button" aria-label="${t('Nollställ stoppuret', 'Reset stopwatch')}" disabled>${t('Nollställ', 'Reset')}</button>
      </span>`;
    return root;
  }

  function ensureInlineStopwatches() {
    ensureInlineStopwatchStyles();
    // Inget stoppur inuti övnings-delsidan: ta bort ev. HTML-klocka där
    // (snabblogg/mallpass berörs inte, även om de skulle ligga nästlade).
    const detailRoot = els.exerciseView || els.logSection;
    detailRoot?.querySelectorAll('[data-log-clock],[data-inline-stopwatch],.inline-stopwatch')
      .forEach((clock) => {
        if (els.quickLogDialog?.contains(clock) || els.templateRunView?.contains(clock)) return;
        clock.remove();
      });
    const surfaces = [
      { container: els.quickLogDialog || els.quickLogForm,
        insert: (root) => (els.quickLogForm || els.quickLogDialog)?.prepend(root) },
      { container: els.templateRunView,
        insert: (root) => (els.templateRunList?.parentNode
          ? els.templateRunList.parentNode.insertBefore(root, els.templateRunList)
          : els.templateRunView?.append(root)) },
    ];
    const handled = new Set();
    for (const { container, insert } of surfaces) {
      if (!container) continue;
      const clocks = [...container.querySelectorAll(
        '[data-log-clock],[data-inline-stopwatch],.inline-stopwatch')];
      // HTML:ens [data-log-clock] vinner; dubbletter (t.ex. tidigare
      // JS-injicerad inline-klocka) tas bort — exakt en per loggyta.
      const keep = clocks.find((el) => el.hasAttribute('data-log-clock')) || clocks[0] || null;
      for (const clock of clocks) if (clock !== keep) clock.remove();
      const root = keep || createLogClock();
      if (!keep) insert(root);
      handled.add(root);
      wireLogClock(root);
    }
    // Klockor på andra ytor kopplas också till samma stoppur.
    document.querySelectorAll('[data-log-clock]').forEach((root) => {
      if (!handled.has(root)) wireLogClock(root);
    });
    renderInlineStopwatches();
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

  els.stopwatchStartBtn?.addEventListener('click', toggleStopwatch);

  els.stopwatchLapBtn?.addEventListener('click', () => {
    const elapsed = stopwatchElapsed();
    if (!stopwatch.running || elapsed <= 0) return;
    stopwatch.laps.push(elapsed);
    saveStopwatch();
    renderStopwatch();
  });

  els.stopwatchResetBtn?.addEventListener('click', resetStopwatch);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderStopwatch();
      refreshRestCountdown();
      if ((currentView === 'overview' || currentView === 'week' || currentView==='cardio' || currentView==='trainingPhases') && homeDate !== localDateString()) render();
      if(!document.body.classList.contains('account-required')&&analysisFilterDate!==localDateString()){
        if(currentView==='analysis')renderPhase2Dashboard();
        else if(currentView==='analysisDetail')renderAnalysisDetailPage();
        else if(currentView==='periodCompare')renderPeriodComparePage();
        else if(currentView==='exercise'&&phaseResult&&!$('phaseFilterDialog')?.open)phaseRenderAnalysis();
      }
    }
  });
  ensureInlineStopwatches();
  syncStopwatchTimer();
  syncRestCountdown();




  // Dedicated bodyweight view. Calendar-day calculations are pure; persistence
  // still uses the existing profile, database and cloud conflict mechanism.
  let bodyWeightRangeMonths='week',bodyWeightHistoryExpanded=false,bodyWeightHistoryPage=0;
  let bodyWeightSelectedDate=null,bodyWeightModel=null,bodyWeightEditingId=null,bodyWeightBusy=false;
  const BODY_WEIGHT_PAGE_SIZE=15;
  function sortedBodyWeights(){
    return [...(data.bodyWeights||[])].sort((a,b)=>a.date.localeCompare(b.date));
  }
  function loggedBodyWeight(value){return formatWeightInput(value)+' kg';}
  function weightNumber(value,digits=1){
    return new Intl.NumberFormat(UI_LOCALE,{minimumFractionDigits:digits,maximumFractionDigits:digits}).format(value);
  }
  function weightDelta(value,digits=2,unit=' kg'){
    if(!Number.isFinite(value))return '–';
    const rounded=Number(value.toFixed(digits));
    return (rounded>0?'+':rounded<0?'−':'')+weightNumber(Math.abs(rounded),digits)+unit;
  }
  function weightCoverage(metric){
    return metric.count+'/7 '+t('mätningar','measurements');
  }
  function renderHomeBodyWeight(){
    const host=$('homeBodyWeight'),api=globalThis.GymloggBodyWeight;
    if(!host||!api||currentView!=='overview')return;
    const model=api.summarize(data.bodyWeights||[],localDateString(),'week'),latest=model.latest;
    const trend=latest&&Number.isFinite(model.current.value)?'<span class="home-weight-trend"><small>'+t('7-dagarssnitt','7-day average')+' · '+model.current.count+'/7</small><strong>'+escapeHtml(weightNumber(model.current.value,2))+' kg</strong>'+(Number.isFinite(model.change)?'<small>'+t('Veckoförändring','Weekly change')+' '+escapeHtml(weightDelta(model.change))+'</small>':'')+'</span>':'';
    host.innerHTML='<a class="home-weight-card" href="#/hem/vikt" aria-label="'+escapeHtml(t('Öppna kroppsvikt','Open body weight'))+'"><span class="home-weight-main"><small>'+t('Kroppsvikt','Body weight')+'</small><strong>'+escapeHtml(latest?loggedBodyWeight(latest.weight):t('Ingen vikt loggad','No weight logged'))+'</strong><span>'+escapeHtml(latest?formatDate(latest.date):t('Logga din första vikt','Log your first weight'))+'</span></span>'+trend+'<span class="home-weight-chevron" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6 15 12 9 18"/></svg></span></a>';
  }
  function bindBodyWeightNavigation(){
    const bind=(id,fn)=>{const el=$(id);if(!el||el.dataset.weightBound)return;el.dataset.weightBound='1';el.addEventListener('click',fn);};
    bind('bodyWeightOpenBtn',()=>{if(location.hash==='#/garmin/vikt'){showView('weight');renderBodyWeight();}else location.hash='#/garmin/vikt';});
    bind('bodyWeightBackBtn',()=>{location.hash=location.hash==='#/hem/vikt'?'#/':'#/garmin';});
    bind('bodyWeightLogBtn',()=>openBodyWeightDialog());
    bind('bodyWeightInfoBtn',()=>{const note=$('bodyWeightMethod');note.hidden=!note.hidden;$('bodyWeightInfoBtn').setAttribute('aria-expanded',String(!note.hidden));});
    bind('bodyWeightDialogClose',()=>{if(!bodyWeightBusy)$('bodyWeightDialog')?.close();});
    bind('bodyWeightDeleteBtn',deleteBodyWeight);
    bind('bodyWeightHistoryToggle',()=>{bodyWeightHistoryExpanded=!bodyWeightHistoryExpanded;bodyWeightHistoryPage=0;renderBodyWeightHistory(sortedBodyWeights());});
    bind('bodyWeightHistoryPrevBtn',()=>{bodyWeightHistoryPage--;renderBodyWeightHistory(sortedBodyWeights());});
    bind('bodyWeightHistoryMoreBtn',()=>{bodyWeightHistoryPage++;renderBodyWeightHistory(sortedBodyWeights());});
    bind('bodyWeightPointPrev',()=>shiftBodyWeightPoint(-1));
    bind('bodyWeightPointNext',()=>shiftBodyWeightPoint(1));
    for(const button of document.querySelectorAll('[data-weight-range]')){
      if(button.dataset.weightBound)continue;button.dataset.weightBound='1';
      button.addEventListener('click',()=>{const months=button.dataset.weightRange==='week'?'week':Number(button.dataset.weightRange);if(!['week',0,1,3,6].includes(months))return;bodyWeightRangeMonths=months;bodyWeightSelectedDate=null;renderBodyWeight();});
    }
    const form=$('bodyWeightForm');
    if(form&&!form.dataset.weightBound){
      form.dataset.weightBound='1';form.noValidate=true;form.addEventListener('submit',saveBodyWeight);
      const dialog=$('bodyWeightDialog');
      dialog.addEventListener('cancel',e=>{if(bodyWeightBusy)e.preventDefault();});
      dialog.addEventListener('close',()=>{bodyWeightEditingId=null;});
      $('bodyWeightHistory')?.addEventListener('click',e=>{const btn=e.target.closest('[data-body-weight-edit]');if(btn)openBodyWeightDialog(btn.dataset.bodyWeightEdit);});
    }
  }
  function renderBodyWeightHistory(entries){
    const count=entries.length,pages=Math.max(1,Math.ceil(count/BODY_WEIGHT_PAGE_SIZE));
    bodyWeightHistoryPage=Math.max(0,Math.min(pages-1,bodyWeightHistoryPage));
    const expanded=bodyWeightHistoryExpanded&&count>0,start=bodyWeightHistoryPage*BODY_WEIGHT_PAGE_SIZE;
    $('bodyWeightHistoryToggle').setAttribute('aria-expanded',String(expanded));
    $('bodyWeightHistoryToggle').disabled=!count;
    $('bodyWeightHistoryCount').textContent=count+' '+t(count===1?'mätning':'mätningar',count===1?'measurement':'measurements');
    const latest=entries.at(-1),summary=$('bodyWeightHistoryLatestSummary');
    summary.hidden=expanded||count>0;
    summary.textContent=latest?formatDate(latest.date)+' · '+loggedBodyWeight(latest.weight):t('Inga mätningar ännu.','No measurements yet.');
    $('bodyWeightHistoryContent').hidden=!expanded;
    $('bodyWeightHistory').innerHTML=expanded?entries.slice().reverse().slice(start,start+BODY_WEIGHT_PAGE_SIZE).map(r=>
      '<li class="weight-history-row"><span>'+escapeHtml(formatDate(r.date))+'</span><strong>'+escapeHtml(loggedBodyWeight(r.weight))+'</strong><button type="button" class="btn-edit weight-edit-button" data-body-weight-edit="'+escapeHtml(r.id)+'" aria-label="'+escapeHtml(t('Ändra vikt','Edit weight')+' '+formatDate(r.date))+'">'+t('Ändra','Edit')+'</button></li>').join(''):'';
    $('bodyWeightHistoryPrevBtn').disabled=bodyWeightHistoryPage===0;
    $('bodyWeightHistoryMoreBtn').disabled=bodyWeightHistoryPage>=pages-1;
    $('bodyWeightHistoryStatus').textContent=expanded?(start+1)+'–'+Math.min(start+BODY_WEIGHT_PAGE_SIZE,count)+' '+t('av','of')+' '+count:'';
  }
  function bodyWeightChart(model){
    if(!model.rows.length)return '';
    const api=globalThis.GymloggBodyWeight,W=328,H=170,L=40,R=10,T=10,B=25;
    const values=model.raw.map(p=>p.value);
    const min=Math.min(...values),max=Math.max(...values);
    const step=niceStep(Math.max(.25,(max-min)/3));
    let low=Math.floor((min-.12)/step)*step,high=Math.ceil((max+.12)/step)*step;
    if(high===low)high=low+step;
    const x=d=>model.to===model.from?(L+W-R)/2:L+(d-model.from)/(model.to-model.from)*(W-L-R);
    const y=v=>T+(high-v)/(high-low)*(H-T-B);
    // Exact y labels; sampling affects drawing only, never the displayed data.
    const ticks=[];for(let i=0;i<8;i++){const value=high-i*step;if(value<low-1e-8)break;ticks.push(value);}
    const grid=ticks.map(v=>'<line x1="'+L+'" x2="'+(W-R)+'" y1="'+y(v)+'" y2="'+y(v)+'" class="weight-chart-grid"/><text x="'+(L-6)+'" y="'+(y(v)+4)+'" text-anchor="end">'+escapeHtml(weightNumber(v,Number.isInteger(step)?0:Number.isInteger(step*10)?1:2))+'</text>').join('');
    const span=model.to-model.from,days=[...new Set(Array.from({length:span<14?2:4},(_,i)=>model.from+Math.round(span*i/(span<14?1:3))))];
    const axisDate=d=>span>=365?new Intl.DateTimeFormat(UI_LOCALE,{month:'short',year:'2-digit',timeZone:'UTC'}).format(new Date(d*86400000)):formatDayMonth(api.key(d));
    const labels=days.map((d,i)=>'<text x="'+x(d)+'" y="'+(H-5)+'" text-anchor="'+(i===0?'start':i===days.length-1?'end':'middle')+'">'+escapeHtml(axisDate(d))+'</text>').join('');
    const path=(points,cls)=>{
      let prior=null;return '<path d="'+api.sample(points).map(p=>{const cmd=prior===p.segment?'L':'M';prior=p.segment;return cmd+x(p.day).toFixed(2)+' '+y(p.value).toFixed(2);}).join(' ')+'" fill="none" class="'+cls+'"/>';
    };
    const raw=api.sample(model.raw);
    const dots=raw.map(p=>'<circle class="weight-log-point" cx="'+x(p.day)+'" cy="'+y(p.value)+'" r="'+(model.rows.length<=40?2.3:1.75)+'"/>').join('');
    const selected=model.rows.find(p=>p.date===bodyWeightSelectedDate)||model.rows.at(-1);
    bodyWeightSelectedDate=selected.date;
    const selection='<line x1="'+x(selected.day)+'" x2="'+x(selected.day)+'" y1="'+T+'" y2="'+(H-B)+'" class="weight-chart-cursor"/><circle class="weight-selected-point" cx="'+x(selected.day)+'" cy="'+y(selected.weight)+'" r="4.3"/>';
    return '<svg class="weight-trend-svg" tabindex="0" role="group" aria-label="'+escapeHtml(t('Vikt i kg. Använd piltangenter för mätningar.','Weight in kg. Use arrow keys for measurements.'))+'" viewBox="0 0 '+W+' '+H+'">'+grid+path(model.raw,'weight-actual-line')+dots+selection+labels+'</svg>';
  }
  function renderBodyWeightChart(model){
    const chart=$('bodyWeightChart'),controls=$('bodyWeightPointControls'),empty=$('bodyWeightEmpty');
    empty.hidden=model.rows.length>0;
    empty.textContent=model.latest?t('Inga mätningar i vald period.','No measurements in selected period.'):t('Logga din första vikt så visas grafen här.','Log your first weight to see the chart.');
    controls.hidden=!model.rows.length;
    $('bodyWeightLegend').hidden=!model.rows.length;
    chart.innerHTML=bodyWeightChart(model);
    if(!model.rows.length)return;
    const index=model.rows.findIndex(p=>p.date===bodyWeightSelectedDate),row=model.rows[index];
    $('bodyWeightPointLabel').textContent=formatDate(row.date)+' · '+loggedBodyWeight(row.weight);
    $('bodyWeightPointPrev').disabled=index<=0;
    $('bodyWeightPointNext').disabled=index>=model.rows.length-1;
    const svg=chart.querySelector('svg');
    svg.addEventListener('pointerdown',event=>{
      const rect=svg.getBoundingClientRect(),coord=(event.clientX-rect.left)/rect.width*328;
      const day=model.from+Math.max(0,Math.min(1,(coord-40)/(328-40-10)))*(model.to-model.from);
      let lo=0,hi=model.rows.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(model.rows[mid].day<day)lo=mid+1;else hi=mid;}
      const target=lo>0&&Math.abs(model.rows[lo-1].day-day)<=Math.abs(model.rows[lo].day-day)?lo-1:lo;
      bodyWeightSelectedDate=model.rows[target].date;renderBodyWeightChart(model);
    });
    svg.addEventListener('keydown',event=>{
      if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();
      shiftBodyWeightPoint(event.key==='ArrowLeft'?-1:1);chart.querySelector('svg')?.focus({preventScroll:true});
    });
  }
  function shiftBodyWeightPoint(step){
    if(!bodyWeightModel?.rows.length)return;
    const rows=bodyWeightModel.rows,index=rows.findIndex(x=>x.date===bodyWeightSelectedDate);
    const next=Math.max(0,Math.min(rows.length-1,index+step));bodyWeightSelectedDate=rows[next].date;renderBodyWeightChart(bodyWeightModel);
  }
  function renderBodyWeight(){
    bindBodyWeightNavigation();
    const entries=sortedBodyWeights(),now=localDateString(),latest=entries.filter(r=>r.date<=now).at(-1);
    if($('bodyWeightEntryValue'))$('bodyWeightEntryValue').textContent=latest?loggedBodyWeight(latest.weight):'–';
    if(currentView!=='weight'||!$('bodyWeightSection'))return;
    const api=globalThis.GymloggBodyWeight;if(!api)return;
    const back=$('bodyWeightBackBtn'),fromHome=location.hash==='#/hem/vikt';
    back.setAttribute('aria-label',fromHome?t('Tillbaka till Hem','Back to Home'):t('Tillbaka till Garmin','Back to Garmin'));
    back.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M15 6 9 12 15 18"/></svg>'+ (fromHome?t('Hem','Home'):'Garmin');
    const model=api.summarize(entries,now,bodyWeightRangeMonths);bodyWeightModel=model;
    $('bodyWeightLatest').innerHTML=model.latest?escapeHtml(formatWeightInput(model.latest.weight))+' <small>kg</small>':'–';
    $('bodyWeightLatestDate').textContent=model.latest?formatDate(model.latest.date):t('Ingen loggad vikt','No logged weight');
    $('bodyWeightAverage').textContent=Number.isFinite(model.current.value)?weightNumber(model.current.value,2)+' kg':'–';
    $('bodyWeightAverageDetail').innerHTML=escapeHtml(formatShortDate(model.current.from)+' – '+formatShortDate(model.current.to))+'<br>'+escapeHtml(weightCoverage(model.current));
    $('bodyWeightChange').textContent=weightDelta(model.change);
    $('bodyWeightChangeDetail').innerHTML=(Number.isFinite(model.changePct)?escapeHtml(weightDelta(model.changePct,2,' %')):escapeHtml(t('Otillräckligt underlag','Not enough data')))+'<br>'+escapeHtml(model.current.count+'/7 '+t('mot','vs')+' '+model.previous.count+'/7 '+t('mätningar','measurements'));
    for(const button of document.querySelectorAll('[data-weight-range]'))button.setAttribute('aria-pressed',String(button.dataset.weightRange===String(bodyWeightRangeMonths)));
    if(!model.rows.some(r=>r.date===bodyWeightSelectedDate))bodyWeightSelectedDate=model.last?.date||null;
    renderBodyWeightChart(model);
    const summary=$('bodyWeightPeriodSummary'),metric=(label,value,detail)=>'<div><span class="weight-label">'+escapeHtml(label)+'</span><strong>'+escapeHtml(value)+'</strong><small class="weight-label">'+escapeHtml(detail)+'</small></div>';
    summary.hidden=!model.first;
    summary.innerHTML=model.first?metric(t('Första','First'),loggedBodyWeight(model.first.weight),formatShortDate(model.first.date))+
      metric(t('Senaste','Latest'),loggedBodyWeight(model.last.weight),formatShortDate(model.last.date))+
      metric(t('Förändring','Change'),weightDelta(model.periodChange,2),t('Vald period','Selected period')):'';
    renderBodyWeightHistory(entries);
  }
  function openBodyWeightDialog(id=null){
    if(bodyWeightBusy||currentView!=='weight')return;
    const entry=id?(data.bodyWeights||[]).find(x=>x.id===id):null;if(id&&!entry)return;
    const dialog=$('bodyWeightDialog');if(dialog.open)return;
    bodyWeightEditingId=entry?.id||null;
    $('bodyWeightDialogTitle').textContent=entry?t('Ändra vikt','Edit weight'):t('Logga vikt','Log weight');
    $('bodyWeightDate').max=localDateString();$('bodyWeightDate').value=entry?.date||localDateString();
    $('bodyWeightInput').value=entry?formatWeightInput(entry.weight):'';
    $('bodyWeightError').textContent='';
    $('bodyWeightDeleteBtn').hidden=!entry;
    dialog.showModal();$('bodyWeightDialogClose').focus({preventScroll:true});
  }
  function setBodyWeightBusy(value){
    bodyWeightBusy=value;
    for(const id of ['bodyWeightSave','bodyWeightDeleteBtn','bodyWeightDialogClose','bodyWeightDate','bodyWeightInput'])if($(id))$(id).disabled=value;
  }
  async function commitBodyWeights(next){
    const original=data,before=data.bodyWeights;
    data.bodyWeights=next;
    if(await saveData())return true;
    if(data===original&&data.bodyWeights===next)data.bodyWeights=before;
    renderBodyWeight();return false;
  }
  async function saveBodyWeight(event){
    event.preventDefault();if(bodyWeightBusy)return;
    const date=$('bodyWeightDate').value,weight=parseDecimal($('bodyWeightInput').value);
    const error=$('bodyWeightError'),fail=message=>{error.textContent=message;};
    if(globalThis.GymloggBodyWeight.day(date)===null)return fail(t('Välj ett giltigt datum.','Choose a valid date.'));
    if(date>localDateString())return fail(t('Datumet kan inte vara i framtiden.','The date cannot be in the future.'));
    if(!Number.isFinite(weight)||weight<10||weight>500)return fail(t('Ange en vikt mellan 10 och 500 kg.','Enter a weight between 10 and 500 kg.'));
    if(/[.,]\d{3,}$/.test($('bodyWeightInput').value.trim().replace(/\s+/g,'')))return fail(t('Ange högst två decimaler.','Enter no more than two decimal places.'));
    const rows=data.bodyWeights||[],editing=bodyWeightEditingId?rows.find(r=>r.id===bodyWeightEditingId):null;
    if(bodyWeightEditingId&&!editing)return fail(t('Mätningen finns inte längre.','Measurement no longer exists.'));
    const existing=rows.find(r=>r.date===date);
    if(editing&&existing&&editing.id!==existing.id)return fail(t('En annan vikt finns på detta datum. Ändra den mätningen istället.','Another weight exists on this date. Edit that measurement instead.'));
    if(!editing&&existing&&!confirm(t('En vikt finns redan för detta datum. Vill du uppdatera den?','A weight already exists for this date. Update it?')))return;
    const target=editing||existing,entry={id:target?.id||uid(),date,weight};
    const next=target?rows.map(r=>r.id===target.id?entry:r):[...rows,entry];
    error.textContent='';setBodyWeightBusy(true);
    try{
      if(!await commitBodyWeights(next)){fail(t('Kunde inte spara vikten. Dina tidigare mätningar är kvar.','Could not save weight. Your previous measurements remain.'));return;}
      $('bodyWeightDialog').close();bodyWeightSelectedDate=date;bodyWeightHistoryPage=0;renderBodyWeight();
      showToast(target?t('Kroppsvikten uppdaterades.','Body weight updated.'):t('Kroppsvikten sparades.','Body weight saved.'));
    }finally{setBodyWeightBusy(false);}
  }
  async function deleteBodyWeight(){
    if(bodyWeightBusy||!bodyWeightEditingId)return;
    const entry=(data.bodyWeights||[]).find(r=>r.id===bodyWeightEditingId);if(!entry)return;
    if(!confirm(t('Ta bort denna viktmätning?','Delete this weight measurement?')+' '+formatDate(entry.date)))return;
    const model=data,removed={...entry};setBodyWeightBusy(true);
    try{
      if(!await commitBodyWeights(data.bodyWeights.filter(r=>r.id!==removed.id))){$('bodyWeightError').textContent=t('Kunde inte ta bort vikten. Mätningen är kvar.','Could not delete weight. The measurement remains.');return;}
      $('bodyWeightDialog').close();renderBodyWeight();
      showToast(t('Kroppsvikten togs bort.','Body weight deleted.'),{label:t('Ångra','Undo'),onClick:async()=>{
        // Undo only the removed measurement. Do not overwrite any newer
        // workout, profile data or replacement weight.
        if(data!==model||pendingLocalWrites||bodyWeightBusy||(data.bodyWeights||[]).some(r=>r.id===removed.id||r.date===removed.date)){
          showToast(t('Kunde inte ångra: datumet har ändrats.','Could not undo: the date has changed.'));return;
        }
        setBodyWeightBusy(true);
        try{if(await commitBodyWeights([...(data.bodyWeights||[]),removed])){renderBodyWeight();showToast(t('Kroppsvikten återställdes.','Body weight restored.'));}}
        finally{setBodyWeightBusy(false);}
      }});
    }finally{setBodyWeightBusy(false);}
  }

  // Garmin overview via a private proxy. Settings/cache stay outside export data.
  const GARMIN_SETTINGS_KEY = profileKey('gymlogg-garmin-settings-v1');
  const GARMIN_CACHE_KEY = profileKey('gymlogg-garmin-cache-v1');
  // Recovery history consists only of successful overview fetches; older
  // single-value caches are deliberately never migrated into a time series.
  const GARMIN_HISTORY_KEY = profileKey('gymlogg-garmin-history-v1');
  const GARMIN_HISTORY_LIMIT = 5000; // one report snapshot per calendar date
  const GARMIN_HISTORY_FIELDS = {
    sleepMinutes: [1, 1440], sleepScore: [0, 100], hrv: [1, 300],
    restingHr: [1, 250], bodyBattery: [0, 100], stress: [0, 100], steps: [0, 200000],
  };
  let garminHistoryGeneration = 0;
  function validGarminHistoryDate(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  }
  function validGarminHistoryNumber(value, field) {
    const [min, max] = GARMIN_HISTORY_FIELDS[field];
    // Do not turn null, '', booleans or unrecognized strings into numbers.
    return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
      && (field !== 'steps' || Number.isInteger(value));
  }
  function sanitizeGarminHistoryRow(raw) {
    if (!isPlainObject(raw) || !validGarminHistoryDate(raw.date)) return null;
    const row = { date: raw.date };
    for (const field of Object.keys(GARMIN_HISTORY_FIELDS)) {
      if (validGarminHistoryNumber(raw[field], field)) row[field] = raw[field];
    }
    return Object.keys(row).length > 1 ? row : null;
  }
  function normalizedGarminHistory(rows) {
    if (!Array.isArray(rows)) return [];
    const byDate = new Map();
    for (const raw of rows) {
      const row = sanitizeGarminHistoryRow(raw);
      if (row) byDate.set(row.date, { ...byDate.get(row.date), ...row });
    }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-GARMIN_HISTORY_LIMIT);
  }
  function loadGarminHistory() {
    try {
      return normalizedGarminHistory(JSON.parse(window.localStorage.getItem(GARMIN_HISTORY_KEY) || '[]'));
    } catch { return []; }
  }
  function garminHistorySourceDate(raw, fetchedAt) {
    // The existing proxy requests today's metrics in its configured timezone
    // and returns that date. It is a report snapshot, not an assurance that
    // each measure represents a full day (e.g. steps can still accumulate).
    const nearby = new Date(fetchedAt);
    nearby.setDate(nearby.getDate() + 1);
    return validGarminHistoryDate(raw) && raw <= localDateString(nearby) ? raw : localDateString(fetchedAt);
  }
  function garminHistorySleepMinutes(payload) {
    if (validGarminHistoryNumber(payload.sleepMinutes, 'sleepMinutes')) return payload.sleepMinutes;
    if (typeof payload.sleepSeconds === 'number' && validGarminHistoryNumber(payload.sleepSeconds / 60, 'sleepMinutes')) return payload.sleepSeconds / 60;
    // Exact formatDuration grammar from garmin-worker.js, including rounded
    // 60-minute remainders. No ambiguous strings such as '7:30' or bare numbers.
    const match = typeof payload.sleepText === 'string' && payload.sleepText.match(/^(?:(\d{1,2}) h )?(\d{1,4}) min$/);
    if (!match) return null;
    const hours = Number(match[1] || 0), minutes = Number(match[2]);
    if (match[1] && minutes > 60) return null;
    const total = hours * 60 + minutes;
    return validGarminHistoryNumber(total, 'sleepMinutes') ? total : null;
  }
  function garminHistoryEndpointOk(payload, keys) {
    // The bundled proxy exposes status per upstream fetch. Honor explicit
    // failures even when /overview itself returns HTTP 200. Older compatible
    // proxies may only provide the measured numeric values and HTTP status.
    if (payload.diagnostics === undefined || payload.diagnostics === null) return true;
    if (!isPlainObject(payload.diagnostics)) return false;
    return keys.some(key => {
      const status = payload.diagnostics[key];
      return Number.isInteger(status) && status >= 200 && status < 300;
    });
  }
  function measuredGarminHistoryRow(payload, fetchedAt = new Date()) {
    if (!isPlainObject(payload) || payload.error !== undefined && payload.error !== null) return null;
    const row = { date: garminHistorySourceDate(payload.date, fetchedAt) };
    const source = {
      sleepMinutes: { value: garminHistorySleepMinutes(payload), endpoints: ['sleep'] },
      sleepScore: { value: payload.sleepScore, endpoints: ['sleep'] },
      hrv: { value: payload.hrv, endpoints: ['hrv'] },
      restingHr: { value: payload.restingHr, endpoints: ['daily'] },
      bodyBattery: { value: payload.bodyBattery, endpoints: ['daily', 'bodyBattery'] },
      stress: { value: payload.stress, endpoints: ['daily'] },
      steps: { value: payload.steps, endpoints: ['daily'] },
    };
    for (const [field, { value, endpoints }] of Object.entries(source)) {
      if (validGarminHistoryNumber(value, field) && garminHistoryEndpointOk(payload, endpoints)) row[field] = value;
    }
    return Object.keys(row).length > 1 ? row : null;
  }
  function collectGarminHistory(payload, fetchedAt) {
    const row = measuredGarminHistoryRow(payload, fetchedAt);
    if (!row) return false;
    try {
      // Latest real readings for the date replace earlier readings of the
      // same field; a missing/failed metric never erases a known measurement.
      const existing = loadGarminHistory();
      window.localStorage.setItem(GARMIN_HISTORY_KEY, JSON.stringify(normalizedGarminHistory([...existing, row])));
      return true;
    } catch { return false; } // history is best-effort, existing Garmin UI remains usable
  }
  const GARMIN_AUTO_REFRESH_MS = 15 * 60 * 1000;
  let garminRefreshing = false;
  let garminRateLimitedUntil = 0; // 429-cooldown (ms epoch)

  function garminEl(id, ...aliases) {
    return els[id] || $(id) || aliases.map((alias) => $(alias)).find(Boolean) || null;
  }
  function readGarminJson(key) {
    try {
      const value = JSON.parse(window.localStorage.getItem(key) || 'null');
      return isPlainObject(value) ? value : null;
    } catch { return null; }
  }
  function loadGarminSettings() {
    const settings = readGarminJson(GARMIN_SETTINGS_KEY);
    if (!settings || typeof settings.proxyUrl !== 'string' || typeof settings.appToken !== 'string') return null;
    const proxyUrl = settings.proxyUrl.trim().replace(/\/+$/, '');
    const appToken = settings.appToken.trim();
    return proxyUrl && appToken ? { proxyUrl, appToken } : null;
  }
  function loadGarminCache() {
    const cache = readGarminJson(GARMIN_CACHE_KEY);
    return cache && isPlainObject(cache.data) ? cache : null;
  }
  function setGarminStatus(message) {
    const status = garminEl('garminStatus');
    if (!status) return;
    // Visa aldrig token i status, även om ett felmeddelande skulle innehålla den.
    let text = String(message || '');
    for (const secret of [loadGarminSettings()?.appToken, garminEl('garminAppToken')?.value?.trim()]) {
      if (secret && secret.length >= 4) text = text.split(secret).join('•••');
    }
    status.textContent = text;
  }
  function retryAfterMs(response, payload) {
    const header = response?.headers?.get?.('Retry-After');
    if (header) {
      const seconds = Number(header);
      if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 15 * 60 * 1000);
      const when = Date.parse(header);
      if (Number.isFinite(when)) return Math.min(Math.max(when - Date.now(), 0), 15 * 60 * 1000);
    }
    const raw = payload?.retryAfterSeconds ?? payload?.retryAfter ?? payload?.retry_after;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 15 * 60 * 1000);
    return null;
  }
  function waitText(ms) {
    const seconds = Math.max(1, Math.ceil(ms / 1000));
    return seconds < 90
      ? t(`${seconds} sekunder`, `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`)
      : t(`${Math.ceil(seconds / 60)} minuter`, `${Math.ceil(seconds / 60)} minutes`);
  }
  function garminValue(value, suffix = '') {
    if (value === null || value === undefined || value === '') return '–';
    const number = Number(value);
    const text = Number.isFinite(number) && String(value).trim() !== ''
      ? integerFormat.format(number) : String(value);
    return `${text}${suffix}`;
  }
  function garminNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  function setGarminText(ids, value) {
    for (const id of ids) { const el = $(id); if (el) el.textContent = value; }
  }
  function setGarminBar(id, percent) {
    const bar = $(id);
    if (!bar) return;
    const clamped = percent === null || !Number.isFinite(percent) ? 0 : Math.min(100, Math.max(0, percent));
    bar.style.width = `${clamped}%`;
  }
  function setGarminStepsBar(percent) {
    const bar = $('garminStepsBar');
    if (!bar) return;
    const pct = percent === null || !Number.isFinite(percent) ? 0 : percent;
    bar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
    bar.classList.remove('steps-low', 'steps-mid', 'steps-high', 'steps-done');
    bar.classList.add(pct < 30 ? 'steps-low' : pct <= 50 ? 'steps-mid' : pct < 100 ? 'steps-high' : 'steps-done');
  }
  function renderGarminOverview(cache = loadGarminCache()) {
    const data = cache?.data || null;
    const updated = garminEl('garminStatus');
    if (updated) {
      const fetchedAt = cache?.fetchedAt ? new Date(cache.fetchedAt) : null;
      updated.textContent = fetchedAt && !Number.isNaN(fetchedAt.getTime())
        ? t(`Uppdaterad ${fetchedAt.toLocaleString(UI_LOCALE, { dateStyle: 'medium', timeStyle: 'short' })}`, `Updated ${fetchedAt.toLocaleString(UI_LOCALE, { dateStyle: 'medium', timeStyle: 'short' })}`) : '';
    }
    const sleepScore = garminNumber(data?.sleepScore);
    const hrv = garminNumber(data?.hrv);
    const bodyBattery = garminNumber(data?.bodyBattery);
    const stress = garminNumber(data?.stress);
    const steps = garminNumber(data?.steps);
    const stepGoal = garminNumber(data?.stepGoal ?? data?.dailyStepGoal ?? data?.stepsGoal) || 12000;
    const restingHr = garminNumber(data?.restingHr);
    const calories = garminNumber(data?.calories);
    const hrvStatusMap = { BALANCED: t('Balanserad', 'Balanced'), UNBALANCED: t('Obalanserad', 'Unbalanced'), LOW: t('Låg', 'Low'), POOR: t('Dålig', 'Poor') };
    const hrvStatus = data?.hrvStatus ? (hrvStatusMap[String(data.hrvStatus).toUpperCase()] || String(data.hrvStatus)) : '–';
    const stressLevel = stress === null ? '–' : stress <= 25 ? t('Vila', 'Rest') : stress <= 50 ? t('Låg stress', 'Low stress') : stress <= 75 ? t('Medel stress', 'Moderate stress') : t('Hög stress', 'High stress');
    const fields = {
      garminSleep: garminValue(sleepScore),
      garminHrv: garminValue(hrv),
      garminBodyBattery: garminValue(bodyBattery),
      garminStress: garminValue(stress),
      garminSteps: garminValue(steps),
      garminRestingHr: garminValue(restingHr),
      garminCalories: garminValue(calories),
    };
    let renderedField = false;
    for (const [id, value] of Object.entries(fields)) {
      const el = $(id);
      if (el) { el.textContent = value; renderedField = true; }
    }
    setGarminText(['garminSleepSub', 'garminSleepSubtitle', 'garminSleepText'], data?.sleepText || '–');
    setGarminText(['garminHrvSub', 'garminHrvSubtitle', 'garminHrvStatus'], hrvStatus);
    setGarminText(['garminBodyBatterySub', 'garminBodyBatterySubtitle'], bodyBattery === null ? '–' : '/100');
    setGarminText(['garminStressSub', 'garminStressSubtitle'], stressLevel);
    setGarminText(['garminStepsSub', 'garminStepsSubtitle', 'garminStepGoal'], steps === null ? '–' : t(`av ${garminValue(stepGoal)}`, `of ${garminValue(stepGoal)}`));
    setGarminText(['garminRestingHrSub', 'garminRestingHrSubtitle'], restingHr === null ? '–' : t('bpm vilo', 'bpm resting'));
    const activeCalories = garminNumber(data?.activeCalories ?? data?.caloriesActive);
    const restingCalories = garminNumber(data?.restingCalories ?? data?.caloriesResting);
    setGarminText(['garminCaloriesSub', 'garminCaloriesSubtitle'],
      calories === null ? '–' : (activeCalories !== null || restingCalories !== null
        ? t(`${garminValue(activeCalories)} aktiv · ${garminValue(restingCalories)} vilande`, `${garminValue(activeCalories)} active · ${garminValue(restingCalories)} resting`) : t('kcal idag', 'kcal today')));
    setGarminBar('garminSleepBar', sleepScore);
    setGarminBar('garminBodyBatteryBar', bodyBattery);
    setGarminBar('garminHrvBar', hrv);
    setGarminBar('garminStressBar', stress);
    setGarminStepsBar(steps === null ? null : (steps / (stepGoal || 12000)) * 100);
    setGarminBar('garminRestingHrBar', restingHr);
    const overview = garminEl('garminGrid');
    if (overview && !renderedField) {
      overview.innerHTML = data ? `
        <div class="garmin-grid">
          <div class="garmin-metric"><span>${t('Sömn', 'Sleep')}</span><strong>${escapeHtml(fields.garminSleep)}</strong></div>
          <div class="garmin-metric"><span>HRV</span><strong>${escapeHtml(fields.garminHrv)}</strong></div>
          <div class="garmin-metric"><span>Body Battery</span><strong>${escapeHtml(fields.garminBodyBattery)}</strong></div>
          <div class="garmin-metric"><span>Stress</span><strong>${escapeHtml(fields.garminStress)}</strong></div>
          <div class="garmin-metric"><span>${t('Steg', 'Steps')}</span><strong>${escapeHtml(fields.garminSteps)}</strong></div>
          <div class="garmin-metric"><span>${t('Vilopuls', 'Resting heart rate')}</span><strong>${escapeHtml(fields.garminRestingHr)}</strong></div>
          <div class="garmin-metric"><span>${t('Kalorier', 'Calories')}</span><strong>${escapeHtml(fields.garminCalories)}</strong></div>
        </div>
`
        : `<p class="muted">${t('Ingen Garmin-data hämtad ännu.', 'No Garmin data fetched yet.')}</p>`;
    }
  }
  function fillGarminSettings() {
    const settings = loadGarminSettings();
    const proxyInput = garminEl('garminProxyUrl');
    const tokenInput = garminEl('garminAppToken');
    if (proxyInput) proxyInput.value = settings?.proxyUrl || '';
    // Token fylls aldrig tillbaka i fältet; tomt fält = behåll sparad token
    // (bara om proxyadressen är oförändrad, se saveGarminSettings).
    if (tokenInput) {
      tokenInput.value = '';
      tokenInput.placeholder = settings ? t('Sparad token – skriv ny för att byta', 'Saved token – enter a new one to change it') : t('Token till din proxy', 'Token for your proxy');
    }
    return settings;
  }
  function saveGarminSettings(event) {
    event?.preventDefault();
    const proxyInput = garminEl('garminProxyUrl');
    const tokenInput = garminEl('garminAppToken');
    const rawUrl = proxyInput?.value.trim() || '';
    const typedToken = tokenInput?.value.trim() || '';
    if (tokenInput) tokenInput.value = ''; // rensa tokenfältet direkt, även vid fel
    let proxyUrl = '';
    try {
      const url = new URL(rawUrl);
      // Inga inloggningsuppgifter/query/fragment i adressen (kan läcka token).
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new Error('https');
      }
      proxyUrl = url.href.replace(/\/+$/, '');
    } catch {
      setGarminStatus(t('Ange en giltig HTTPS-adress till Garmin-proxyn.', 'Enter a valid HTTPS address for the Garmin proxy.'));
      proxyInput?.focus({ preventScroll: true });
      return false;
    }
    const existing = loadGarminSettings();
    // Sparad token återanvänds bara mot samma proxy – aldrig skickas till ny adress.
    const appToken = typedToken
      || (existing && existing.proxyUrl === proxyUrl ? existing.appToken : '');
    if (!appToken) {
      setGarminStatus(existing && existing.proxyUrl !== proxyUrl
        ? t('Ny proxyadress: ange app-token igen.', 'New proxy address: enter the app token again.')
        : t('Ange app-token för Garmin-proxyn.', 'Enter the app token for the Garmin proxy.'));
      tokenInput?.focus({ preventScroll: true });
      return false;
    }
    try {
      window.localStorage.setItem(GARMIN_SETTINGS_KEY, JSON.stringify({ proxyUrl, appToken }));
    } catch {
      setGarminStatus(t('Kunde inte spara Garmin-inställningarna på den här enheten.', 'Could not save Garmin settings on this device.'));
      return false;
    }
    if (existing?.proxyUrl !== proxyUrl || existing?.appToken !== appToken) garminHistoryGeneration++;
    if (proxyInput) proxyInput.value = proxyUrl;
    if (tokenInput) tokenInput.placeholder = t('Sparad token – skriv ny för att byta', 'Saved token – enter a new one to change it');
    setGarminStatus(t('Garmin-inställningarna sparades.', 'Garmin settings saved.'));
    return true;
  }
  async function refreshGarminOverview({ automatic = false } = {}) {
    if (garminRefreshing) return false;
    if (Date.now() < garminRateLimitedUntil) {
      if (!automatic) {
        setGarminStatus(t(`För många förfrågningar. Vänta ${waitText(garminRateLimitedUntil - Date.now())} och försök igen.`, `Too many requests. Wait ${waitText(garminRateLimitedUntil - Date.now())} and try again.`));
      }
      return false;
    }
    const settings = loadGarminSettings();
    if (!settings) {
      if (!automatic) setGarminStatus(t('Spara proxyadress och app-token först.', 'Save the proxy address and app token first.'));
      return false;
    }
    garminRefreshing = true;
    const historyGeneration = garminHistoryGeneration;
    const isCurrentGarminRequest = () => {
      const currentSettings = loadGarminSettings();
      return historyGeneration === garminHistoryGeneration && currentSettings?.proxyUrl === settings.proxyUrl
        && currentSettings.appToken === settings.appToken && profileFor(accountSession, guestMode) === DATA_PROFILE;
    };
    const refreshBtn = garminEl('garminRefresh');
    if (refreshBtn) refreshBtn.disabled = true;
    setGarminStatus(t('Hämtar Garmin-data…', 'Fetching Garmin data…'));
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeout = controller ? window.setTimeout(() => controller.abort(), 35000) : null;
    try {
      const response = await fetch(`${settings.proxyUrl}/overview`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${settings.appToken}`, Accept: 'application/json' },
        signal: controller?.signal,
      });
      if (!isCurrentGarminRequest()) return false;
      if (!response.ok) {
        // Serverns feltext visas aldrig (kan eka token) – bara fasta meddelanden.
        const messages = {
          401: t('Garmin-proxyn nekade app-token. Kontrollera token och försök igen.', 'The Garmin proxy rejected the app token. Check it and try again.'),
          403: t('Garmin-proxyn nekade åtkomst. Kontrollera inställningarna.', 'The Garmin proxy denied access. Check the settings.'),
          404: t('Garmin-proxyn hittades inte. Kontrollera proxyadressen.', 'The Garmin proxy was not found. Check the proxy address.'),
        };
        if (response.status === 429) {
          const waitMs = retryAfterMs(response, null) ?? 60 * 1000;
          garminRateLimitedUntil = Date.now() + waitMs;
          throw new Error(t(`För många förfrågningar till Garmin-proxyn. Vänta ${waitText(waitMs)} och försök igen.`, `Too many requests to the Garmin proxy. Wait ${waitText(waitMs)} and try again.`));
        }
        throw new Error(messages[response.status] || t(`Garmin-proxyn svarade med fel ${response.status}.`, `The Garmin proxy responded with error ${response.status}.`));
      }
      const data = await response.json();
      // A stale overview must never restore the latest cache, history or UI
      // after settings have been cleared/changed or a profile has switched.
      if (!isCurrentGarminRequest()) return false;
      if (!isPlainObject(data)) throw new Error(t('Garmin-proxyn returnerade ogiltig data.', 'The Garmin proxy returned invalid data.'));
      const fetchedAt = new Date();
      const cache = { fetchedAt: fetchedAt.toISOString(), data };
      try { window.localStorage.setItem(GARMIN_CACHE_KEY, JSON.stringify(cache)); } catch { /* render anyway */ }
      if (collectGarminHistory(data, fetchedAt) && currentView === 'analysis') renderPhase2Dashboard();
      if(currentView==='cardio') renderCardioUI();
      renderGarminOverview(cache);
      setGarminStatus(t('Garmin-data uppdaterades.', 'Garmin data updated.'));
      return true;
    } catch (error) {
      if (!isCurrentGarminRequest()) return false;
      const message = error?.name === 'AbortError'
        ? t('Garmin-proxyn svarade inte i tid. Försök igen.', 'The Garmin proxy did not respond in time. Try again.')
        : (error instanceof TypeError
          ? t('Kunde inte nå Garmin-proxyn. Kontrollera adressen och uppkopplingen.', 'Could not reach the Garmin proxy. Check the address and connection.')
          : error?.message || t('Kunde inte hämta Garmin-data.', 'Could not fetch Garmin data.'));
      setGarminStatus(message);
      return false;
    } finally {
      if (timeout) window.clearTimeout(timeout);
      garminRefreshing = false;
      if (refreshBtn) refreshBtn.disabled = false;
    }
  }
  function clearGarminSettings() {
    garminHistoryGeneration++;
    try {
      window.localStorage.removeItem(GARMIN_SETTINGS_KEY);
      window.localStorage.removeItem(GARMIN_CACHE_KEY);
      window.localStorage.removeItem(GARMIN_HISTORY_KEY);
    } catch { /* status below still reflects the UI reset */ }
    const proxyInput = garminEl('garminProxyUrl');
    const tokenInput = garminEl('garminAppToken');
    if (proxyInput) proxyInput.value = '';
    if (tokenInput) tokenInput.value = '';
    renderGarminOverview(null);
    setGarminStatus(t('Garmin-inställningar och sparad Garmin-data rensades.', 'Garmin settings and saved Garmin data cleared.'));
  }
  function maybeAutoRefreshGarmin() {
    const settings = loadGarminSettings();
    const cache = loadGarminCache();
    const fetchedAt = cache?.fetchedAt ? Date.parse(cache.fetchedAt) : NaN;
    const cachedStepGoal = garminNumber(cache?.data?.stepGoal ?? cache?.data?.dailyStepGoal ?? cache?.data?.stepsGoal);
    if (settings && (!cachedStepGoal || !Number.isFinite(fetchedAt) || Date.now() - fetchedAt > GARMIN_AUTO_REFRESH_MS)) {
      window.setTimeout(() => { refreshGarminOverview({ automatic: true }); }, 0);
    }
  }
  function openGarminView() {
    fillGarminSettings();
    const cache = loadGarminCache();
    renderGarminOverview(cache);
    if (cache) setGarminStatus(t('Visar sparad Garmin-data.', 'Showing saved Garmin data.'));
    else if (loadGarminSettings()) setGarminStatus(t('Garmin-proxy sparad. Tryck Uppdatera Garmin för att hämta data.', 'Garmin proxy saved. Tap Refresh Garmin to fetch data.'));
    maybeAutoRefreshGarmin();
  }
  function initGarminOverview() {
    const settings = fillGarminSettings();
    const cache = loadGarminCache();
    renderGarminOverview(cache);
    if (cache) setGarminStatus(t('Visar sparad Garmin-data.', 'Showing saved Garmin data.'));
    else if (settings) setGarminStatus(t('Garmin-proxy sparad. Tryck Uppdatera Garmin för att hämta data.', 'Garmin proxy saved. Tap Refresh Garmin to fetch data.'));
    garminEl('garminSaveSettings')?.addEventListener('click', saveGarminSettings);
    garminEl('garminRefresh')?.addEventListener('click', () => refreshGarminOverview());
    garminEl('garminClearSettings')?.addEventListener('click', clearGarminSettings);
    window.addEventListener('storage', event => {
      if (event.key === GARMIN_SETTINGS_KEY || event.key === null) garminHistoryGeneration++;
    });
  }
  initGarminOverview();

  // Konto + molnsynk (v99). Sessionen ligger separat i localStorage och ingår
  // aldrig i export eller synkad data; Garmin-inställningar/-cache synkas inte.
  const ACCOUNT_API = 'https://gymlogg-sync.jesperlaaksonen.workers.dev';
  // Ägarbindning och aktiv session definieras vid start (se lokala profiler).
  let accountBusy = false;
  let accountMaintenance = false;
  let resumeAccountSync = false;
  let accountSyncing = false;
  // Endast i minnet och knutet till aktuell session. Visa aldrig en
  // påhittad synktid eller en föregående användares synkstatus.
  const accountSyncResults = new WeakMap();
  function accountSyncResult(session = accountSession) {
    if (!session) return null;
    if (!accountSyncResults.has(session)) accountSyncResults.set(session, { lastSyncAt: 0, pending: false, confirmed: false });
    return accountSyncResults.get(session);
  }
  function updateAccountSyncState() {
    const status = accountEl('accountSyncState'), last = accountEl('accountLastSync');
    if (!status || !last) return;
    const session = accountSession, result = accountSyncResult(session);
    let text = t('Lokalt läge', "Local mode"), state = 'local';
    if (session?.token) {
      if (session.emailVerified === false) { text = t('E-post ej verifierad', "Email not verified"); state = 'waiting'; }
      else if (session.emailVerified !== true) { text = t('Kontrollerar konto', "Checking account"); state = 'waiting'; }
      else if (pendingBackupRestores(session).length) { text = t('Synk pausad', "Sync paused"); state = 'waiting'; }
      else if (accountSyncing) { text = t('Synkar…', "Syncing…"); state = 'waiting'; }
      else if (!navigator.onLine) { text = 'Offline'; state = 'waiting'; }
      else if (accountCooldownMs() > 0) { text = t('Synk pausad', "Sync paused"); state = 'waiting'; }
      else if (result?.pending) { text = t('Väntar på synk', "Waiting to sync"); state = 'waiting'; }
      else if (result?.confirmed) { text = t('Synkad', "Synced"); state = 'synced'; }
      else { text = t('Ej synkad', "Not synced"); state = 'waiting'; }
    }
    status.textContent = text;
    status.dataset.state = state;
    last.hidden = !result?.lastSyncAt;
    last.textContent = last.hidden ? '' : t('Senast synkad ', "Last synced ") + new Intl.DateTimeFormat(UI_LOCALE, {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(result.lastSyncAt));
  }
  let accountQueuedMode = null;
  let accountQueuedPrompt = false;
  let accountSuppressSync = false;
  let accountSyncTimer = null;
  let accountRateLimitedUntil = 0; // 429-cooldown (ms epoch), gäller auth + synk
  let accountRateLimitStreak = 0; // för backoff när Retry-After saknas
  let accountCooldownTimer = null;
  let accountExpiryTimer = null;
  let landingMode = 'start';
  let accountGateReady = false;
  let authOverlay = false;
  let accountSwitching = false;
  let passwordResetToken = '';
  let passwordResetBusy = false;
  let verificationToken = '';
  let verificationBusy = false;
  let verificationRetryUntil = 0;

  // Account backups: server snapshots only. Local, profile-scoped recovery
  // markers contain no backup data or credentials and prevent an uncertain
  // restore being undone by the existing automatic sync after a reload.
  const BACKUP_RESTORE_PREFIX=profileKey('gymlogg-backup-restore-pending-v1')+':';
  const BACKUP_PAGE_SIZE=20;
  let backupListState=null, backupListGeneration=0, backupRestoreState=null, backupRestoreBusy=false;
  const eligibleForBackups=session=>Boolean(session?.token&&session.emailVerified===true);
  const backupPendingMessage=()=>t('Synken är pausad eftersom återställningen inte kunde bekräftas på enheten. Tryck Synka nu för att kontrollera molndatan.','Sync is paused because the restore could not be confirmed on this device. Tap Sync now to check cloud data.');
  const backupLocalChangedMessage=()=>t('Datan på enheten är inte helt synkad. Exportera dina ändringar och synka på vanligt sätt innan du återställer.','This device is not fully synced. Export your changes and sync normally before restoring.');

  function pendingBackupRestores(session=accountSession) {
    if(!session)return [];
    try{
      const out=[];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(!key?.startsWith(BACKUP_RESTORE_PREFIX))continue;
        let marker;try{marker=JSON.parse(localStorage.getItem(key));}catch{continue;}
        if(isPlainObject(marker)&&ownerMatchesSession(marker,session))out.push({key,working:marker.working===true,startedAt:Number(marker.startedAt)||0});
      }
      return out;
    }catch{return [];}
  }
  function markBackupRestore(session,sourceRevision,baseRevision){
    const id=String(session?.userId||''),email=id?'':normalizeAccountEmail(session?.email);
    if(!id&&!email)return null;
    const key=BACKUP_RESTORE_PREFIX+uid();
    try{
      localStorage.setItem(key,JSON.stringify({id,email,sourceRevision,baseRevision,startedAt:Date.now(),working:true}));
      return key;
    }catch{return null;}
  }
  function markBackupUncertain(key){
    if(!key)return;
    try{const marker=JSON.parse(localStorage.getItem(key));if(isPlainObject(marker))localStorage.setItem(key,JSON.stringify({...marker,working:false}));}catch{}
  }
  function clearBackupMarker(key){if(key)try{localStorage.removeItem(key);}catch{}}
  function clearAccountBackupMarkers(session){for(const marker of pendingBackupRestores(session))clearBackupMarker(marker.key);}

  function backupLocalBlockReason(session,{allowPending=false}={}){
    if(!eligibleForBackups(session)||accountSession!==session)return t('Logga in med verifierad e-post först.','Log in with a verified email first.');
    if(metadataUnavailable)return t('Lokal data kunde inte läsas helt. Ladda om innan återställning.','Local data could not be fully read. Reload before restoring.');
    if(data.activeTemplateSession)return t('Spara eller avbryt ditt pågående pass innan återställning.','Save or cancel your active workout before restoring.');
    if(localDataOwnerMismatch(session))return t('Byt till rätt lokal profil innan återställning.','Switch to the correct local profile before restoring.');
    if(!allowPending&&(pendingBackupRestores(session).length||accountSyncResult(session).pending))return pendingBackupRestores(session).length?backupPendingMessage():backupLocalChangedMessage();
    return '';
  }
  function backupDataFingerprint(value){
    const normalized={...value};
    // IndexedDB getAll orders records by primary key, not by their insertion
    // order in the visible model. Stable record ids define equality here;
    // ordered nested arrays (sets, template exercise order) stay untouched.
    for(const key of ['exercises','workouts','templates','bodyWeights','trainingPhases','cardioEntries','cardioPlans']){
      if(Array.isArray(normalized[key]))normalized[key]=[...normalized[key]].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    }
    return canonicalSync(normalized);
  }
  function backupLocalFingerprint(){return backupDataFingerprint(syncPayload());}
  // A second tab or an interrupted write may have changed IndexedDB without
  // updating this tab's in-memory data. Be conservative before replacing it.
  async function checkBackupLocal(session,fingerprint,{allowPending=false}={}){
    const reason=backupLocalBlockReason(session,{allowPending});
    if(reason)throw new Error(reason);
    if(backupLocalFingerprint()!==fingerprint)throw new Error(backupLocalChangedMessage());
    let saved;
    try{
      if(usingIndexedDb&&db){
        const r=await readDatabase();
        saved=expandData(r.exercises,r.workouts,r.selectedExerciseId,r.templates,r.activeTemplateSession,r.bodyWeights,r.trainingPhases,r.cardioEntries,r.cardioPlans);
      }else{
        const raw=localStorage.getItem(STORAGE_KEY);
        saved=sanitizeData(raw?JSON.parse(raw):{exercises:[],workouts:[]});
      }
    }catch{throw new Error(t('Kunde inte kontrollera lokal lagring. Ingen lokal data skrevs över.','Could not check local storage. No local data was overwritten.'));}
    assertSessionCurrent(session);
    const after=backupLocalBlockReason(session,{allowPending});
    if(after||saved.activeTemplateSession||backupDataFingerprint(saved)!==fingerprint||backupLocalFingerprint()!==fingerprint)
      throw new Error(after||backupLocalChangedMessage());
  }
  async function readBackupCloud(session){
    const result=await accountFetch('/sync',{session});
    assertSessionCurrent(session);
    if(!isPlainObject(result)||!Object.hasOwn(result,'data')||!Number.isSafeInteger(result.revision)||result.revision<0||(result.data===null&&result.revision!==0))
      throw new Error(t('Molndatan kunde inte bekräftas.','Cloud data could not be confirmed.'));
    return {revision:result.revision,data:sanitizeData(result.data===null?{exercises:[],workouts:[]}:result.data)};
  }

  // Read-only, lazy listing. Accept only numeric revisions and dates; never
  // display raw server payloads or include backup contents in the DOM.
  function backupDay(value){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
    const parsed=new Date(value+'T00:00:00Z');
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:null;
  }
  function normalizeBackupItems(result){
    if(!isPlainObject(result)||!Number.isSafeInteger(result.currentRevision)||result.currentRevision<0||!Array.isArray(result.items))
      throw new Error('Invalid backup response');
    const byRevision=new Map();
    for(const entry of result.items){
      if(!isPlainObject(entry)||!Number.isSafeInteger(entry.revision)||entry.revision<1||entry.revision>result.currentRevision)continue;
      const date=typeof entry.updatedAt==='string'&&entry.updatedAt.length<=64?Date.parse(entry.updatedAt):NaN;
      const days=Array.isArray(entry.days)?entry.days.map(backupDay).filter(Boolean):[];
      if(!Number.isFinite(date)&&!days.length)continue;
      const prior=byRevision.get(entry.revision);
      byRevision.set(entry.revision,{revision:entry.revision,updatedMs:Math.max(Number.isFinite(date)?date:0,prior?.updatedMs||0),days:[...new Set([...(prior?.days||[]),...days])].sort().reverse()});
    }
    return {currentRevision:result.currentRevision,items:[...byRevision.values()].sort((a,b)=>b.revision-a.revision)};
  }
  function backupDateText(item){
    if(item.updatedMs>0)return new Intl.DateTimeFormat(UI_LOCALE,{dateStyle:'medium',timeStyle:'short'}).format(new Date(item.updatedMs));
    return item.days.length?formatDate(item.days[0]):'—';
  }
  function backupDayText(item){
    return item.days.length?formatDate(item.days[0])+(item.days.length>1?t(` · +${item.days.length-1} dagar`,` · +${item.days.length-1} days`):''):'';
  }
  function backupListMessage(message){const status=accountEl('accountBackupStatus');if(status)status.textContent=message||'';}
  function resetBackupList(){
    backupListGeneration++;backupListState=null;
    const list=accountEl('accountBackupList');if(list)list.replaceChildren();
    const pages=accountEl('accountBackupPages');if(pages)pages.hidden=true;
    backupListMessage('');
  }
  function closeBackupRestoreDialog(){
    const dialog=accountEl('accountRestoreDialog');
    if(dialog?.open)dialog.close();
    backupRestoreState=null;
    const input=accountEl('accountRestorePassword');if(input)input.value='';
    const understand=accountEl('accountRestoreUnderstand');if(understand)understand.checked=false;
  }
  function resetBackupSecurity(){
    closeBackupRestoreDialog();
    const details=accountEl('accountBackupDetails');if(details)details.open=false;
    resetBackupList();
  }
  function updateBackupControls(){
    const details=accountEl('accountBackupDetails');if(!details)return;
    const eligible=eligibleForBackups(accountSession);
    details.hidden=!eligible;
    if(!eligible||backupListState&&backupListState.session!==accountSession){resetBackupSecurity();return;}
    const blocked=accountBusy||accountSyncing||accountCooldownMs()>0||backupRestoreBusy;
    const listBlocked=blocked||backupListState?.loading;
    const restoreBlocked=listBlocked||pendingBackupRestores(accountSession).length>0;
    const refresh=accountEl('accountBackupRefresh');if(refresh)refresh.disabled=Boolean(listBlocked);
    for(const btn of details.querySelectorAll('[data-backup-revision]'))btn.disabled=Boolean(restoreBlocked);
    const previous=accountEl('accountBackupPrev'),next=accountEl('accountBackupNext');
    if(previous)previous.disabled=Boolean(listBlocked||!backupListState||backupListState.page===0);
    if(next)next.disabled=Boolean(listBlocked||!backupListState||(backupListState.page+1)*BACKUP_PAGE_SIZE>=backupListState.items.length);
    for(const id of ['accountRestoreConfirm','accountRestoreCancel','accountRestoreUnderstand','accountRestorePassword']){
      const el=accountEl(id);if(el)el.disabled=backupRestoreBusy;
    }
  }
  function renderBackupList(){
    const list=accountEl('accountBackupList'),pages=accountEl('accountBackupPages'),state=backupListState;
    if(!list||!pages||!state||state.session!==accountSession)return;
    list.replaceChildren();
    for(const item of state.items.slice(state.page*BACKUP_PAGE_SIZE,(state.page+1)*BACKUP_PAGE_SIZE)){
      const row=document.createElement('div');row.className='account-backup-row';
      const text=document.createElement('div'),date=document.createElement('strong'),meta=document.createElement('small');
      date.textContent=backupDateText(item);
      const revision=t(`Revision ${item.revision}`,`Revision ${item.revision}`);
      const days=backupDayText(item);meta.textContent=revision+(days?' · '+days:'');
      text.append(date,meta);row.append(text);
      if(item.revision===state.currentRevision){
        const current=document.createElement('span');current.className='account-backup-current';current.textContent=t('Nuvarande','Current');row.append(current);
      }else{
        const action=document.createElement('button');action.type='button';action.className='ghost btn-ghost';action.dataset.backupRevision=String(item.revision);
        action.textContent=t('Återställ','Restore');action.setAttribute('aria-label',t(`Återställ revision ${item.revision}`,`Restore revision ${item.revision}`));row.append(action);
      }
      list.append(row);
    }
    const count=Math.max(1,Math.ceil(state.items.length/BACKUP_PAGE_SIZE));pages.hidden=count<=1;
    accountEl('accountBackupPage').textContent=(state.page+1)+' / '+count;
    updateBackupControls();
  }
  async function refreshBackupList(notice=''){
    const session=accountSession,details=accountEl('accountBackupDetails');
    if(!eligibleForBackups(session)||!details?.open||backupRestoreBusy)return;
    if(accountBusy||accountSyncing||accountCooldownMs()>0){
      backupListMessage(t('Vänta tills synken är klar och uppdatera listan.','Wait for sync to finish and refresh the list.'));
      return;
    }
    const generation=++backupListGeneration;
    backupListState={session,loading:true,currentRevision:null,items:[],page:0};
    renderBackupList();backupListMessage(t('Hämtar säkerhetskopior…','Loading backups…'));
    try{
      const result=await accountFetch('/sync/backups',{session});
      if(generation!==backupListGeneration||accountSession!==session||!details.open||!eligibleForBackups(session))return;
      backupListState={session,loading:false,page:0,...normalizeBackupItems(result)};
      renderBackupList();
      backupListMessage(notice||(backupListState.items.length?'':t('Inga säkerhetskopior finns ännu.','No backups are available yet.')));
    }catch(error){
      if(generation!==backupListGeneration||accountSession!==session||!details.open)return;
      backupListState={session,loading:false,currentRevision:null,items:[],page:0};renderBackupList();
      backupListMessage(notice|| (error?.status===404?t('Säkerhetskopior är inte tillgängliga ännu.','Backups are not available yet.'):t('Kunde inte hämta säkerhetskopior. Försök igen.','Could not load backups. Try again.')));
    }
  }

  function openBackupRestore(sourceRevision){
    const state=backupListState,session=accountSession;
    if(!state||state.session!==session||state.loading||accountBusy||accountSyncing||accountCooldownMs()>0||backupRestoreBusy)return;
    const item=state.items.find(row=>row.revision===sourceRevision);
    if(!item||item.revision===state.currentRevision||!Number.isSafeInteger(state.currentRevision))return;
    const reason=backupLocalBlockReason(session);
    if(reason){backupListMessage(reason);return;}
    backupRestoreState={session,sourceRevision,baseRevision:state.currentRevision};
    accountEl('accountRestoreSource').textContent=backupDateText(item)+' · '+t(`Revision ${sourceRevision}`,`Revision ${sourceRevision}`);
    accountEl('accountRestoreStatus').textContent='';
    accountEl('accountRestorePassword').value='';
    accountEl('accountRestoreUnderstand').checked=false;
    accountEl('accountRestoreDialog').showModal();
    accountEl('accountRestoreHeading').focus({preventScroll:true});
  }
  async function restoreBackupConfirmed(event){
    event.preventDefault();
    const state=backupRestoreState,session=state?.session;
    let currentPassword=accountEl('accountRestorePassword').value;
    const confirmed=accountEl('accountRestoreUnderstand').checked;
    accountEl('accountRestorePassword').value='';accountEl('accountRestoreUnderstand').checked=false;
    const status=accountEl('accountRestoreStatus');
    if(!state||session!==accountSession||backupRestoreBusy)return;
    if(!currentPassword||currentPassword.length>256||!confirmed){status.textContent=t('Ange lösenordet och bekräfta återställningen.','Enter your password and confirm the restore.');return;}
    const reason=backupLocalBlockReason(session);
    if(reason){status.textContent=reason;return;}
    if(beginAccountMaintenance()!==session){status.textContent=t('Vänta tills kontot är ledigt och försök igen.','Wait for the account to become available and try again.');return;}
    backupRestoreBusy=true;resumeAccountSync=false;updateBackupControls();status.textContent=t('Kontrollerar synkstatus…','Checking sync status…');
    let marker=null, attempted=false, confirmedCloud=false, refreshNotice='';
    try{
      const fingerprint=backupLocalFingerprint();
      await checkBackupLocal(session,fingerprint);
      const before=await readBackupCloud(session);
      if(before.revision!==state.baseRevision){
        refreshNotice=t('Molndatan har ändrats. Kontrollera listan och välj kopia igen.','Cloud data has changed. Check the list and choose a backup again.');
        closeBackupRestoreDialog();return;
      }
      if(backupDataFingerprint(before.data)!==fingerprint)throw new Error(backupLocalChangedMessage());
      await checkBackupLocal(session,fingerprint);
      // Persist protection before the one potentially destructive POST.
      marker=markBackupRestore(session,state.sourceRevision,state.baseRevision);
      if(!marker)throw new Error(t('Kunde inte säkra lokal återställningsstatus. Ingen återställning gjordes.','Could not save local restore status. No restore was performed.'));
      accountSyncResult(session).confirmed=false;updateAccountSyncState();
      status.textContent=t('Återställer molndata…','Restoring cloud data…');
      attempted=true;
      const result=await accountFetch('/sync/restore',{method:'POST',body:{sourceRevision:state.sourceRevision,baseRevision:state.baseRevision,currentPassword,confirm:true,dataSchemaVersion:10},session});
      currentPassword='';
      assertSessionCurrent(session);
      if(result?.ok!==true||!Number.isSafeInteger(result.revision)||result.revision<=state.baseRevision)throw new Error('Unconfirmed restore response');
      confirmedCloud=true;
      const restored=await readBackupCloud(session);
      if(restored.revision!==result.revision)throw new Error('Cloud revision changed after restore');
      await checkBackupLocal(session,fingerprint,{allowPending:true});
      // Exact returned cloud revision, same session and still unchanged local
      // data. The password-confirmed dialog already authorized replacement.
      accountSyncResult(session).pending=false;
      await applyServerData(restored.data,restored.revision,session,false,true);
      assertSessionCurrent(session);
      clearBackupMarker(marker);marker=null;
      closeBackupRestoreDialog();
      refreshNotice=t('Säkerhetskopian är återställd i molnet och på den här enheten.','The backup has been restored in the cloud and on this device.');
      setAccountStatus(refreshNotice);
    }catch(error){
      if(marker&&attempted&&!confirmedCloud&&[400,401,403,404,409,413,429].includes(error?.status)){
        clearBackupMarker(marker);marker=null;
        if(error.status===409||error.status===404){
          closeBackupRestoreDialog();
          refreshNotice=t('Kopian eller molnrevisionen har ändrats. Välj en kopia från den nya listan.','The backup or cloud revision has changed. Choose a backup from the refreshed list.');
        }else if(accountSession===session){
          status.textContent=error.status===403?t('Kunde inte godkänna återställningen. Kontrollera lösenord och verifiering.','Could not authorize the restore. Check password and verification.'):t('Återställningen nekades. Ingen lokal data skrevs över.','Restore was rejected. No local data was overwritten.');
        }
      }else if(marker&&attempted){
        markBackupUncertain(marker);
        if(accountSession===session){
          closeBackupRestoreDialog();
          const msg=backupPendingMessage();
          backupListMessage(msg);setAccountStatus(msg);
        }
      }else if(accountSession===session){
        // Preflight failed: nothing was sent to the restore endpoint.
        status.textContent=error?.message||t('Återställningen kunde inte påbörjas. Lokal data finns kvar.','Restore could not be started. Local data is still available.');
      }
    }finally{
      currentPassword='';backupRestoreBusy=false;resumeAccountSync=false;finishAccountMaintenance();updateBackupControls();
      if(refreshNotice&&accountSession===session)refreshBackupList(refreshNotice);
    }
  }

  // A restore may have committed even if the request timed out or the
  // local save failed. Never blindly push local data in this state, even
  // after reloading. The manual Sync now action may explicitly download
  // the current cloud revision; Cancel always leaves both copies untouched.
  async function resolvePendingBackupSync(session){
    const markers=pendingBackupRestores(session);
    if(!markers.length)return false;
    if(markers.some(marker=>marker.working&&Date.now()-marker.startedAt<60000)){
      setAccountStatus(t('Återställningen kan fortfarande pågå. Vänta en minut och synka igen.','Restore may still be in progress. Wait a minute and sync again.'));return false;
    }
    const reason=backupLocalBlockReason(session,{allowPending:true});
    if(reason){setAccountStatus(reason);return false;}
    if(beginAccountMaintenance()!==session)return false;
    resumeAccountSync=false;
    try{
      const fingerprint=backupLocalFingerprint();
      await checkBackupLocal(session,fingerprint,{allowPending:true});
      const cloud=await readBackupCloud(session);
      await checkBackupLocal(session,fingerprint,{allowPending:true});
      if(backupDataFingerprint(cloud.data)!==fingerprint){
        if(!window.confirm(t('Molnets data kan ha ändrats. Vill du hämta molnets nuvarande träningsdata? Det ersätter den lokala träningsdatan, inklusive osynkade ändringar. Exportera först om du vill behålla dem. Avbryt lämnar båda kopior orörda.','Cloud data may have changed. Download the current cloud training data? This replaces local training data, including unsynced changes. Export first if you want to keep them. Cancel leaves both copies unchanged.'))){setAccountStatus(backupPendingMessage());return false;}
        await checkBackupLocal(session,fingerprint,{allowPending:true});
        accountSyncResult(session).pending=false;
        await applyServerData(cloud.data,cloud.revision,session,false,true);
      }else{
        accountSyncResult(session).pending=false;
        setAccountRevision(cloud.revision,session);
      }
      assertSessionCurrent(session);
      for(const marker of markers)clearBackupMarker(marker.key);
      setAccountStatus(t('Molnsynken har kontrollerats.','Cloud sync has been checked.'));
      return true;
    }catch{
      if(accountSession===session)setAccountStatus(backupPendingMessage());
      return false;
    }finally{resumeAccountSync=false;finishAccountMaintenance();}
  }

  function initBackupUI(){
    const details=accountEl('accountBackupDetails');if(!details)return;
    details.addEventListener('toggle',()=>{if(details.open&&eligibleForBackups(accountSession))refreshBackupList();else resetBackupList();});
    accountEl('accountBackupRefresh').addEventListener('click',()=>refreshBackupList());
    accountEl('accountBackupList').addEventListener('click',event=>{const btn=event.target.closest('[data-backup-revision]');if(btn&&!btn.disabled)openBackupRestore(Number(btn.dataset.backupRevision));});
    for(const [id,delta] of [['accountBackupPrev',-1],['accountBackupNext',1]]){
      accountEl(id).addEventListener('click',()=>{if(!backupListState||backupListState.loading)return;const next=backupListState.page+delta;if(next>=0&&next*BACKUP_PAGE_SIZE<backupListState.items.length){backupListState.page=next;renderBackupList();}});
    }
    accountEl('accountRestoreForm').addEventListener('submit',restoreBackupConfirmed);
    accountEl('accountRestoreCancel').addEventListener('click',()=>{if(!backupRestoreBusy)closeBackupRestoreDialog();});
    accountEl('accountRestoreDialog').addEventListener('cancel',event=>{if(backupRestoreBusy)event.preventDefault();else closeBackupRestoreDialog();});
    accountEl('accountRestoreDialog').addEventListener('close',()=>{accountEl('accountRestorePassword').value='';accountEl('accountRestoreUnderstand').checked=false;backupRestoreState=null;});
    updateBackupControls();
  }

  function setLandingPasswordVisible(visible) {
    const input = accountEl('accountPassword');
    if (input) input.type = visible ? 'text' : 'password';
    const eye = accountEl('landingEye');
    eye?.setAttribute('aria-label', visible ? t('Dölj lösenord', "Hide password") : t('Visa lösenord', "Show password"));
    eye?.setAttribute('aria-pressed', String(visible));
    const slash = accountEl('landingEyeSlash');
    if (slash) slash.style.display = visible ? '' : 'none';
  }

  function showLandingMode(mode, { focus = true, clearStatus = true } = {}) {
    landingMode = mode;
    const start = mode === 'start';
    const signup = mode === 'register';
    const reset = mode === 'reset';
    const verify = mode === 'verify';
    accountEl('landingIntro').hidden = !start;
    accountEl('landingAuth').hidden = start || reset || verify;
    accountEl('landingVerify').hidden = !verify;
    accountEl('landingReset').hidden = !reset;
    accountEl('landingBack').hidden = start;
    accountEl('accountForgotBtn').hidden = signup;
    accountEl('landingGuestHint').hidden = !start;
    clearPasswordField();
    if (clearStatus) {
      accountEl('landingAuthStatus').textContent = '';
      accountEl('landingIntroStatus').textContent = '';
    }
    if (start) {
      accountEl('accountEmail').value = '';
    } else if (!reset && !verify) {
      const heading = accountEl('landingAuthHeading');
      heading.textContent = signup ? t('Skapa konto', "Create account") : t('Välkommen tillbaka', "Welcome back");
      const dot = document.createElement('em');
      dot.textContent = '.';
      heading.appendChild(dot);
      accountEl('landingAuthDesc').textContent = signup
        ? t('Skapa ett gratis konto och synka dina pass mellan enheter.', "Create a free account and sync your workouts across devices.")
        : t('Logga in för att fortsätta där du slutade.', "Log in to pick up where you left off.");
      accountEl('accountPasswordHint').hidden = !signup;
      const password = accountEl('accountPassword');
      password.autocomplete = signup ? 'new-password' : 'current-password';
      if (signup) {
        password.minLength = 8;
        password.setAttribute('aria-describedby', 'accountPasswordHint');
      } else {
        password.removeAttribute('minlength');
        password.removeAttribute('aria-describedby');
      }
      accountEl('accountLoginBtn').textContent = signup ? t('Skapa konto', "Create account") : t('Logga in', "Log in");
      accountEl('landingQuestion').textContent = signup ? t('Har du redan ett konto?', "Already have an account?") : t('Ny på Gymlogg?', "New to Gymlogg?");
      accountEl('landingChange').textContent = signup ? t('Logga in', "Log in") : t('Skapa konto', "Create account");
    }
    if (focus) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      accountEl(start ? 'landingIntroHeading' : reset ? 'resetHeading' : verify ? 'verifyHeading' : 'landingAuthHeading')?.focus({ preventScroll: true });
    }
  }

  function renderAccountGate(loggedIn) {
    if (!accountGateReady) return;
    const locked = !(loggedIn || guestMode) || authOverlay || accountSwitching;
    const wasLocked = document.body.classList.contains('account-required');
    const landing = accountEl('accountLanding');
    const changed = landing.hidden === locked;
    document.body.classList.toggle('account-required', locked);
    landing.hidden = !locked;
    for (const el of document.querySelectorAll('body > .app-header, body > main.app-shell, body > #bottomNav')) {
      el.inert = locked;
      el.hidden = locked;
    }
    if (locked && !wasLocked) {
      if(quickLogDraftContext){persistQuickLogDraft();quickLogDraftContext=null;quickLogExerciseId=null;quickLogOnSaved=null;quickDraftStatus(null);}
      resetTemplateAuthoring();
      window.GymloggTemplateCardio?.clear();
      globalThis.GymloggCardio?.leave();
      globalThis.GymloggCardioPlans?.leave($('cardioPlansScreen'));
      globalThis.GymloggTrainingPhases?.leave($('trainingPhasesContent'));
      invalidateSetUndo();
      phaseCloseFilter(false);exerciseMarkerClose(false,true);
      weekTemplateEditorResume = null;
      closeTrainingDetail();
      closeTrainingDeleteDialog();
      document.querySelectorAll('.modal-backdrop').forEach(el => { el.hidden = true; });
      document.body.classList.remove('modal-open');
      hideToast();
      if (!authOverlay && !accountSwitching) {
        window.history.replaceState(null, '', '#/');
        showLandingMode('start');
      }
    }
    if (!locked && (wasLocked || changed)) {
      clearPasswordField();
      accountEl('accountEmail').value = '';
      accountEl('landingAuthStatus').textContent = '';
      accountEl('landingIntroStatus').textContent = '';
      handleRoute();
    }
  }

  function enterGuestMode() {
    if (accountBusy || accountSession?.token) return;
    if (!persistGuestMode(true)) {
      setAccountStatus(t('Det går inte att spara lokalt. Kontrollera webbläsarens lagringsinställningar.', "Cannot save locally. Check your browser storage settings."));
      return;
    }
    if (profileFor(null, true) !== DATA_PROFILE) {
      accountSwitching = true;
      window.location.reload();
      return;
    }
    guestMode = true;
    authOverlay = false;
    showLandingMode('start', { focus: false });
    renderAccount();
  }

  function openGuestAuth(mode) {
    if (!guestMode || accountBusy || accountSession?.token) return;
    authOverlay = true;
    renderAccount();
    showLandingMode(mode);
    if (DATA_PROFILE === 'guest' && (data.exercises.length || data.workouts.length || data.bodyWeights.length || data.templates.length || data.trainingPhases.length || data.cardioEntries.length || data.cardioPlans.length)) {
      setAccountStatus(t('Gästhistoriken sparas separat på den här enheten. Du kan exportera den under Konto om du vill flytta den till ett annat konto.', "Guest history is saved separately on this device. Export it under Account if you want to move it to another account."));
    }
  }

  function leaveLandingFlow() {
    if (accountBusy || passwordResetBusy || verificationBusy) return;
    if (landingMode === 'verify') { leaveVerificationFlow(); return; }
    if (landingMode === 'reset') {
      clearPasswordReset();
      window.history.replaceState(null, '', (guestMode || accountSession?.token) ? '#/account' : '#/');
      authOverlay = false;
      showLandingMode('login', { focus: false });
      renderAccount();
      return;
    }
    if (authOverlay && guestMode) {
      authOverlay = false;
      showLandingMode('start', { focus: false });
      renderAccount();
    } else {
      showLandingMode('start');
    }
  }

  function sessionExpiresAtMs(session = accountSession) {
    const ms = session?.expiresAt ? Date.parse(session.expiresAt) : NaN;
    return Number.isFinite(ms) ? ms : null;
  }

  function loadAccountSession() {
    try {
      const value = JSON.parse(window.localStorage.getItem(ACCOUNT_KEY) || 'null');
      if (isPlainObject(value) && typeof value.token === 'string' && value.token) {
        const expiresAt = typeof value.expiresAt === 'string'
          && Number.isFinite(Date.parse(value.expiresAt)) ? value.expiresAt : null;
        if (expiresAt && Date.parse(expiresAt) <= Date.now()) {
          window.localStorage.removeItem(ACCOUNT_KEY); // utgången session rensas direkt
          return null;
        }
        // Endast dessa fält – aldrig lösenord eller annat från lagringen.
        return {
          token: value.token,
          userId: value.userId === null || value.userId === undefined ? '' : String(value.userId),
          email: typeof value.email === 'string' ? value.email : '',
          emailVerified: typeof value.emailVerified === 'boolean' ? value.emailVerified : null,
          revision: Number.isFinite(value.revision) ? value.revision : null,
          expiresAt,
        };
      }
    } catch { /* trasig session ignoreras, lokal data påverkas inte */ }
    return null;
  }

  function saveAccountSession() {
    try {
      if (accountSession) {
        window.localStorage.setItem(ACCOUNT_KEY, JSON.stringify({
          token: accountSession.token,
          userId: accountSession.userId || '',
          email: accountSession.email || '',
          emailVerified: typeof accountSession.emailVerified === 'boolean' ? accountSession.emailVerified : null,
          revision: Number.isFinite(accountSession.revision) ? accountSession.revision : null,
          expiresAt: accountSession.expiresAt || null,
        }));
      } else window.localStorage.removeItem(ACCOUNT_KEY);
    } catch { /* sessionen lever kvar i minnet för den här körningen */ }
  }

  function normalizeAccountEmail(email) {
    return String(email || '').trim().toLowerCase();
  }

  function loadDataOwner() {
    try {
      const value = JSON.parse(window.localStorage.getItem(DATA_OWNER_KEY) || 'null');
      if (isPlainObject(value)) {
        const owner = {
          id: value.id === null || value.id === undefined ? '' : String(value.id),
          email: normalizeAccountEmail(value.email),
        };
        if (owner.id || owner.email) return owner;
      }
    } catch { /* trasig ägarbindning ignoreras */ }
    return null;
  }

  // Binder lokal data till sessionens konto. Bara om sessionen fortfarande
  // är den aktuella (race: ett kontobyte mitt i synk får inte binda om).
  function bindDataOwnerToSession(session = accountSession) {
    if (!session || accountSession !== session) return false;
    const id = session.userId ? String(session.userId) : '';
    const email = normalizeAccountEmail(session.email);
    if (!id && !email) return false;
    try {
      window.localStorage.setItem(DATA_OWNER_KEY, JSON.stringify({ id, email }));
      return true;
    } catch { return false; }
  }

  function ownerMatchesSession(owner, session = accountSession) {
    if (!owner || !session) return false;
    const sessionId = session.userId ? String(session.userId) : '';
    // Båda har id: id avgör (samma e-post men nytt konto = annan ägare).
    if (owner.id && sessionId) return owner.id === sessionId;
    const sessionEmail = normalizeAccountEmail(session.email);
    if (owner.email && sessionEmail) return owner.email === sessionEmail;
    return false; // går inte att verifiera samma ägare -> behandla som annan
  }

  // Sant när lokal data finns och tillhör ett annat konto än sessionen.
  // Tom lokal data är aldrig i fara och får hämtas/bindas om fritt.
  function localDataOwnerMismatch(session = accountSession) {
    const owner = loadDataOwner();
    return Boolean(owner && session?.token && !ownerMatchesSession(owner, session)
      && !isEmptySyncData(syncPayload()));
  }

  function ownerMismatchMessage(session = accountSession) {
    const owner = loadDataOwner();
    const ownerLabel = owner?.email || t('ett annat konto', "another account");
    const sessionLabel = normalizeAccountEmail(session?.email) || t('det inloggade kontot', "the signed-in account");
    return t(`Synk pausad: datan på den här enheten tillhör ${ownerLabel}, men du är inloggad som ${sessionLabel}. Ingenting har laddats upp eller skrivits över. Tryck på Synka för att välja vad som ska hända.`,
      `Sync paused: this device’s data belongs to ${ownerLabel}, but you are logged in as ${sessionLabel}. Nothing has been uploaded or overwritten. Tap Sync to choose what happens.`);
  }

  // Första kontot (ingen ägare ännu) med befintlig lokal data får ladda upp:
  // bind då datan till kontot. Matchande ägare uppgraderas med id/e-post.
  function claimLocalDataForSession(session = accountSession) {
    if (!session || accountSession !== session || metadataUnavailable) return;
    const owner = loadDataOwner();
    if (!owner) {
      if (!isEmptySyncData(syncPayload())) bindDataOwnerToSession(session);
    } else if (ownerMatchesSession(owner, session)) {
      bindDataOwnerToSession(session);
    }
  }

  function clearPasswordField() {
    const input = accountEl('accountPassword');
    if (input) input.value = '';
    setLandingPasswordVisible(false);
  }

  // Utgången/nekad session: rensa token + lösenordsfält + väntande synk.
  // Lokal träningsdata rörs aldrig.
  function clearAccountSession(message) {
    // Ägarbindningen (DATA_OWNER_KEY) rensas medvetet INTE: lokal data
    // behålls vid utloggning och ska fortfarande tillhöra samma konto.
    closeAccountSecurityForms();
    accountSession = null;
    guestMode = false;
    persistGuestMode(false);
    if (landingMode !== 'reset') authOverlay = false;
    saveAccountSession();
    clearPasswordField();
    window.clearTimeout(accountSyncTimer);
    window.clearTimeout(accountExpiryTimer);
    accountQueuedMode = null;
    accountQueuedPrompt = false;
    renderAccount(message);
  }

  function armSessionExpiryTimer() {
    window.clearTimeout(accountExpiryTimer);
    const expiresMs = sessionExpiresAtMs();
    if (!expiresMs) return; // äldre session utan expiresAt: serverns 401 avgör
    const delay = expiresMs - Date.now();
    if (delay <= 0) {
      clearAccountSession(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
      return;
    }
    // setTimeout klarar max ~24,8 dygn; vakna då och räkna om.
    accountExpiryTimer = window.setTimeout(armSessionExpiryTimer, Math.min(delay, 24 * 60 * 60 * 1000));
  }

  function accountCooldownMs() {
    return Math.max(0, accountRateLimitedUntil - Date.now());
  }

  function armCooldownTimer() {
    window.clearTimeout(accountCooldownTimer);
    const waitMs = accountCooldownMs();
    if (!waitMs) return;
    accountCooldownTimer = window.setTimeout(() => renderAccount(), waitMs + 50);
  }

  function accountEl(id) { return $(id); }

  function setAccountStatus(message) {
    const status = accountEl('accountStatus');
    if (!status) return;
    // Visa aldrig token/lösenord i status, även om ett fel skulle innehålla dem.
    let text = String(message || '');
    for (const secret of [accountSession?.token, passwordResetToken, verificationToken, accountEl('accountPassword')?.value, accountEl('resetPassword')?.value, accountEl('resetPasswordConfirm')?.value]) {
      if (secret && secret.length >= 4) text = text.split(secret).join('•••');
    }
    status.textContent = text;
    // Synkmeddelanden hör till synkkortet; säkerhetsåtgärder får återkoppling
    // nära sina knappar även när användaren scrollat ned.
    const securityVisible = accountSession?.token && (accountMaintenance || accountEl('accountPasswordDetails')?.open);
    const feedback = accountEl(securityVisible ? 'accountSecurityFeedback' : 'accountSyncFeedback');
    if (feedback && status.parentElement !== feedback) feedback.appendChild(status);
    if (!accountSession?.token && !(!authOverlay && guestMode)) {
      const target = accountEl(landingMode === 'start' ? 'landingIntroStatus' : 'landingAuthStatus');
      if (target) target.textContent = text;
    }
  }

  function renderAccount(message) {
    const loggedIn = Boolean(accountSession?.token);
    const pending = loggedIn && accountSession.emailVerified === false;
    renderAccountGate(loggedIn);
    accountEl('verificationBanner').hidden = !pending;
    accountEl('verificationResendBtn').disabled = verificationBusy || Date.now()<verificationRetryUntil;
    accountEl('verificationCheckBtn').disabled = verificationBusy || accountSyncing;
    if (!pending) accountEl('verificationStatus').textContent = '';
    const guestPanel = accountEl('accountGuestPanel');
    if (guestPanel) guestPanel.hidden = loggedIn;
    const note = accountEl('accountNote');
    if (note) note.textContent = loggedIn ? (pending ? t('Bekräfta din e-postadress för att aktivera molnsynk.', "Verify your email address to enable cloud sync.") : t('Din träningsdata synkas mellan dina enheter när du är online.', "Your training data syncs across your devices when you are online.")) : t('Du använder Gymlogg gratis. Dina pass sparas lokalt på den här enheten.', "You are using Gymlogg for free. Your workouts are saved locally on this device.");
    const badge = accountEl('accountBadge');
    if (badge) {
      badge.textContent = loggedIn ? (accountSession.emailVerified === true ? t('✓ Verifierad e-post', "✓ Verified email") : pending ? t('E-post ej verifierad', "Email not verified") : t('Verifieringsstatus kontrolleras', "Checking verification status")) : '';
      badge.dataset.state = loggedIn && accountSession.emailVerified === true ? 'verified' : 'unknown';
    }
    for (const id of ['accountSyncBtn', 'accountExportAllBtn', 'accountSecurityPanel']) {
      const control = accountEl(id);
      if (control) control.hidden = !loggedIn;
    }
    const showPass = accountEl('accountShowHomePass');
    if (showPass) showPass.setAttribute('aria-checked', String(showHomePass()));
    updateAccountSyncState();
    if (els.accountNavBtn) els.accountNavBtn.title = loggedIn ? t('Konto och inställningar', "Account and settings") : t('Gratis · Konto och inställningar', "Free · Account and settings");
    const form = accountEl('accountForm');
    const panel = accountEl('accountLoggedIn');
    const userEmail = accountEl('accountUserEmail');
    if (form) form.hidden = loggedIn;
    if (panel) panel.hidden = !loggedIn;
    if (userEmail) userEmail.textContent = loggedIn ? (accountSession.email || '') : '';
    const coolingDown = accountCooldownMs() > 0;
    for (const id of ['accountLoginBtn', 'accountSyncBtn', 'accountForgotBtn']) {
      const btn = accountEl(id);
      if (btn) btn.disabled = accountBusy || accountSyncing || coolingDown || (id==='accountSyncBtn' && pending);
    }
    for (const id of ['landingCreate', 'landingLogin', 'landingGuest', 'landingBack', 'landingChange', 'accountGuestLogin', 'accountGuestCreate']) {
      const btn = accountEl(id);
      if (btn) btn.disabled = accountBusy;
    }
    const logoutBtn = accountEl('accountLogoutBtn');
    if (logoutBtn) logoutBtn.disabled = accountBusy; // utloggning lokalt alltid möjlig
    for (const id of ['accountChangePasswordBtn','accountDeleteBtn','accountExportAllBtn','accountDeleteConfirm']) {
      const btn = accountEl(id);
      if (btn) btn.disabled = accountBusy || accountSyncing || coolingDown;
    }
    const cancelDelete = accountEl('accountDeleteCancel');
    if (cancelDelete) cancelDelete.disabled = accountMaintenance;
    updateBackupControls();
    if (message !== undefined) setAccountStatus(message);
  }

  function accountErrorMessage(payload, status) {
    const raw = payload?.error ?? payload?.message;
    const text = typeof raw === 'string' ? raw : (isPlainObject(raw) ? (raw.message || raw.code) : '');
    const known = {
      invalid_email: t('Ange en giltig e-postadress.', "Enter a valid email address."),
      password_too_short: t('Lösenordet måste vara minst 8 tecken.', "The password must contain at least 8 characters."),
      email_taken: t('Om kontot redan finns kan du logga in eller återställa lösenordet.', "If the account already exists, you can log in or reset your password."),
      email_not_verified: t('Bekräfta din e-postadress innan molnsynk. Lokal data finns kvar.', "Verify your email address before cloud syncing. Local data is still available."),
      invalid_credentials: t('Fel e-post eller lösenord.', "Incorrect email or password."),
      unauthorized: t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."),
      payload_too_large: t('Datan är för stor för att synka.', "The data is too large to sync."),
      revision_conflict: t('Datan har ändrats på en annan enhet.', "The data has changed on another device."),
      session_expired: t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."),
      rate_limited: t('För många försök. Vänta en stund och försök igen.', "Too many attempts. Wait a moment and try again."),
      too_many_requests: t('För många försök. Vänta en stund och försök igen.', "Too many attempts. Wait a moment and try again."),
      invalid_password: t('Fel e-post eller lösenord.', "Incorrect email or password."),
      invalid_current_password: t('Fel nuvarande lösenord.', "Incorrect current password."),
      credentials_changed: t('Kontot ändrades under tiden. Försök igen.', "The account changed in the meantime. Try again."),
      weak_password: t('Lösenordet måste vara minst 8 tecken.', "The password must contain at least 8 characters."),
    };
    // Serverns feltext visas aldrig ordagrant (kan eka lösenord/token).
    if (text && known[text]) return known[text];
    if (status === 401) return t('Fel e-post eller lösenord, eller sessionen har gått ut.', "Incorrect email or password, or your session has expired.");
    if (status === 409) return t('Det finns redan ett konto med den e-postadressen, eller datan har ändrats på en annan enhet.', "An account with that email address already exists, or the data has changed on another device.");
    if (status === 429) return t('För många försök. Vänta en stund och försök igen.', "Too many attempts. Wait a moment and try again.");
    return t(`Servern svarade med fel ${status}. Försök igen.`, `The server returned error ${status}. Try again.`);
  }

  // session: den session anropet hör till. Token tas från den (aldrig från
  // en nyare session som hunnit loggas in), och 401 rensar bara om den
  // fortfarande är aktuell.
  async function accountFetch(path, { method = 'GET', body = null, auth = true, session = accountSession, separateRateLimit = false } = {}) {
    // Skicka aldrig en utgången token; behandla som 401 direkt.
    if (auth && session?.token) {
      const expiresMs = sessionExpiresAtMs(session);
      if (expiresMs && expiresMs <= Date.now()) {
        if (accountSession === session) {
          clearAccountSession(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
        }
        const error = new Error(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
        error.status = 401;
        throw error;
      }
    }
    const sentToken = auth ? session?.token : null;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 15000) : null;
    try {
      const headers = { Accept: 'application/json' };
      if (body !== null) headers['Content-Type'] = 'application/json';
      if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
      const response = await fetch(`${ACCOUNT_API}${path}`, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller?.signal,
      });
      const text = await response.text().catch(() => '');
      let payload = null;
      if (text) { try { payload = JSON.parse(text); } catch { payload = null; } }
      if (!response.ok) {
        let message = accountErrorMessage(payload, response.status);
        const error = new Error(message);
        error.status = response.status;
        // Ingen payload på felet: den kan innehålla känsliga fält och ska
        // aldrig kunna loggas/visas vidare.
        if (response.status === 429) {
          accountRateLimitStreak += 1;
          const backoffMs = Math.min(30 * 1000 * 2 ** (accountRateLimitStreak - 1), 5 * 60 * 1000);
          const waitMs = retryAfterMs(response, payload) ?? backoffMs;
          accountRateLimitedUntil = Math.max(accountRateLimitedUntil, Date.now() + waitMs);
          armCooldownTimer();
          error.retryAfterMs = accountCooldownMs();
          message = t(`För många försök. Vänta ${waitText(error.retryAfterMs)} och försök igen.`, `Too many attempts. Wait ${waitText(error.retryAfterMs)} and try again.`);
          error.message = message;
        }
        if (response.status === 401 && auth && sentToken
            && accountSession === session && accountSession?.token === sentToken) {
          // Sessionen nekades/utgått. Rensa direkt (men inte en nyare
          // session som hunnit loggas in under tiden).
          clearAccountSession(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
        }
        throw error;
      }
      accountRateLimitStreak = 0;
      return payload;
    } catch (error) {
      if (error?.name === 'AbortError') throw new Error(t('Servern svarade inte i tid. Kontrollera uppkopplingen och försök igen.', "The server did not respond in time. Check your connection and try again."));
      if (error instanceof TypeError) throw new Error(t('Kunde inte nå servern. Kontrollera uppkopplingen och försök igen.', "Could not reach the server. Check your connection and try again."));
      throw error;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  function extractAccount(payload, fallbackEmail = '') {
    const token = payload?.token || payload?.accessToken || payload?.sessionToken
      || payload?.session?.token || payload?.auth?.token || '';
    const email = payload?.user?.email || payload?.email || payload?.account?.email || fallbackEmail;
    const rawId = payload?.user?.id ?? payload?.userId ?? payload?.account?.id ?? payload?.id;
    const rawExpiry = payload?.expiresAt || payload?.session?.expiresAt || payload?.auth?.expiresAt;
    const expiresAt = typeof rawExpiry === 'string' && Number.isFinite(Date.parse(rawExpiry))
      ? rawExpiry : null;
    return {
      token: typeof token === 'string' ? token : '',
      userId: rawId === null || rawId === undefined ? '' : String(rawId),
      email: String(email || ''), expiresAt,
      emailVerified: typeof payload?.user?.emailVerified === 'boolean' ? payload.user.emailVerified : null,
    };
  }

  // Endast träningsdata synkas — aldrig Garmin, session, token eller lösenord.
  // sanitizeData är en whitelist: okända/nästlade fält (t.ex. token i en
  // importerad fil) följer aldrig med till molnet.
  function syncPayload() {
    const payload = sanitizeData({
      exercises: data.exercises || [],
      workouts: data.workouts || [],
      templates: data.templates || [],
      activeTemplateSession: null, // utkast är enhetslokala tills passet sparas
      selectedExerciseId: data.selectedExerciseId || null,
      bodyWeights: data.bodyWeights || [],
      trainingPhases: data.trainingPhases || [], cardioEntries: data.cardioEntries || [], cardioPlans:data.cardioPlans || [],
    });
    // Server currently accepts only the original template schema, so targets stay local.
    for (const template of payload.templates) delete template.setCounts;
    return payload;
  }

  function isEmptySyncData(value) {
    if (!isPlainObject(value)) return true;
    return !(value.exercises?.length || value.workouts?.length || value.templates?.length
      || value.bodyWeights?.length || value.trainingPhases?.length || value.cardioEntries?.length || value.cardioPlans?.length || value.activeTemplateSession);
  }

  function canonicalSync(value) {
    const clone = { ...value };
    delete clone.selectedExerciseId; // val per enhet ska inte skapa konflikt
    delete clone.activeTemplateSession; // utkast är lokala, även gamla synkade sessioner
    clone.templates = (clone.templates || []).map(({setCounts, ...template}) => template);
    const sort = (v) => {
      if (Array.isArray(v)) return v.map(sort);
      if (isPlainObject(v)) {
        return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])]));
      }
      return v;
    };
    return JSON.stringify(sort(clone));
  }

  function parseServerSync(payload) {
    let serverData = isPlainObject(payload) && 'data' in payload ? payload.data : payload;
    if (typeof serverData === 'string') {
      try { serverData = JSON.parse(serverData); } catch { serverData = null; }
    }
    const revisionRaw = payload?.revision ?? payload?.rev ?? payload?.version
      ?? payload?.data?.revision;
    return {
      data: isPlainObject(serverData) ? serverData : null,
      revision: Number.isFinite(Number(revisionRaw)) && revisionRaw !== null && revisionRaw !== undefined
        ? Number(revisionRaw) : null,
    };
  }

  // Revision sätts bara på den session synken hörde till — aldrig på en
  // annan session som hunnit loggas in under tiden (race vid kontobyte).
  function setAccountRevision(revision, session = accountSession) {
    if (!session || accountSession !== session || !Number.isFinite(revision)) return;
    session.revision = revision;
    const result = accountSyncResult(session);
    result.lastSyncAt = Date.now();
    result.confirmed = !result.pending;
    saveAccountSession();
  }

  function assertSessionCurrent(session) {
    if (!session || accountSession !== session) {
      const error = new Error(t('Kontot byttes under synkningen. Ingenting skrevs över.', "The account changed during sync. Nothing was overwritten."));
      error.sessionChanged = true;
      throw error;
    }
  }

  // ownerApproved: användaren har uttryckligen valt att ersätta lokal data
  // trots att den tillhör ett annat konto (se resolveOwnerMismatch).
  async function applyServerData(serverData, revision, session = accountSession, ownerApproved = false, allowPendingRestore = false) {
    assertSessionCurrent(session);
    if(!allowPendingRestore&&pendingBackupRestores(session).length)throw new Error(backupPendingMessage());
    if (!ownerApproved && localDataOwnerMismatch(session)) {
      throw new Error(ownerMismatchMessage(session));
    }
    const sanitized = sanitizeData(serverData); // kastar vid ogiltig data -> lokal data orörd
    const previousData = snapshotData();
    sanitized.activeTemplateSession = null;
    // Keep this profile's set targets across a cloud refresh, never across owner changes.
    if (!ownerApproved) {
      const localTemplates = new Map(previousData.templates.map(item => [item.id, item]));
      for (const template of sanitized.templates) {
        const previous = localTemplates.get(template.id);
        if (previous) template.setCounts = templateSetCounts(previous.setCounts, template.exerciseIds);
      }
    }
    if (previousData.activeTemplateSession && !ownerApproved) {
      const before = previousData.activeTemplateSession;
      const localIds = new Set([...sanitized.exercises, ...(before.draftExercises || [])].map(item => item.id));
      const compatible = sanitized.templates.some(item => item.id === before.templateId)
        && [...(before.exerciseIds || []), ...(before.draftWorkouts || []).map(item => item.exerciseId)].every(id => localIds.has(id));
      if (!compatible) throw new Error(t('Spara eller avbryt ditt pågående pass innan molndatan hämtas.', "Save or cancel your active workout before downloading cloud data."));
      sanitized.activeTemplateSession = before;
    }
    const previousHistoryExpanded = historyExpanded;
    const previousHistoryVisibleCount = historyVisibleCount;
    let saved = false;
    accountSuppressSync = true;
    try {
      data = sanitized;
      historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
      try { saved = await saveData(); } catch { saved = false; }
      if (!saved) {
        // Lokal save misslyckades: molndatan får inte stanna i minnet
        // (nästa render/save skulle annars visa/spara den som om den
        // gällde, och revisionen sätts inte). Återställ gamla data.
        data = previousData;
        historyExpanded = previousHistoryExpanded;
        historyVisibleCount = previousHistoryVisibleCount;
      }
    } finally {
      accountSuppressSync = false;
    }
    if (!saved) {
      render();
      prefillSetsForSelected();
      const message = t('Molndatan kunde inte sparas lokalt. Lokal data finns kvar.', "Cloud data could not be saved locally. Local data is still available.");
      setAccountStatus(message);
      throw new Error(message);
    }
    // Datan på enheten är nu kontots data: bind ägaren och sätt revisionen,
    // men bara om samma session fortfarande är aktuell.
    if (accountSession === session) {
      bindDataOwnerToSession(session);
      setAccountRevision(revision, session);
    }
    render();
    prefillSetsForSelected();
  }

  function confirmCloudOrLocal() {
    return window.confirm(t(
      'Molnet och den här enheten har olika data.\n\n'
      + 'OK = använd molnets data (ersätter datan på den här enheten)\n'
      + 'Avbryt = använd den här enhetens data (ersätter molnets data)',
      'The cloud and this device contain different data.\n\n'
      + 'OK = use cloud data (replaces data on this device)\n'
      + 'Cancel = use this device’s data (replaces cloud data)'));
  }

  async function putLocalData(baseRevision, allowConflict = true, session = accountSession, ownerApproved = false) {
    // Kontrollera direkt före uppladdning: aldrig automatisk upload av
    // ett annat kontos lokala data, och aldrig med en ny sessions token.
    assertSessionCurrent(session);
    // A restore marker created by another tab while this sync was already in
    // flight must also stop the outgoing write/automatic conflict fallback.
    if(pendingBackupRestores(session).length)throw new Error(backupPendingMessage());
    if (!ownerApproved && localDataOwnerMismatch(session)) {
      throw new Error(ownerMismatchMessage(session));
    }
    try {
      const payload = await accountFetch('/sync', {
        method: 'PUT',
        body: { data: syncPayload(), baseRevision, dataSchemaVersion: 10 },
        session,
      });
      let { revision } = parseServerSync(payload);
      if (!Number.isFinite(revision)) {
        const fresh = parseServerSync(await accountFetch('/sync', { session }));
        revision = fresh.revision;
      }
      if (accountSession === session) {
        bindDataOwnerToSession(session);
        setAccountRevision(revision, session);
        setAccountStatus(t('Synkad med molnet.', "Synced with the cloud."));
      }
      return true;
    } catch (error) {
      if (error?.status === 409 && allowConflict && accountSession === session) {
        return resolveSyncConflict(session);
      }
      throw error;
    }
  }

  // Older clients may omit weight steps or execution markers when rewriting
  // their local DB. Rehydrate only absent fields for stable exercise IDs,
  // never replace an explicit number/null, an explicit [] or other local data.
  function missingExerciseMetadata(local, cloud) {
    const cloudById = new Map((cloud.exercises||[]).map(exercise=>[exercise.id,exercise]));
    const missing = new Map();
    for (const exercise of local.exercises||[]) {
      const remote=cloudById.get(exercise.id);
      if (!remote) continue;
      const expected=normalizeWeightStep(remote.weightStepKg), markers=normalizeExecutionMarkers(remote.executionMarkers);
      const patch={};
      if (exercise.weightStepKg===undefined && expected!==undefined) patch.weightStepKg=expected;
      if (exercise.executionMarkers===undefined && markers!==undefined) patch.executionMarkers=markers;
      if (Object.keys(patch).length) missing.set(exercise.id,patch);
    }
    return missing;
  }

  // Stable workout identity, never an exercise/date match. In older client
  // snapshots, missing optional workout metadata is an omission; false is
  // a deliberate clear. Ambiguous duplicated IDs are not hydrated.
  function missingWorkoutMetadata(local,cloud) {
    const key=workout=>validRecordId(workout?.id)&&validRecordId(workout?.exerciseId)
      ?JSON.stringify([workout.id,workout.exerciseId]):null;
    const unique=rows=>{
      const byId=new Map();
      for(const row of rows||[]){const id=key(row);if(id!==null)byId.set(id,byId.has(id)?null:row);}
      return byId;
    };
    const remoteById=unique(cloud.workouts),localById=unique(local.workouts),missing=new Map();
    for(const [id,workout] of localById){
      if(!workout||normalizeIncreaseWeightNext(workout.increaseWeightNext)!==undefined)continue;
      const value=normalizeIncreaseWeightNext(remoteById.get(id)?.increaseWeightNext);
      if(value!==undefined)missing.set(workout,value);
    }
    return missing;
  }

  function equalWithMissingTrainingMetadata(local, cloud) {
    const missing=missingExerciseMetadata(local,cloud),workouts=missingWorkoutMetadata(local,cloud);
    if (!missing.size&&!workouts.size) return false;
    const hydrated={...local,exercises:local.exercises.map(exercise=>
      missing.has(exercise.id)?{...exercise,...missing.get(exercise.id)}:exercise),
      workouts:local.workouts.map(workout=>workouts.has(workout)?{...workout,increaseWeightNext:workouts.get(workout)}:workout)};
    return canonicalSync(hydrated)===canonicalSync(cloud);
  }

  async function hydrateMissingTrainingMetadata(cloud, session) {
    assertSessionCurrent(session);
    if (pendingBackupRestores(session).length) throw new Error(backupPendingMessage());
    if (localDataOwnerMismatch(session)) throw new Error(ownerMismatchMessage(session));
    const missing=missingExerciseMetadata(data,cloud), missingWorkouts=missingWorkoutMetadata(data,cloud);
    if (!missing.size&&!missingWorkouts.size) return;
    if (pendingLocalWrites) throw new Error(t('Vänta tills lokal sparning är klar och synka igen.', 'Wait for local saving to finish and sync again.'));
    const model=data;
    const changed=model.exercises.filter(exercise=>missing.has(exercise.id));
    const markerRepair=Array.from(missing.values()).some(patch=>Object.hasOwn(patch,'executionMarkers'));
    for (const exercise of changed) Object.assign(exercise,missing.get(exercise.id));
    for (const [workout,value] of missingWorkouts) workout.increaseWeightNext=value;
    // Persist the narrow change without scheduling an upload. A failed
    // transaction must not upload the rest of the snapshot or advance revision.
    if (!await saveData({sync:false,requireMarkerSnapshot:markerRepair||missingWorkouts.size>0})) {
      if (data===model) {
        for (const exercise of changed) {
          if (!model.exercises.includes(exercise)) continue;
          for(const [key,value] of Object.entries(missing.get(exercise.id))) {
            if (exercise[key]===value) delete exercise[key];
          }
        }
        for(const [workout,value] of missingWorkouts){
          if(model.workouts.includes(workout)&&workout.increaseWeightNext===value)delete workout.increaseWeightNext;
        }
      }
      throw new Error(missingWorkouts.size
        ? t('Viktpåminnelserna kunde inte sparas lokalt. Synka igen.', 'Weight reminders could not be saved locally. Sync again.')
        : markerRepair
        ? t('Förändringarna kunde inte sparas lokalt. Synka igen.', 'Execution changes could not be saved locally. Sync again.')
        : t('Viktstegen kunde inte sparas lokalt. Synka igen.', 'Weight steps could not be saved locally. Sync again.'));
    }
    assertSessionCurrent(session);
    if (model!==data) throw new Error(t('Lokal data ändrades under synkningen. Synka igen.', 'Local data changed during sync. Sync again.'));
    // Re-label existing controls without replacing in-progress set inputs.
    renumberSets(els.setsContainer);
    renumberSets(els.quickLogSets);
    renumberSets(els.editWorkoutSets);
    if (exerciseLogPanel) renumberSets(exerciseLogRefs().sets);
    if (markerRepair) {
      // Only analysis output is affected. Refresh the active analysis
      // surface without reinitializing logging forms, dialogs or drafts.
      if (currentView==='exercise') renderProgression();
      else if (currentView==='overview') renderHomeLatestProgress();
      else if (currentView==='analysis') renderPhase2Dashboard();
      else if (currentView==='analysisDetail') renderAnalysisDetailPage();
      else if (currentView==='periodCompare') renderPeriodComparePage();
    }
  }
  // 409 / olika data: användaren väljer alltid själv, inget skrivs över tyst.
  async function resolveSyncConflict(session = accountSession) {
    const server = parseServerSync(await accountFetch('/sync', { session }));
    assertSessionCurrent(session);
    if(pendingBackupRestores(session).length)throw new Error(backupPendingMessage());
    if (!server.data || isEmptySyncData(server.data)) {
      return putLocalData(server.revision ?? 0, false, session);
    }
    const serverSanitized = sanitizeData(server.data);
    if (equalWithMissingTrainingMetadata(syncPayload(),serverSanitized)) {
      await hydrateMissingTrainingMetadata(serverSanitized,session);
    }
    if (canonicalSync(serverSanitized) === canonicalSync(syncPayload())) {
      bindDataOwnerToSession(session);
      setAccountRevision(server.revision, session);
      setAccountStatus(t('Synkad med molnet.', "Synced with the cloud."));
      return true;
    }
    if (confirmCloudOrLocal()) {
      assertSessionCurrent(session);
      await applyServerData(serverSanitized, server.revision, session);
      setAccountStatus(t('Molnets data hämtades till den här enheten.', "Cloud data was downloaded to this device."));
    } else {
      assertSessionCurrent(session);
      await hydrateMissingTrainingMetadata(serverSanitized,session);
      await putLocalData(server.revision ?? 0, false, session);
      setAccountStatus(t('Den här enhetens data sparades till molnet.', "This device’s data was saved to the cloud."));
    }
    return true;
  }

  // Lokal data tillhör ett annat konto än det inloggade. Varnar tydligt och
  // kräver ett uttryckligt val innan något laddas upp eller skrivs över.
  // Avbryt = synka ingenting (både lokal data och molnet lämnas orörda).
  async function resolveOwnerMismatch(session) {
    const owner = loadDataOwner();
    const ownerLabel = owner?.email || t('ett annat konto', "another account");
    const sessionLabel = normalizeAccountEmail(session.email) || t('det inloggade kontot', "the signed-in account");
    const server = parseServerSync(await accountFetch('/sync', { session }));
    assertSessionCurrent(session);
    if(pendingBackupRestores(session).length)throw new Error(backupPendingMessage());
    const cloudEmpty = !server.data || isEmptySyncData(server.data);
    const proceed = window.confirm(t(
      'VARNING: datan på den här enheten tillhör ' + ownerLabel
      + ', men du är inloggad som ' + sessionLabel + '.\n\n'
      + 'Ingenting har laddats upp till ' + sessionLabel
      + ' och ingenting har skrivits över.\n\n'
      + 'OK = välj vad som ska hända\n'
      + 'Avbryt = synka ingenting (rekommenderas om du loggat in på fel konto)',
      `WARNING: this device’s data belongs to ${ownerLabel}, but you are logged in as ${sessionLabel}.\n\nNothing has been uploaded to ${sessionLabel} and nothing has been overwritten.\n\nOK = choose what happens\nCancel = do not sync (recommended if you logged into the wrong account)`));
    if (!proceed) {
      setAccountStatus(ownerMismatchMessage(session));
      return false;
    }
    assertSessionCurrent(session);
    const useCloud = window.confirm(t(
      'Välj för kontot ' + sessionLabel + ':\n\n'
      + 'OK = hämta molnets data för ' + sessionLabel
      + (cloudEmpty ? ' (molnet är tomt, så datan på enheten raderas)' : '')
      + ' och ERSÄTT datan på den här enheten som tillhör ' + ownerLabel + '.\n\n'
      + 'Avbryt = ladda upp datan på den här enheten (tillhör ' + ownerLabel
      + ') till ' + sessionLabel + ' och ERSÄTT molnets data där.',
      `Choose for account ${sessionLabel}:\n\nOK = download cloud data for ${sessionLabel}${cloudEmpty ? ' (the cloud is empty, so this device’s data will be erased)' : ''} and REPLACE the data on this device that belongs to ${ownerLabel}.\n\nCancel = upload this device’s data (belonging to ${ownerLabel}) to ${sessionLabel} and REPLACE that account’s cloud data.`));
    assertSessionCurrent(session);
    if (useCloud) {
      const cloudData = cloudEmpty
        ? { exercises: [], workouts: [], templates: [], activeTemplateSession: null, selectedExerciseId: null, bodyWeights: [], trainingPhases: [], cardioEntries: [], cardioPlans: [] }
        : sanitizeData(server.data);
      await applyServerData(cloudData, server.revision, session, true);
      if (accountSession === session) {
        setAccountStatus(t(`Molnets data för ${sessionLabel} hämtades till den här enheten.`, `Cloud data for ${sessionLabel} was downloaded to this device.`));
      }
    } else {
      await putLocalData(server.revision ?? 0, false, session, true);
      if (accountSession === session) {
        setAccountStatus(t(`Den här enhetens data laddades upp till ${sessionLabel}.`, `This device’s data was uploaded to ${sessionLabel}.`));
      }
    }
    return true;
  }

  async function reconcileSync(session = accountSession) {
    const server = parseServerSync(await accountFetch('/sync', { session }));
    assertSessionCurrent(session);
    if(pendingBackupRestores(session).length)throw new Error(backupPendingMessage());
    const local = syncPayload();
    const localEmpty = isEmptySyncData(local);
    if (!server.data || isEmptySyncData(server.data)) {
      if (localEmpty) {
        // Ingen data någonstans: inget att skydda, bind till kontot så att
        // data som skapas inloggad hör till rätt konto.
        bindDataOwnerToSession(session);
        setAccountRevision(server.revision ?? 0, session);
        setAccountStatus(t('Inloggad. Ingen data att synka ännu.', "Logged in. No data to sync yet."));
        return;
      }
      await putLocalData(server.revision ?? 0, true, session); // molnet tomt -> ladda upp lokalt
      return;
    }
    const serverSanitized = sanitizeData(server.data);
    if (localEmpty) {
      await applyServerData(serverSanitized, server.revision, session); // lokalt tomt -> hämta
      setAccountStatus(t('Molnets data hämtades till den här enheten.', "Cloud data was downloaded to this device."));
      return;
    }
    const sameRevision = Number.isFinite(session.revision) && server.revision === session.revision;
    if (sameRevision || equalWithMissingTrainingMetadata(local,serverSanitized)) {
      await hydrateMissingTrainingMetadata(serverSanitized,session);
    }
    if (canonicalSync(serverSanitized) === canonicalSync(syncPayload())) {
      bindDataOwnerToSession(session);
      setAccountRevision(server.revision, session);
      setAccountStatus(t('Synkad med molnet.', "Synced with the cloud."));
      return;
    }
    // Känd revision och molnet oförändrat sedan senast: lokala ändringar laddas upp.
    if (sameRevision) {
      await putLocalData(server.revision, true, session);
      return;
    }
    // Båda har olika data (t.ex. första inloggning): fråga användaren.
    if (confirmCloudOrLocal()) {
      assertSessionCurrent(session);
      await applyServerData(serverSanitized, server.revision, session);
      setAccountStatus(t('Molnets data hämtades till den här enheten.', "Cloud data was downloaded to this device."));
    } else {
      assertSessionCurrent(session);
      await hydrateMissingTrainingMetadata(serverSanitized,session);
      await putLocalData(server.revision ?? 0, false, session);
      setAccountStatus(t('Den här enhetens data sparades till molnet.', "This device’s data was saved to the cloud."));
    }
  }

  async function pushSync(session = accountSession) {
    if (!Number.isFinite(session?.revision)) { await reconcileSync(session); return; }
    await putLocalData(session.revision, true, session);
  }

  // allowOwnerPrompt: bara vid login/register och manuell synk får
  // ägarvalet visas. Automatisk synk (sparning, online, appstart) blockeras
  // tyst med statusmeddelande i stället för att ladda upp eller tjata.
  async function syncAccount(mode = 'reconcile', allowOwnerPrompt = false) {
    const session = accountSession;
    if (!session?.token || accountMaintenance) return false;
    if (metadataUnavailable) {
      setAccountStatus(t('Träningsfaser och kondition kunde inte läsas. Ladda om innan synk.','Training phases and cardio could not be loaded. Reload before syncing.'));
      return false;
    }
    // Unverified users never send training data to the server. An old cached
    // session must refresh /me first; a verified session is still enforced server-side.
    if (session.emailVerified !== true) {
      try {
        await refreshVerification(session);
        if (accountSession !== session || session.emailVerified !== true) return false;
      } catch (error) {
        if (accountSession === session) setAccountStatus(error.message || t('Kontostatus kunde inte kontrolleras.', "Could not check account status."));
        return false;
      }
    }
    if(pendingBackupRestores(session).length){
      if(!allowOwnerPrompt||accountCooldownMs()>0){setAccountStatus(backupPendingMessage());return false;}
      return resolvePendingBackupSync(session);
    }
    const cooldownMs = accountCooldownMs();
    if (cooldownMs > 0) {
      // 429: ingen förfrågan under cooldown; ett (1) nytt försök efteråt.
      setAccountStatus(t(`För många försök. Synkar igen om ${waitText(cooldownMs)}.`, `Too many attempts. Syncing again in ${waitText(cooldownMs)}.`));
      window.clearTimeout(accountSyncTimer);
      accountSyncTimer = window.setTimeout(() => { syncAccount(mode, allowOwnerPrompt); }, cooldownMs + 100);
      renderAccount();
      return false;
    }
    if (accountSyncing) {
      accountQueuedMode = mode === 'reconcile' ? 'reconcile' : (accountQueuedMode || mode);
      accountQueuedPrompt = accountQueuedPrompt || allowOwnerPrompt;
      return false;
    }
    accountSyncing = true;
    const syncResult = accountSyncResult(session);
    syncResult.confirmed = false;
    syncResult.pending = false;
    renderAccount(t('Synkar…', "Syncing…"));
    try {
      claimLocalDataForSession(session);
      if (localDataOwnerMismatch(session)) {
        if (!allowOwnerPrompt) {
          setAccountStatus(ownerMismatchMessage(session));
          return false;
        }
        return await resolveOwnerMismatch(session);
      }
      let nextMode = mode;
      while (nextMode && accountSession === session) {
        accountQueuedMode = null;
        accountQueuedPrompt = false;
        if (nextMode === 'push') await pushSync(session);
        else await reconcileSync(session);
        nextMode = accountQueuedMode;
      }
      return accountSession === session;
    } catch (error) {
      if (error?.sessionChanged || accountSession !== session) {
        // Kontot byttes mitt i synken: rör inte den nya sessionen.
        return false;
      }
      if (error?.status === 401) {
        clearAccountSession(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
      } else if (error?.status === 429) {
        const waitMs = Math.max(accountCooldownMs(), error.retryAfterMs || 0);
        setAccountStatus(t(`För många försök. Synkar igen om ${waitText(waitMs)} — lokal data finns kvar.`, `Too many attempts. Syncing again in ${waitText(waitMs)} — local data is still available.`));
        window.clearTimeout(accountSyncTimer);
        accountSyncTimer = window.setTimeout(() => { syncAccount(mode, allowOwnerPrompt); }, waitMs + 100);
      } else {
        setAccountStatus(error?.message || t('Synkningen misslyckades. Lokal data finns kvar.', "Sync failed. Local data is still available."));
      }
      return false;
    } finally {
      accountSyncing = false;
      const queuedMode = accountQueuedMode;
      const queuedPrompt = accountQueuedPrompt;
      accountQueuedMode = null;
      accountQueuedPrompt = false;
      renderAccount();
      // Synk som köades av en ny session medan den gamla synkade körs nu
      // för den nya sessionen (med dess eget ägarkontroll/val).
      if (queuedMode && accountSession?.token && accountSession !== session) {
        window.setTimeout(() => { syncAccount(queuedMode, queuedPrompt); }, 0);
      }
    }
  }

  scheduleAccountSync = () => {
    if (!accountSession?.token || accountSession.emailVerified !== true || accountSuppressSync || accountMaintenance) return;
    const session = accountSession;
    const syncResult = accountSyncResult(session);
    syncResult.confirmed = false;
    syncResult.pending = true;
    updateAccountSyncState();
    if(pendingBackupRestores(session).length){setAccountStatus(backupPendingMessage());return;}
    claimLocalDataForSession(session);
    // Annat kontos data: schemalägg aldrig automatisk uppladdning.
    if (localDataOwnerMismatch(session)) {
      setAccountStatus(ownerMismatchMessage(session));
      return;
    }
    window.clearTimeout(accountSyncTimer);
    const delay = Math.max(1500, accountCooldownMs() + 100);
    accountSyncTimer = window.setTimeout(() => {
      accountSyncTimer = null;
      if (accountSession === session) syncAccount('push');
    }, delay);
  };

  async function accountAuth(path) {
    if (accountBusy) { clearPasswordField(); return; }
    const email = String(accountEl('accountEmail')?.value || '').trim();
    let password = String(accountEl('accountPassword')?.value || '');
    // Lösenordsfältet rensas vid varje utfall: lyckat, fel, validering, 429.
    const fail = (message) => { clearPasswordField(); password = ''; setAccountStatus(message); };
    const cooldownMs = accountCooldownMs();
    if (cooldownMs > 0) {
      fail(t(`För många försök. Vänta ${waitText(cooldownMs)} och försök igen.`, `Too many attempts. Wait ${waitText(cooldownMs)} and try again.`));
      return;
    }
    if (!email || !email.includes('@')) { fail(t('Ange en giltig e-postadress.', "Enter a valid email address.")); return; }
    if (!password) { fail(t('Ange ett lösenord.', "Enter a password.")); return; }
    if (path.endsWith('register') && password.length < 8) {
      fail(t('Lösenordet måste vara minst 8 tecken.', "The password must contain at least 8 characters.")); return;
    }
    accountBusy = true;
    renderAccount(path.endsWith('register') ? t('Skapar konto…', "Creating account…") : t('Loggar in…', "Logging in…"));
    try {
      const payload = await accountFetch(path, { method: 'POST', body: { email, password }, auth: false });
      clearPasswordField();
      password = '';
      if (path.endsWith('register') && payload?.ok===true && !payload.token) {
        showLandingMode('login');
        accountEl('accountEmail').value=email;
        setAccountStatus(t('Om kontot kunde skapas skickas en bekräftelselänk. Logga in med ditt lösenord; kolla inkorgen och skräpposten.', "If the account was created, a verification link will be sent. Log in with your password and check your inbox and spam folder."));
        return;
      }
      const account = extractAccount(payload, email);
      if (!account.token) throw new Error(t('Servern returnerade ingen session. Försök igen.', "The server returned no session. Try again."));
      if (account.expiresAt && Date.parse(account.expiresAt) <= Date.now()) {
        throw new Error(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
      }
      accountSession = {
        token: account.token, userId: account.userId || '', email: account.email || email,
        revision: null, expiresAt: account.expiresAt, emailVerified:account.emailVerified,
      };
      saveAccountSession();
      guestMode = false;
      persistGuestMode(false);
      authOverlay = false;
      if (profileFor(accountSession, false) !== DATA_PROFILE) {
        // Do not sync the guest or previous account's dataset to the new account.
        accountSwitching = true;
        window.location.reload();
        return;
      }
      if (!loadDataOwner() || ownerMatchesSession(loadDataOwner(), accountSession)) bindDataOwnerToSession(accountSession);
      armSessionExpiryTimer();
      accountBusy = false;
      renderAccount(account.emailVerified===false?t('Inloggad. Bekräfta e-postadressen för molnsynk.', "Logged in. Verify your email address to enable cloud sync."):t('Inloggad. Synkar…', "Logged in. Syncing…"));
      // Login/register: tillhör lokal data ett annat konto krävs ett
      // uttryckligt val här — aldrig automatisk uppladdning till nya kontot.
      await syncAccount('reconcile', true);
    } catch (error) {
      // 429-meddelandet från accountFetch innehåller redan väntetiden.
      setAccountStatus(error?.message || t('Det gick inte att logga in. Försök igen.', "Could not log in. Try again."));
    } finally {
      clearPasswordField();
      password = '';
      accountBusy = false;
      renderAccount();
    }
  }

  async function accountLogout() {
    if (accountBusy) return;
    accountBusy = true;
    clearPasswordField();
    renderAccount(t('Loggar ut…', "Logging out…"));
    window.clearTimeout(accountSyncTimer);
    // Under 429-cooldown eller med utgången session: logga bara ut lokalt,
    // skicka ingen förfrågan (och ingen utgången token).
    const session = accountSession;
    const expiresMs = sessionExpiresAtMs(session);
    if (session?.token && accountCooldownMs() === 0
        && !(expiresMs && expiresMs <= Date.now())) {
      try { await accountFetch('/auth/logout', { method: 'POST', body: {}, session }); }
      catch { /* logga ut lokalt ändå */ }
    }
    accountBusy = false;
    // Bara om ingen ny session hunnit loggas in under utloggningen.
    // Lokal data + ägarbindning behålls alltid.
    if (accountSession === session) {
      clearAccountSession(t('Utloggad. Lokal data finns kvar på den här enheten.', "Logged out. Local data is still available on this device."));
    }
  }

  // --- Account management ---
  function clearAccountSecurityFields() {
    for (const id of ['accountCurrentPassword','accountNewPassword','accountNewPasswordConfirm','accountDeletePassword','accountRestorePassword']) {
      const input = accountEl(id); if (input) input.value = '';
    }
  }

  function closeAccountSecurityForms() {
    clearAccountSecurityFields();
    resetBackupSecurity();
    const details = accountEl('accountPasswordDetails');
    if (details) details.open = false;
    const dialog = accountEl('accountDeleteDialog');
    if (dialog?.open) dialog.close();
  }

  function beginAccountMaintenance() {
    if (!accountSession?.token || accountBusy || accountSyncing || accountCooldownMs() > 0) return null;
    accountMaintenance = accountBusy = true;
    resumeAccountSync = Boolean(accountSyncTimer);
    window.clearTimeout(accountSyncTimer);
    accountSyncTimer = null;
    renderAccount();
    return accountSession;
  }

  function finishAccountMaintenance() {
    accountMaintenance = accountBusy = false;
    clearAccountSecurityFields();
    renderAccount();
    if (accountSession?.token && resumeAccountSync) scheduleAccountSync();
    resumeAccountSync = false;
  }

  async function changeAccountPassword(event) {
    event.preventDefault();
    let currentPassword = accountEl('accountCurrentPassword').value;
    let newPassword = accountEl('accountNewPassword').value;
    if (newPassword.length < 8 || newPassword !== accountEl('accountNewPasswordConfirm').value) {
      clearAccountSecurityFields();
      setAccountStatus(t('Ange minst 8 tecken och upprepa samma nya lösenord.', "Enter at least 8 characters and repeat the same new password."));
      return;
    }
    const session = beginAccountMaintenance();
    if (!session) { clearAccountSecurityFields(); return; }
    clearAccountSecurityFields();
    try {
      const result = await accountFetch('/auth/change-password', { method:'POST', body:{currentPassword,newPassword}, session });
      if (result?.ok !== true) throw new Error(t('Lösenordsbytet kunde inte bekräftas.', "Could not confirm the password change."));
      assertSessionCurrent(session);
      accountEl('accountPasswordDetails').open = false;
      setAccountStatus(t('Lösenordet är ändrat. Övriga enheter är utloggade.', "Your password has been changed. Other devices have been logged out."));
    } catch (error) { setAccountStatus(error.message || t('Lösenordet kunde inte ändras.', "Could not change your password.")); }
    finally { currentPassword = newPassword = ''; finishAccountMaintenance(); }
  }

  function openAccountDelete() {
    if (!accountSession?.token || accountBusy || accountSyncing) return;
    if (loadDataOwner() && !ownerMatchesSession(loadDataOwner(), accountSession)) {
      setAccountStatus(t('Den lokala profilen tillhör ett annat konto. Synka eller byt till rätt profil innan kontot raderas.', "The local profile belongs to another account. Sync or switch to the correct profile before deleting the account."));
      return;
    }
    clearAccountSecurityFields();
    accountEl('accountKeepLocalData').checked = true;
    accountEl('accountDeleteStatus').textContent = '';
    accountEl('accountDeleteDialog').showModal();
    accountEl('accountDeleteHeading').focus({preventScroll:true});
  }

  function releaseLocalProfile() {
    // Keep an anonymous local-only ownership marker so a different account
    // can never silently claim these retained training records.
    const id = 'local-retained-' + uid();
    localStorage.setItem(DATA_OWNER_KEY, JSON.stringify({id, email:''}));
    localStorage.setItem(RETAINED_PROFILE_KEY, JSON.stringify({id, profile:DATA_PROFILE}));
  }

  async function wipeCurrentLocalProfile() {
    const snapshot = snapshotData();
    data = {exercises:[],workouts:[],templates:[],activeTemplateSession:null,selectedExerciseId:null,bodyWeights:[],trainingPhases:[],cardioEntries:[],cardioPlans:[]};
    if (!await saveData({sync:false})) { data = snapshot; return false; }
    garminHistoryGeneration++;
    try {
      localStorage.removeItem(STORAGE_KEY);
      // Stop an in-memory countdown before removing its profile key.
      restClock={mode:'stopwatch',minutes:2,remainingMs:120000,deadline:null,completed:false};
      syncRestCountdown();
      const scheduleKeys = [...Array(localStorage.length)].map((_,i)=>localStorage.key(i))
        .filter(key => key?.startsWith(BACKUP_RESTORE_PREFIX)||key?.startsWith('gymlogg-days-') && (DATA_PROFILE === 'primary' ? !key.includes('@') : key.endsWith('@'+DATA_PROFILE)));
      for (const key of [...scheduleKeys, QUICKLOG_DRAFT_KEY, GARMIN_SETTINGS_KEY, GARMIN_CACHE_KEY, GARMIN_HISTORY_KEY, profileKey('gymlogg-stopwatch-v1'), REST_CLOCK_KEY, HOME_PASS_SETTING, ANALYSIS_FILTER_KEY]) localStorage.removeItem(key);
      analysisFilterOwner=undefined;analysisFilters=readAnalysisFilters(null);Object.assign(phase2State,analysisFilters.overview);phaseExerciseId=null;
      const retained = JSON.parse(localStorage.getItem(RETAINED_PROFILE_KEY) || 'null');
      if (retained?.profile === DATA_PROFILE) localStorage.removeItem(RETAINED_PROFILE_KEY);
      // Anonymize owner marker; leave other profiles isolated.
      localStorage.setItem(DATA_OWNER_KEY, JSON.stringify({id:'local-empty-'+uid(),email:''}));
      return true;
    } catch { return false; }
  }

  async function deleteAccountConfirmed(event) {
    event.preventDefault();
    let currentPassword = accountEl('accountDeletePassword').value;
    const keep = accountEl('accountKeepLocalData').checked;
    const status = accountEl('accountDeleteStatus');
    if (loadDataOwner() && !ownerMatchesSession(loadDataOwner(), accountSession)) {
      clearAccountSecurityFields(); status.textContent = t('Den lokala profilen tillhör ett annat konto. Avbryt och byt profil.', "The local profile belongs to another account. Cancel and switch profiles."); return;
    }
    const session = beginAccountMaintenance();
    if (!session) { clearAccountSecurityFields(); return; }
    clearAccountSecurityFields();
    const checkbox = accountEl('accountKeepLocalData');
    checkbox.disabled = true;
    status.textContent = t('Raderar kontot…', "Deleting account…");
    try {
      const result = await accountFetch('/auth/delete-account', {method:'POST',body:{currentPassword,confirm:true},session});
      if (result?.ok !== true) throw new Error(t('Kontoraderingen kunde inte bekräftas.', "Could not confirm account deletion."));
      assertSessionCurrent(session);
      // No client data is removed until the server confirms the permanent deletion.
      clearAccountBackupMarkers(session);
      let localSuccess = true;
      if (keep) {
        try { releaseLocalProfile(); } catch { localSuccess = false; }
      } else {
        localSuccess = await wipeCurrentLocalProfile();
      }
      clearAccountSession('');
      if (keep && localSuccess) {
        guestMode = persistGuestMode(true);
        if (guestMode) {
          window.history.replaceState(null,'','#/account');
          renderAccount(t('Kontot är raderat. Lokal träningsdata finns kvar som gäst.', "The account has been deleted. Local training data is still available in guest mode."));
        }
      } else if (!keep && localSuccess) {
        renderAccount(t('Kontot och denna enhets träningsdata har raderats.', "The account and this device’s training data have been deleted."));
      }
      if (!localSuccess || (keep && !guestMode)) {
        renderAccount(t('Kontot raderades, men den lokala ändringen kunde inte bekräftas. Lokal data kan finnas kvar.', "The account was deleted, but the local changes could not be confirmed. Local data may still be available."));
      }
      render();
    } catch (error) { status.textContent = error.message || t('Kontot kunde inte raderas. Försök igen.', "Could not delete the account. Try again."); }
    finally { currentPassword = ''; checkbox.disabled = false; finishAccountMaintenance(); }
  }

  function downloadTrainingExport(value, filename) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'}));
    const link = document.createElement('a');
    link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),0);
  }

  async function exportAllAccountData() {
    const session = beginAccountMaintenance();
    if (!session) return;
    try {
      if (localDataOwnerMismatch(session)) throw new Error(t('Byt till rätt lokal profil innan du exporterar.', "Switch to the correct local profile before exporting."));
      const me = await accountFetch('/me',{session});
      assertSessionCurrent(session);
      const user = me?.user;
      const cloud = user?.emailVerified===false ? {data:null,revision:0} : await accountFetch('/sync',{session});
      assertSessionCurrent(session);
      if (!user || String(user.id) !== String(session.userId)) throw new Error(t('Kontot kunde inte verifieras.', "Could not verify the account."));
      const local = sanitizeData(data);
      // Local and server snapshots are exported separately so conflicts cannot
      // silently lose either copy. Never spread a raw server/account response.
      const exported = {
        ...local,
        trainingDays: Object.fromEntries(local.templates.map(t=>[t.id,trainingDays(t.id)])),
        account: {id:String(user.id),email:String(user.email||''),createdAt:typeof user.createdAt==='string'?user.createdAt:null,emailVerified:user.emailVerified===true},
        cloud: {data:cloud?.data ? sanitizeData(cloud.data) : null, revision:Number.isInteger(cloud?.revision)?cloud.revision:null},
        exportedAt: new Date().toISOString(),
      };
      downloadTrainingExport(exported, t(`gymlogg-konto-${localDateString()}.json`, `gymlogg-account-${localDateString()}.json`));
      setAccountStatus(t('Konto, lokal träningsdata och molndata exporterades.', "Account, local training data and cloud data were exported."));
    } catch (error) {
      setAccountStatus((error.message || t('Fullständig export misslyckades.', "Full export failed."))+t(' Lokal export finns under Data & uppdatering.', " Local export is available under Data & updates."));
    } finally { finishAccountMaintenance(); }
  }

  // --- Email verification ---
  async function refreshVerification(session=accountSession) {
    if (!session?.token) return false;
    const me=await accountFetch('/me',{session});
    assertSessionCurrent(session);
    session.emailVerified=typeof me?.user?.emailVerified==='boolean'?me.user.emailVerified:null;
    saveAccountSession();
    renderAccount();
    if (session.emailVerified!==true) {
      setAccountStatus(session.emailVerified===false?t('Bekräfta e-postadressen. Dina pass sparas lokalt.', "Verify your email address. Your workouts are saved locally."):t('Kontostatus kunde inte verifieras. Lokal data finns kvar.', "Could not verify account status. Local data is still available."));
      return false;
    }
    return true;
  }

  async function resendVerification() {
    if(!accountSession?.token||verificationBusy||Date.now()<verificationRetryUntil) return;
    const session=accountSession;verificationBusy=true;renderAccount();
    const status=accountEl('verificationStatus');
    try {
      await accountFetch('/auth/verify/resend',{method:'POST',body:{},session,separateRateLimit:true});
      if(accountSession===session) status.textContent=t('Om e-postadressen inte är bekräftad skickas en ny länk. Kolla inkorgen och skräpposten.', "If the email address is not verified, a new link will be sent. Check your inbox and spam folder.");
    } catch(error) {
      if(accountSession===session) status.textContent=error.message||t('Kunde inte skicka länken.', "Could not send the link.");
      if(error.status===429) {verificationRetryUntil=Date.now()+error.retryAfterMs;window.setTimeout(()=>renderAccount(),error.retryAfterMs+100);}
    } finally {verificationBusy=false;renderAccount();}
  }

  async function checkVerification() {
    if(!accountSession?.token||verificationBusy) return;
    const session=accountSession;verificationBusy=true;renderAccount();
    try {
      const confirmed=await refreshVerification(session);
      if(confirmed) { setAccountStatus(t('E-postadressen är bekräftad.', "The email address is verified.")); await syncAccount('reconcile',true); }
      else accountEl('verificationStatus').textContent=t('E-postadressen är inte bekräftad ännu.', "The email address is not verified yet.");
    } catch(error) {accountEl('verificationStatus').textContent=error.message||t('Kunde inte kontrollera status.', "Could not check status.");}
    finally {verificationBusy=false;renderAccount();}
  }

  function openVerificationView(query='') {
    // Capture the fragment token and immediately remove it from browser history.
    if(query) { try { verificationToken=new URLSearchParams(query).get('token')||''; } catch { verificationToken=''; } }
    if(window.location.hash!=='#/verify') window.history.replaceState(null,'','#/verify');
    authOverlay=true;
    showLandingMode('verify');
    renderAccount();
    accountEl('verifySubmitBtn').hidden=false;
    accountEl('verifySubmitBtn').disabled=!verificationToken;
    accountEl('verifyContinueBtn').hidden=false;
    accountEl('verifyLinkStatus').textContent=verificationToken?'':t('Länken saknar en giltig kod. Logga in och begär en ny.', "The link does not contain a valid code. Log in and request a new one.");
  }

  async function confirmVerificationLink() {
    if(!verificationToken||verificationBusy)return;
    verificationBusy=true;accountEl('verifySubmitBtn').disabled=true;
    try {
      const result=await accountFetch('/auth/verify/confirm',{method:'POST',body:{token:verificationToken},auth:false,separateRateLimit:true});
      if(result?.ok!==true) throw new Error('Verification failed');
      verificationToken='';
      accountEl('verifySubmitBtn').hidden=true;
      accountEl('verifyLinkStatus').textContent=t('Din e-postadress är bekräftad!', "Your email address is verified!");
    } catch {
      accountEl('verifyLinkStatus').textContent=t('Länken är ogiltig eller har gått ut. Logga in och skicka en ny länk om det behövs.', "The link is invalid or has expired. Log in and send a new link if needed.");
    } finally {verificationBusy=false;accountEl('verifySubmitBtn').disabled=!verificationToken;}
  }

  function leaveVerificationFlow() {
    if(verificationBusy)return;
    verificationToken='';
    authOverlay=false;
    const loggedIn=Boolean(accountSession?.token);
    window.history.replaceState(null,'',loggedIn||guestMode?'#/account':'#/');
    showLandingMode(loggedIn||guestMode?'start':'login',{focus:false});
    renderAccount();
    if(loggedIn) checkVerification();
  }

  // --- Lösenordsåterställning ---
  // Generiskt svar oavsett utfall: avslöjar aldrig om kontot finns.
  const RESET_REQUEST_MESSAGE = t('Om det finns ett konto med den e-postadressen '
    + 'skickas en återställningslänk dit. Kolla inkorgen (och skräpposten).',
    'If an account exists with that email address, a reset link will be sent there. Check your inbox (and spam folder).');
  const RESET_ERROR_MESSAGE = t('Länken är ogiltig eller har gått ut, eller så '
    + 'gick det inte att spara. Begär en ny återställningslänk och försök igen.',
    'The link is invalid or has expired, or saving failed. Request a new reset link and try again.');

  async function accountForgotPassword() {
    if (accountBusy) return;
    const email = String(accountEl('accountEmail')?.value || '').trim();
    clearPasswordField();
    if (!email || !email.includes('@')) {
      setAccountStatus(t('Ange din e-postadress ovan först, tryck sedan på Glömt lösenord?.', "Enter your email address above first, then tap Forgot password?"));
      return;
    }
    accountBusy = true;
    renderAccount(t('Skickar…', "Sending…"));
    try {
      await accountFetch('/auth/password-reset/request', {
        method: 'POST', body: { email }, auth: false,
      });
    } catch { /* generiskt svar nedan oavsett fel/429/nätverk */ }
    accountBusy = false;
    renderAccount(RESET_REQUEST_MESSAGE);
  }

  function setResetStatus(message) {
    const status = accountEl('resetStatus');
    if (!status) return;
    let text = String(message || '');
    for (const secret of [passwordResetToken, accountEl('resetPassword')?.value,
      accountEl('resetPasswordConfirm')?.value]) {
      if (secret && secret.length >= 4) text = text.split(secret).join('•••');
    }
    status.textContent = text;
  }

  function clearResetFields() {
    for (const id of ['resetPassword', 'resetPasswordConfirm']) {
      const input = accountEl(id);
      if (input) input.value = '';
    }
  }

  // Rensar token (minne + URL) och fält. Lokal data/synk rörs aldrig.
  function clearPasswordReset() {
    passwordResetToken = '';
    clearResetFields();
    if (window.location.hash.startsWith('#/reset')
        && window.location.hash !== '#/reset') {
      window.history.replaceState(null, '', '#/reset');
    }
  }

  function openResetView(query = '') {
    let token = '';
    try { token = new URLSearchParams(query).get('token') || ''; } catch { token = ''; }
    if (token) passwordResetToken = token;
    // Token ur URL:en direkt efter infångning; kvar bara i minnet.
    if (window.location.hash !== '#/reset') {
      window.history.replaceState(null, '', '#/reset');
    }
    clearResetFields();
    setResetStatus(passwordResetToken ? ''
      : t('Länken saknar en giltig kod. Begär en ny återställningslänk från Konto.', "The link does not contain a valid code. Request a new reset link from Account."));
    authOverlay = true;
    showLandingMode('reset');
    renderAccount();
    setResetStatus(passwordResetToken ? '' : t('Länken saknar en giltig kod. Begär en ny återställningslänk från inloggningen.', "The link does not contain a valid code. Request a new reset link from the login screen."));
  }

  async function accountResetConfirm() {
    if (passwordResetBusy) return;
    let password = String(accountEl('resetPassword')?.value || '');
    let confirm = String(accountEl('resetPasswordConfirm')?.value || '');
    // Fälten rensas vid varje utfall: lyckat, validering och serverfel.
    const fail = (message) => {
      clearResetFields(); password = ''; confirm = ''; setResetStatus(message);
    };
    if (!passwordResetToken) { fail(RESET_ERROR_MESSAGE); return; }
    if (password.length < 8) {
      fail(t('Lösenordet måste vara minst 8 tecken.', "The password must contain at least 8 characters.")); return;
    }
    if (password !== confirm) {
      fail(t('Lösenorden matchar inte. Försök igen.', "The passwords do not match. Try again.")); return;
    }
    passwordResetBusy = true;
    const submitBtn = accountEl('resetSubmitBtn');
    if (submitBtn) submitBtn.disabled = true;
    setResetStatus(t('Sparar nytt lösenord…', "Saving new password…"));
    try {
      await accountFetch('/auth/password-reset/confirm', {
        method: 'POST', body: { token: passwordResetToken, password }, auth: false,
      });
      password = ''; confirm = '';
      clearPasswordReset();
      // Till konto/login. Ev. gammal session rensas lokalt (servern kan ha
      // återkallat den); lokal data + ägarbindning behålls alltid.
      authOverlay = false;
      window.history.replaceState(null, '', '#/');
      clearAccountSession('');
      showLandingMode('login', { clearStatus: false });
      renderAccount(t('Lösenordet är ändrat. Logga in med ditt nya lösenord.', "Your password has been changed. Log in with your new password."));
    } catch {
      // Generiskt fel: serverns felkod/text visas aldrig. Token finns kvar
      // bara i minnet (URL:en är redan rensad) så ett nytt försök går.
      fail(RESET_ERROR_MESSAGE);
    } finally {
      password = ''; confirm = '';
      passwordResetBusy = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }


  function initAccount() {
    // Inget autofokus: tangentbordet ska aldrig öppnas av sig självt.
    accountEl('accountEmail')?.removeAttribute('autofocus');
    accountEl('accountPassword')?.removeAttribute('autofocus');
    accountEl('landingCreate')?.addEventListener('click', () => showLandingMode('register'));
    accountEl('landingLogin')?.addEventListener('click', () => showLandingMode('login'));
    accountEl('landingBack')?.addEventListener('click', leaveLandingFlow);
    accountEl('landingGuest')?.addEventListener('click', enterGuestMode);
    accountEl('accountGuestLogin')?.addEventListener('click', () => openGuestAuth('login'));
    accountEl('accountGuestCreate')?.addEventListener('click', () => openGuestAuth('register'));
    accountEl('accountForgotBtn')?.addEventListener('click', accountForgotPassword);
    accountEl('resetForm')?.addEventListener('submit', event => { event.preventDefault(); accountResetConfirm(); });
    accountEl('landingChange')?.addEventListener('click', () => showLandingMode(landingMode === 'register' ? 'login' : 'register'));
    accountEl('landingEye')?.addEventListener('click', () => setLandingPasswordVisible(accountEl('accountPassword').type === 'password'));
    accountEl('accountForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (landingMode === 'login' || landingMode === 'register') accountAuth(landingMode === 'register' ? '/auth/register' : '/auth/login');
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && document.body.classList.contains('account-required') && landingMode !== 'start') {
        leaveLandingFlow();
      }
    });
    window.addEventListener('storage', (event) => {
      if (event.key === GUEST_MODE_KEY && !accountSession?.token) { if (readGuestMode() !== guestMode) window.location.reload(); return; }
      if (event.key !== ACCOUNT_KEY && event.key !== null) return;
      const updated = loadAccountSession();
      if ((updated?.token || '') !== (accountSession?.token || '')) window.location.reload();
    });
    accountEl('accountLogoutBtn')?.addEventListener('click', accountLogout);
    accountEl('verificationResendBtn')?.addEventListener('click',resendVerification);
    accountEl('verificationCheckBtn')?.addEventListener('click',checkVerification);
    accountEl('verifySubmitBtn')?.addEventListener('click',confirmVerificationLink);
    accountEl('verifyContinueBtn')?.addEventListener('click',leaveVerificationFlow);
    accountEl('accountChangePasswordForm')?.addEventListener('submit', changeAccountPassword);
    accountEl('accountPasswordDetails')?.addEventListener('toggle', event=>{if(!event.target.open) for (const id of ['accountCurrentPassword','accountNewPassword','accountNewPasswordConfirm']) accountEl(id).value = '';});
    accountEl('accountDeleteBtn')?.addEventListener('click', openAccountDelete);
    accountEl('accountDeleteCancel')?.addEventListener('click', closeAccountSecurityForms);
    accountEl('accountDeleteDialog')?.addEventListener('cancel', event=>{if(accountMaintenance)event.preventDefault();else clearAccountSecurityFields();});
    accountEl('accountDeleteForm')?.addEventListener('submit', deleteAccountConfirmed);
    accountEl('accountExportAllBtn')?.addEventListener('click', exportAllAccountData);
    initBackupUI();
    accountEl('accountShowHomePass')?.addEventListener('click', () => {
      try { localStorage.setItem(HOME_PASS_SETTING, String(!showHomePass())); }
      catch { showToast(t('Inställningen kunde inte sparas på den här enheten.', "The setting could not be saved on this device.")); }
      const showPass = accountEl('accountShowHomePass');
      if (showPass) showPass.setAttribute('aria-checked', String(showHomePass()));
      renderHomeNextPass();
    });
    accountEl('accountSyncBtn')?.addEventListener('click', () => syncAccount('reconcile', true));
    window.addEventListener('offline', updateAccountSyncState);
    window.addEventListener('online', () => { updateAccountSyncState(); if (accountSession?.token) syncAccount('reconcile'); });
    // Session kan ha gått ut medan appen var i bakgrunden.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') armSessionExpiryTimer();
    });
    clearPasswordField();
    if (accountSession?.token && (!loadDataOwner() || ownerMatchesSession(loadDataOwner(), accountSession))) bindDataOwnerToSession(accountSession);
    accountGateReady = true;
    armSessionExpiryTimer(); // rensar direkt om sessionen redan gått ut
    if (/^#\/(reset|verify)(?:\?|$)/.test(window.location.hash)) handleRoute();
    renderAccount(accountSession?.token ? t('Inloggad.', "Logged in.") : guestMode ? t('Gratis · data sparas lokalt. Exportera som backup.', "Free · Data is saved locally. Export to make a backup.") : '');
    if (!accountSession?.token) return;
    if (accountCooldownMs() > 0) { syncAccount('reconcile'); return; }
    const session = accountSession;
    (async () => {
      try {
        const me = await accountFetch('/me', { session });
        if (accountSession !== session) return; // kontot byttes under tiden
        const email = me?.user?.email || me?.email || me?.account?.email;
        const userId = me?.user?.id ?? me?.userId ?? me?.account?.id;
        if (email) session.email = String(email);
        session.emailVerified=typeof me?.user?.emailVerified==='boolean'?me.user.emailVerified:null;
        if (userId !== null && userId !== undefined) session.userId = String(userId);
        saveAccountSession();
        renderAccount();
        // Appstart synkar aldrig upp ett annat kontos data och visar ingen
        // dialog direkt; statusen förklarar och Synka-knappen ger valet.
        await syncAccount('reconcile');
      } catch (error) {
        if (accountSession !== session) return;
        if (error?.status === 401) {
          clearAccountSession(t('Sessionen har gått ut. Logga in igen — lokal data finns kvar.', "Your session has expired. Log in again — local data is still available."));
        } else if (error?.status === 429) {
          // Sessionen behålls; synk försöks igen efter cooldown.
          renderAccount(t(`För många försök. Synkar igen om ${waitText(accountCooldownMs())} — lokal data finns kvar.`, `Too many attempts. Syncing again in ${waitText(accountCooldownMs())} — local data is still available.`));
          window.clearTimeout(accountSyncTimer);
          accountSyncTimer = window.setTimeout(
            () => { syncAccount('reconcile'); }, accountCooldownMs() + 100);
        } else {
          renderAccount(t('Inloggad. Kunde inte synka just nu — lokal data finns kvar.', "Logged in. Could not sync right now — local data is still available."));
        }
      }
    })();
  }

  els.demoBtn?.addEventListener('click', async () => {
    const demo = [
      { name: 'Bänkpress', muscle: 'Bröst', entries: [[21, [[8, 50], [8, 50], [6, 55]]], [14, [[8, 55], [7, 57.5], [6, 60]]], [7, [[8, 60], [8, 60], [6, 62.5]]], [0, [[8, 62.5], [7, 65], [6, 65]]]] },
      { name: 'Knäböj', muscle: 'Ben', entries: [[20, [[8, 60], [8, 60], [6, 65]]], [13, [[8, 65], [7, 70], [6, 70]]], [6, [[8, 70], [8, 72.5], [6, 75]]], [0, [[8, 75], [7, 77.5], [6, 80]]]] },
    ];

    for (const item of demo) {
      let exercise = findExerciseByName(item.name);
      if (!exercise) {
        exercise = { id: uid(), name: item.name, muscle: item.muscle, favorite: false, order: nextExerciseOrder(item.muscle), createdAt: new Date().toISOString() };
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

    data.workouts = mergeDuplicateWorkouts(data.workouts);
    historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
    if (!await saveData()) return;
    render();
    prefillSetsForSelected();
    showToast(t('Exempeldata lades till.', "Sample data added."));
  });

  els.exportBtn?.addEventListener('click', () => {
    // Whitelist via sanitizeData: token/lösenord/Garmin/session och alla
    // okända eller nästlade fält kan aldrig följa med i exporten.
    let exportData;
    try {
      exportData = sanitizeData(data);
    } catch {
      showToast(t('Kunde inte exportera datan just nu.', "Could not export the data right now."));
      return;
    }
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gymlogg-export-${localDateString()}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
    showToast(t('Data exporterades som JSON.', "Data exported as JSON."));
  });

  els.importBtn?.addEventListener('click', () => els.importInput?.click());

  els.importInput?.addEventListener('change', async () => {
    const file = els.importInput.files?.[0];
    if (!file) return;
    try {
      const raw=JSON.parse(await file.text());
      // A malformed known marker field is not equivalent to a legacy file
      // without that field. Reject the import before asking to replace data
      // rather than silently losing a partial execution history.
      if(Array.isArray(raw?.exercises)&&raw.exercises.some(exercise=>isPlainObject(exercise)
          && Object.hasOwn(exercise,'executionMarkers')&&normalizeExecutionMarkers(exercise.executionMarkers)===undefined)){
        throw new Error('Invalid execution markers');
      }
      const badIntent=rows=>Array.isArray(rows)&&rows.some(workout=>isPlainObject(workout)&&Object.hasOwn(workout,'increaseWeightNext')&&normalizeIncreaseWeightNext(workout.increaseWeightNext)===undefined);
      if(badIntent(raw?.workouts)||badIntent(raw?.activeTemplateSession?.draftWorkouts))throw new Error('Invalid workout weight reminder');
      const imported = sanitizeData(raw);
      if (!window.confirm(t('Ersätta all nuvarande Gymlogg-data med den importerade filen?', "Replace all current Gymlogg data with the imported file?"))) return;
      const previousData = data;
      const previousHistoryExpanded = historyExpanded, previousHistoryVisibleCount = historyVisibleCount;
      data = imported;
      historyExpanded = false; historyVisibleCount = EXERCISE_HISTORY_PAGE_SIZE;
      let saved = false;
      try {
        saved = await saveData();
      } finally {
        // The metadata transaction rolls back persistent stores on failure.
        // Restore the in-memory model as well, but never overwrite a model
        // which a different operation/profile has already replaced.
        if (!saved && data === imported) {
          data = previousData;
          historyExpanded = previousHistoryExpanded;
          historyVisibleCount = previousHistoryVisibleCount;
        }
      }
      if (!saved) return;
      if (els.workoutDate) els.workoutDate.value = localDateString();
      render();
      prefillSetsForSelected();
      if (currentView === 'exercise') closeExercise();
      else handleRoute();
      showToast(t('Data importerades.', "Data imported."));
    } catch {
      showToast(t('Kunde inte importera filen. Kontrollera att den är giltig Gymlogg-JSON.', "Could not import the file. Check that it is valid Gymlogg JSON."));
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
      if (manual) showToast(t('Uppdatering kräver den installerade HTTPS-versionen av appen.', "Updating requires the installed HTTPS version of the app."));
      return;
    }
    try {
      await swRegistration.update();
      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        if (manual) updateDismissed = false;
        showUpdateBanner();
      } else if (swRegistration.installing) {
        watchInstallingWorker(swRegistration.installing);
        if (manual) showToast(t('En uppdatering laddas ned…', "Downloading an update…"));
      } else if (manual) {
        showToast(t('Du har senaste versionen.', "You have the latest version."));
      }
    } catch {
      if (manual) showToast(t('Kunde inte kontrollera uppdateringar just nu.', "Could not check for updates right now."));
    }
  }

  els.updateBtn?.addEventListener('click', () => {
    const waitingWorker = swRegistration?.waiting;
    if (!waitingWorker) {
      showToast(t('Ingen uppdatering väntar just nu.', "No update is currently pending."));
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
      showToast(t('Uppdateringar kunde inte aktiveras just nu.', "Could not enable updates right now."));
    }
  }

  if ('serviceWorker' in navigator
      && (window.location.protocol === 'https:'
        || window.location.hostname === 'localhost'
        || window.location.hostname === '127.0.0.1')) {
    if (document.readyState === 'complete') registerServiceWorker();
    else window.addEventListener('load', registerServiceWorker, { once: true });
  }

  relocateRedesignSections();
  window.addEventListener('hashchange', handleRoute);

  if (els.workoutDate) els.workoutDate.value = localDateString();
  (async () => {
    await initData();
    relocateRedesignSections();
    if (mainEl) mainEl.removeAttribute('aria-busy');
    render();
    prefillSetsForSelected();
    initAccount();
  })();
})();
