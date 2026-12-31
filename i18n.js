'use strict';

(() => {
  const LANGUAGE_KEY = 'gymlogg-language-v1';
  let lang = 'sv';
  try { if (localStorage.getItem(LANGUAGE_KEY) === 'en') lang = 'en'; } catch { /* use Swedish */ }
  const locale = lang === 'en' ? 'en-GB' : 'sv-SE';
  const t = (sv, en) => lang === 'en' ? en : sv;
  const muscles = Object.freeze({
    'Bröst': 'Chest', 'Rygg': 'Back', 'Ben': 'Legs', 'Axlar': 'Shoulders',
    'Biceps': 'Biceps', 'Triceps': 'Triceps', 'Mage': 'Abs', 'Övrigt': 'Other',
  });
  const regions = Object.freeze({
    'Övre bröst': 'Upper chest', 'Mellersta bröst': 'Mid chest', 'Nedre bröst': 'Lower chest',
    'Lats': 'Lats', 'Övre rygg': 'Upper back', 'Nedre rygg': 'Lower back',
    'Framsida lår': 'Quads', 'Baksida lår': 'Hamstrings', 'Säte': 'Glutes',
    'Vader': 'Calves', 'Adduktorer': 'Adductors',
    'Främre axel': 'Front delts', 'Sida axel': 'Side delts', 'Bakre axel': 'Rear delts',
    'Biceps': 'Biceps', 'Brachialis': 'Brachialis', 'Brachioradialis': 'Brachioradialis',
    'Långa huvudet': 'Long head', 'Laterala huvudet': 'Lateral head', 'Mediala huvudet': 'Medial head',
    'Framsida bål': 'Front core', 'Sida bål': 'Side core',
    'Underarmar': 'Forearms', 'Höftböjare': 'Hip flexors', 'Nacke': 'Neck',
  });
  const weekdays = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'];
  const weekdaysEn = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const translateLabel = (map, value) => lang === 'en' && Object.hasOwn(map, value) ? map[value] : value;
  const muscleLabel = canonical => translateLabel(muscles, canonical);
  const regionLabel = canonical => translateLabel(regions, canonical);
  const weekdayLabel = value => {
    const index = Number.isInteger(value) ? value : weekdays.indexOf(value);
    return t(weekdays, weekdaysEn)[index] ?? value;
  };

  function setLanguage(next) {
    if (!['sv', 'en'].includes(next) || next === lang) return false;
    // Keep an unfinished workout, dialog, or typed password intact.
    if (!document.dispatchEvent(new CustomEvent('gymlogg:before-language-change', { cancelable: true }))) return false;
    if ([...document.querySelectorAll('input[type="password"]')].some(el => el.value)) {
      alert(t('Avsluta lösenordsformuläret innan du byter språk.', 'Finish the password form before changing language.'));
      return false;
    }
    try { localStorage.setItem(LANGUAGE_KEY, next); }
    catch {
      alert(t('Språkvalet kunde inte sparas på enheten.', 'The language preference could not be saved on this device.'));
      return false;
    }
    // Preserve the URL/hash and rebuild the interface with the chosen language.
    // The preference is device-global, not an account or training-data field.
    window.location.reload();
    return true;
  }

  globalThis.GymloggI18n = Object.freeze({ t, lang, locale, muscleLabel, regionLabel, weekdayLabel, setLanguage });
  document.documentElement.lang = lang;

  if (lang === 'en') {
    // Only explicit markers in authored HTML; never search for phrases or touch
    // stored/external/user-generated text. Preserve SVGs, spans and listeners.
    const markers = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT);
    while (markers.nextNode()) {
      const marker = markers.currentNode;
      if (!marker.data.startsWith('i18n:')) continue;
      const node = marker.nextSibling;
      if (node?.nodeType !== Node.TEXT_NODE) continue;
      const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" };
      const decoded = marker.data.slice(5).replace(/&(amp|lt|gt|quot|#x27);/g, (_, key) => entities[key]);
      node.nodeValue = node.nodeValue.replace(/^([\s\u00a0]*)([\s\S]*?)([\s\u00a0]*)$/, (_, before, _old, after) => before + decoded + after);
    }
    for (const attr of ['aria-label', 'title', 'placeholder', 'content']) {
      for (const el of document.querySelectorAll('[data-en-' + attr + ']')) {
        el.setAttribute(attr, el.getAttribute('data-en-' + attr));
      }
    }
  }
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === lang));
    button.addEventListener('click', () => setLanguage(button.dataset.language));
  }
})();
