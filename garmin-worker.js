// Gymlogg Garmin proxy for Cloudflare Workers.
// Secrets required: GARMIN_API_KEY, APP_TOKEN
// Optional vars: ALLOWED_ORIGIN (default https://jeslaa.github.io), TIME_ZONE (default Europe/Stockholm)

const GARMIN_BASE = 'https://personal.connectapi.garmin.com';

function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || 'https://jeslaa.github.io',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(env) },
  });
}

function localDate(env, offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: env.TIME_ZONE || 'Europe/Stockholm',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try { return await fetch(url, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

async function garminToken(env) {
  let response;
  try {
    response = await fetchWithTimeout(`${GARMIN_BASE}/personalapitoken-service/personal-api/personal-api-key/token`, {
      method: 'POST',
      headers: { Authorization: `ApiKey ${env.GARMIN_API_KEY.replace(/\s+/g, '')}` },
    }, 15000);
  } catch (error) {
    return { token: null, status: 0, error: `Garmin token timeout/nätverksfel: ${error.name}` };
  }
  const text = (await response.text()).trim();
  if (!response.ok) return { token: null, status: response.status, error: `Garmin nekade API-nyckeln (${response.status})` };
  try {
    const parsed = JSON.parse(text);
    return { token: parsed.access_token || parsed.accessToken || parsed.token || text, status: response.status };
  } catch {
    return { token: text.replace(/^"|"$/g, ''), status: response.status };
  }
}

async function garminGet(token, path) {
  try {
    const response = await fetchWithTimeout(`${GARMIN_BASE}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    }, 12000);
    const text = await response.text();
    if (!response.ok || !text) return { data: null, status: response.status };
    try { return { data: JSON.parse(text), status: response.status }; }
    catch { return { data: null, status: response.status }; }
  } catch {
    return { data: null, status: 0 };
  }
}

function firstNumber(...values) {
  for (const value of values) {
    const number = Number(value);
    if (value !== null && value !== undefined && value !== '' && Number.isFinite(number)) return number;
  }
  return null;
}

function deepFind(object, keys) {
  if (!object || typeof object !== 'object') return null;
  for (const key of keys) {
    if (object[key] !== undefined && object[key] !== null) return object[key];
  }
  for (const value of Object.values(object)) {
    if (value && typeof value === 'object') {
      const found = deepFind(value, keys);
      if (found !== null && found !== undefined) return found;
    }
  }
  return null;
}

function formatDuration(seconds) {
  const total = firstNumber(seconds);
  if (total === null) return null;
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });
    const url = new URL(request.url);
    if (url.pathname !== '/overview') return json(env, { error: 'Not found' }, 404);
    if (!env.GARMIN_API_KEY || !env.APP_TOKEN) return json(env, { error: 'Proxy secrets saknas' }, 500);
    if (request.headers.get('Authorization') !== `Bearer ${env.APP_TOKEN}`) {
      return json(env, { error: 'Ogiltig app-token' }, 401);
    }

    const today = localDate(env);
    const yesterday = localDate(env, -1);
    const tokenResult = await garminToken(env);
    if (!tokenResult.token) return json(env, { error: tokenResult.error, garminStatus: tokenResult.status, keyLength: env.GARMIN_API_KEY.replace(/\s+/g, '').length }, 502);
    const token = tokenResult.token;
    const [dailyR, sleepR, hrvR, bodyBatteryR, activitiesR] = await Promise.all([
      garminGet(token, `/usersummary-service/usersummary/daily?calendarDate=${today}`),
      garminGet(token, `/sleep-service/sleep/dailySleep?date=${today}`),
      garminGet(token, `/hrv-service/hrv/${today}`),
      garminGet(token, `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${yesterday}&endDate=${today}`),
      garminGet(token, '/activitylist-service/activities/search/activities?start=0&limit=5'),
    ]);
    const daily = dailyR.data, sleep = sleepR.data, hrv = hrvR.data, bodyBattery = bodyBatteryR.data, activities = activitiesR.data;

    const sleepSeconds = firstNumber(
      deepFind(sleep, ['sleepTimeSeconds', 'totalSleepSeconds', 'durationInSeconds']),
    );
    const bodyBatteryValue = firstNumber(
      deepFind(daily, ['bodyBatteryMostRecentValue', 'bodyBatteryCurrent', 'currentBodyBattery']),
      Array.isArray(bodyBattery) ? deepFind(bodyBattery[bodyBattery.length - 1], ['charged', 'bodyBatteryValue', 'value']) : null,
    );
    const latest = Array.isArray(activities) ? activities[0] : deepFind(activities, ['activities'])?.[0];

    return json(env, {
      date: today,
      fetchedAt: new Date().toISOString(),
      sleepText: formatDuration(sleepSeconds),
      sleepScore: firstNumber(deepFind(sleep, ['overallScore', 'sleepScore']), sleep?.sleepScores?.overall?.value),
      hrv: firstNumber(deepFind(hrv, ['lastNightAvg', 'lastNightAverage', 'weeklyAvg'])),
      hrvStatus: deepFind(hrv, ['status', 'hrvStatus']),
      bodyBattery: bodyBatteryValue,
      stress: firstNumber(deepFind(daily, ['averageStressLevel', 'stressLevel', 'overallStressLevel'])),
      steps: firstNumber(deepFind(daily, ['totalSteps', 'steps'])),
      restingHr: firstNumber(deepFind(daily, ['restingHeartRate', 'restingHr'])),
      calories: firstNumber(deepFind(daily, ['totalKilocalories', 'totalCalories', 'calories'])),
      stepGoal: firstNumber(deepFind(daily, ['dailyStepGoal', 'stepGoal'])),
      intensityMinutes: firstNumber(deepFind(daily, ['moderateIntensityMinutes'])),
      diagnostics: { daily: dailyR.status, sleep: sleepR.status, hrv: hrvR.status, bodyBattery: bodyBatteryR.status, activities: activitiesR.status },
      latestActivity: latest ? {
        name: latest.activityName || latest.name || 'Aktivitet',
        date: latest.startTimeLocal || latest.startTimeGMT || null,
        durationText: formatDuration(latest.duration),
        calories: firstNumber(latest.calories),
        averageHr: firstNumber(latest.averageHR, latest.averageHeartRate),
      } : null,
    });
  },
};
