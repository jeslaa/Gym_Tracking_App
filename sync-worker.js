// Gymlogg account + sync API for Cloudflare Workers + D1.
// Required D1 binding: DB (see sync-schema.sql). No secrets in code.
// Password reset additionally needs env BREVO_API_KEY (Worker secret) and
// env RESET_FROM_EMAIL (verified Brevo sender address).
//
// API:
//   POST /auth/register {email, password} -> generic 202 {ok:true}; login separately
//   POST /auth/login    {email, password} -> 200 {token, expiresAt, user}
//   POST /auth/password-reset/request {email} -> always 200 {ok:true}
//        (generic: reveals neither account existence nor rate limiting)
//   POST /auth/password-reset/confirm {token, password} -> 200 {ok:true}
//        or generic 400 {error:"invalid_or_expired_token"}
//   POST /auth/change-password {currentPassword,newPassword} (Bearer) -> 200 {ok:true}
//   POST /auth/delete-account {currentPassword,confirm:true} (Bearer) -> 200 {ok:true}
//   POST /auth/logout   (Bearer token)    -> 200 {ok:true}
//   GET  /me            (Bearer token)    -> 200 {user}
//   GET  /sync          (Bearer token)    -> 200 {data, revision, updatedAt}
//   PUT  /sync          (Bearer token) {data, baseRevision, dataSchemaVersion}
//                       -> 200 {ok:true, revision, updatedAt}
//                       -> 409 {error:"revision_conflict", revision, data, updatedAt}
// Additional error codes: 429 {error:"rate_limited"} (+ Retry-After header),
// 400 {error:"invalid_data"} for sync payloads failing server-side validation,
// 415 {error:"unsupported_media_type"} for non-JSON request bodies.
// All other errors are generic codes; no internal details are ever returned.
//
// Hardening:
// - Rate limits in D1 (fixed window, hashed bucket keys, no raw IP/email stored):
//   login failures per email + per IP, register attempts per email + per IP,
//   password-reset requests per email + per IP (exceeding them is silent:
//   the response stays the same generic 200, no token/mail is produced).
// - Password reset: 32 random bytes, only the SHA-256 hash is stored, one
//   active token per user (a new request atomically replaces the old one),
//   60-minute expiry, single use (atomically claimed on confirm), and a
//   successful reset deletes all of the user's sessions. The request work
//   runs via ctx.waitUntil when available so response timing does not reveal
//   whether an account exists or an email was sent.
// - Security headers on every response, strict single-origin CORS.
// - Sync data is validated against a strict whitelist and rebuilt field by
//   field before storage, so token/Garmin/unknown fields can never be stored
//   or returned. Unknown fields are rejected, not silently kept.
// - Sessions live at most 30 days (also enforced for older, longer sessions)
//   and are capped per user.
// - Passwords: PBKDF2-HMAC-SHA256. Cloudflare Workers caps PBKDF2 at 100,000
//   iterations, so that is the ceiling here; salt is 32 random bytes and
//   hashes are transparently upgraded on login if parameters ever increase.

const ALLOWED_ORIGIN = 'https://jeslaa.github.io';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // HTTP cap
// D1's row cap is 2,000,000 bytes including row metadata and frame overhead.
const MAX_D1_SYNC_BYTES = 1_990_000;
const ENCRYPT_PRIMARY = true; // STAGE A. Flip true ONLY after backup coverage is verified.
const SYNC_MAGIC = new Uint8Array([0x47,0x4c,0x47,0x31]); // GLG1
const SYNC_IV_BYTES = 12, SYNC_TAG_BYTES = 16;
const SYNC_VERSION_LIMIT = 20, SYNC_DAILY_LIMIT = 30;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, hard maximum
const MAX_SESSIONS_PER_USER = 10;
const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers maximum for PBKDF2
const SALT_BYTES = 32;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_TOKEN_BYTES = 32;
const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 60 minutes
const RESET_LINK_BASE = 'https://jeslaa.github.io/Gym_Tracking_App/#/reset?token=';
const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const VERIFY_LINK_BASE = 'https://jeslaa.github.io/Gym_Tracking_App/#/verify?token=';


// Rate limits: {limit, windowMs}. Login counts failures only (checked before
// the attempt, recorded after a failure); register and password-reset count
// every attempt (recorded atomically up front, so parallel bursts cannot
// slip past).
const RATE_LIMITS = {
  loginEmail: { limit: 10, windowMs: 15 * 60 * 1000 },
  loginIp: { limit: 30, windowMs: 15 * 60 * 1000 },
  registerEmail: { limit: 5, windowMs: 60 * 60 * 1000 },
  registerIp: { limit: 10, windowMs: 60 * 60 * 1000 },
  resetEmail: { limit: 3, windowMs: 60 * 60 * 1000 },
  resetIp: { limit: 10, windowMs: 60 * 60 * 1000 },
  accountUser: { limit: 5, windowMs: 15 * 60 * 1000 },
  accountIp: { limit: 30, windowMs: 15 * 60 * 1000 },
  verifyUser: { limit: 3, windowMs: 60 * 60 * 1000 },
  verifyIp: { limit: 15, windowMs: 60 * 60 * 1000 },
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cache-Control': 'no-store',
  'X-Gymlogg-Data-Schema': '10',
};

function corsHeaders(request) {
  const origin = request.headers.get('Origin');
  if (origin !== ALLOWED_ORIGIN) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(request, status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...corsHeaders(request),
      ...(extraHeaders || {}),
    },
  });
}

function error(request, status, code, extra, extraHeaders) {
  return json(request, status, { error: code, ...(extra || {}) }, extraHeaders);
}

const encoder = new TextEncoder();

function bytesToBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(length) {
  return crypto.getRandomValues(new Uint8Array(length));
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hashPassword(password, saltBytes, iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function readJsonBody(request) {
  const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') return { unsupportedMediaType: true };
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY_BYTES) return { tooLarge: true };
  const text = await request.text();
  if (encoder.encode(text).length > MAX_BODY_BYTES) return { tooLarge: true };
  if (!text) return { value: {} };
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { invalid: true };
    return { value };
  } catch {
    return { invalid: true };
  }
}

function bodyError(request, body) {
  if (body.unsupportedMediaType) return error(request, 415, 'unsupported_media_type');
  if (body.tooLarge) return error(request, 413, 'payload_too_large');
  if (body.invalid) return error(request, 400, 'invalid_json');
  return null;
}

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validEmail(email) {
  return email.length <= 254 && EMAIL_RE.test(email);
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 256;
}

function publicUser(row) {
  return { id: row.id, email: row.email, createdAt: row.created_at, emailVerified: row.email_verified === 1 };
}

// --- Rate limiting (D1, fixed window, hashed keys) ---

function clientIp(request) {
  // Set by Cloudflare on every request that reaches the Worker. The fallback
  // bucket is shared, which fails safe (stricter) rather than open.
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

async function rateBucketKey(scope, value) {
  return sha256Hex(`${scope}:${value}`);
}

// Atomically increments a bucket (starting a fresh window if the old one has
// expired) and returns {count, windowStart}.
async function rateHit(db, key, windowMs, now) {
  const row = await db
    .prepare(
      `INSERT INTO auth_rate_limits (bucket_key, window_start, count, updated_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT(bucket_key) DO UPDATE SET
         count = CASE WHEN window_start + ? <= ? THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start + ? <= ? THEN ? ELSE window_start END,
         updated_at = ?
       RETURNING count, window_start`,
    )
    .bind(key, now, now, windowMs, now, windowMs, now, now, now)
    .first();
  return { count: row.count, windowStart: row.window_start };
}

// Returns seconds to wait if either bucket is at/over its limit, else 0.
async function rateCheck(db, buckets, now) {
  const keys = buckets.map((b) => b.key);
  const { results } = await db
    .prepare(`SELECT bucket_key, count, window_start FROM auth_rate_limits WHERE bucket_key IN (${keys.map(() => '?').join(', ')})`)
    .bind(...keys)
    .all();
  let retryAfter = 0;
  for (const row of results || []) {
    const bucket = buckets.find((b) => b.key === row.bucket_key);
    if (!bucket) continue;
    const windowEnd = row.window_start + bucket.windowMs;
    if (windowEnd > now && row.count >= bucket.limit) {
      retryAfter = Math.max(retryAfter, Math.ceil((windowEnd - now) / 1000));
    }
  }
  return retryAfter;
}

function rateLimited(request, retryAfterSeconds) {
  const retryAfter = Math.max(1, retryAfterSeconds || 60);
  return error(request, 429, 'rate_limited', null, { 'Retry-After': String(retryAfter) });
}

async function maybeCleanupRateLimits(db, now) {
  if (Math.random() >= 0.02) return;
  await db
    .prepare('DELETE FROM auth_rate_limits WHERE updated_at < ?')
    .bind(now - 24 * 60 * 60 * 1000)
    .run();
}

// --- Sessions ---

async function createSession(db, userId, expectedHash) {
  const token = bytesToBase64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  const inserted = await db
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) SELECT ?, id, ?, ? FROM users WHERE id = ? AND password_hash = ?')
    .bind(tokenHash, now.toISOString(), expiresAt, userId, expectedHash)
    .run();
  if (!inserted.meta.changes) return null;
  // Bound stored sessions: drop expired ones and keep only the newest few.
  await db
    .prepare(
      `DELETE FROM sessions
       WHERE user_id = ? AND (expires_at <= ? OR token_hash NOT IN (
         SELECT token_hash FROM sessions WHERE user_id = ?
         ORDER BY created_at DESC LIMIT ?
       ))`,
    )
    .bind(userId, now.toISOString(), userId, MAX_SESSIONS_PER_USER)
    .run();
  return { token, expiresAt };
}

async function authenticate(request, db) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  if (!token || token.length > 128) return null;
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.created_at, s.token_hash, s.created_at AS session_created_at, s.expires_at,
       CASE WHEN v.user_id IS NULL OR v.verified_at IS NOT NULL THEN 1 ELSE 0 END AS email_verified
       FROM sessions s JOIN users u ON u.id = s.user_id
       LEFT JOIN email_verifications v ON v.user_id = u.id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first();
  if (!row) return null;
  // Hard 30-day maximum from creation, even for sessions issued with a
  // longer expiry by an older Worker version.
  const hardExpiry = Date.parse(row.session_created_at) + SESSION_TTL_MS;
  if (Date.parse(row.expires_at) <= Date.now() || hardExpiry <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { user: row, tokenHash };
}

// --- Sync data whitelist validation ---
//
// Only these top-level fields may ever be stored. Anything else (session
// tokens, Garmin data, export fields, future unknown fields) is rejected
// with a generic 400 instead of being stored. Nested objects are likewise
// rebuilt from whitelisted fields with type/range checks mirroring the
// client's own sanitizeData().

const SYNC_TOP_LEVEL_KEYS = new Set([
  'exercises', 'workouts', 'templates', 'activeTemplateSession', 'selectedExerciseId', 'bodyWeights', 'trainingPhases', 'cardioEntries', 'cardioPlans',
]);
const LIMITS = {
  exercises: 2000,
  workouts: 20000,
  templates: 500,
  bodyWeights: 5000,
  trainingPhases: 500,
  cardioEntries: 20000,
  cardioPlans: 500,
  setsPerWorkout: 100,
  executionMarkersPerExercise: 200,
  exerciseIdsPerList: 500,
  idLength: 128,
  nameLength: 200,
  templateNameLength: 80,
  muscleLength: 50,
  noteLength: 500,
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(obj, allowed) {
  return Object.keys(obj).every((key) => allowed.includes(key));
}

function validId(value) {
  return typeof value === 'string' && value.length >= 1 && value.length <= LIMITS.idLength;
}

function validDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validTimestamp(value) {
  return typeof value === 'string' && value.length <= 64 && !Number.isNaN(Date.parse(value));
}

function validIdList(value) {
  return Array.isArray(value)
    && value.length <= LIMITS.exerciseIdsPerList
    && value.every(validId);
}

const MUSCLE_REGIONS = Object.freeze({
  'Bröst':['Övre bröst','Mellersta bröst','Nedre bröst'],
  'Rygg':['Lats','Övre rygg','Nedre rygg'],
  'Ben':['Framsida lår','Baksida lår','Säte','Vader','Adduktorer'],
  'Axlar':['Främre axel','Sida axel','Bakre axel'],
  'Biceps':['Biceps','Brachialis','Brachioradialis'],
  'Triceps':['Långa huvudet','Laterala huvudet','Mediala huvudet'],
  'Mage':['Framsida bål','Sida bål'],
  'Övrigt':['Underarmar','Höftböjare','Nacke'],
});
function validMuscleRegion(group,value) {
  return typeof value==='string' && Object.hasOwn(MUSCLE_REGIONS,group) && MUSCLE_REGIONS[group].includes(value);
}

function validPrimaryMuscle(value) {
  return typeof value === 'string' && Object.hasOwn(MUSCLE_REGIONS, value);
}
function validSecondaryMuscles(value, primary) {
  return validPrimaryMuscle(primary) && Array.isArray(value) && value.length < Object.keys(MUSCLE_REGIONS).length
    && new Set(value).size === value.length && value.every(group => validPrimaryMuscle(group) && group !== primary);
}
function validRestSeconds(value) {
  return Number.isInteger(value) && value >= 0 && value <= 86400;
}

const LOAD_TYPES = new Set(['external', 'bodyweight', 'assisted', 'unknown']);
function validLoadType(value) {
  return typeof value === 'string' && LOAD_TYPES.has(value);
}
// Optional exercise-specific increment. null is an explicit reset; absence
// is not an instruction to erase an existing preference (including upgrades).
function validWeightStepKg(value) {
  return value === null || (typeof value === 'number' && Number.isFinite(value)
    && value >= 0.01 && value <= 2000
    && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8);
}
// v9 exercise-local, user-authored technique/equipment/context boundaries.
// An empty array explicitly removes all markers; absence is a legacy or
// upgrade omission. Canonical order is ascending date then code-unit ID.
const EXECUTION_MARKER_TYPES = new Set(['machine','technique','rom','grip','seat','foot','break','custom']);
function validateExecutionMarkers(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.executionMarkersPerExercise) return null;
  const ids = new Set(), markers = [];
  for (const item of raw) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id','date','type','note'])
      || !validId(item.id) || ids.has(item.id)
      || !validDateString(item.date) || !EXECUTION_MARKER_TYPES.has(item.type)
      || !validOptionalText(item.note,LIMITS.noteLength)) return null;
    ids.add(item.id);
    markers.push({id:item.id,date:item.date,type:item.type,...(item.note?.trim()?{note:item.note.trim()}:{})});
  }
  return markers.sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.id<b.id?-1:a.id>b.id?1:0);
}
function validExerciseIndex(value) {
  return Number.isInteger(value) && value >= 0 && value < LIMITS.exerciseIdsPerList;
}

// v5 manual cardio and training phases use separate stable IDs and never
// contain Garmin fields. The same strict whitelist applies to every row.
const CARDIO_ACTIVITIES = new Set(['treadmill_walk','treadmill_run','bike','stair_climber','elliptical','rower','outdoor_walk','outdoor_run','other']);
const CARDIO_NUMERIC_FIELDS = Object.freeze({speedKmh:[0,100], inclinePercent:[-30,100], level:[0,1000], distanceKm:[0,1000]});
function validOptionalText(value,max) {
  return value === undefined || (typeof value === 'string' && value.length <= max);
}
function validateTrainingPhases(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.trainingPhases) return null;
  const ids = new Set(), phases = [];
  for (const item of raw) {
    if (!isPlainObject(item)
        || !hasOnlyKeys(item,['id','name','startDate','endDate','description','createdAt','updatedAt'])
        || !validId(item.id) || ids.has(item.id)
        || typeof item.name !== 'string' || !item.name.trim() || item.name.length > LIMITS.templateNameLength
        || !validDateString(item.startDate)
        || (item.endDate !== undefined && (!validDateString(item.endDate) || item.endDate < item.startDate))
        || !validOptionalText(item.description,LIMITS.noteLength)
        || !validTimestamp(item.createdAt) || !validTimestamp(item.updatedAt)) return null;
    ids.add(item.id);
    phases.push({id:item.id,name:item.name.trim(),startDate:item.startDate,
      ...(item.endDate !== undefined ? {endDate:item.endDate} : {}),
      ...(item.description?.trim() ? {description:item.description.trim()} : {}),
      createdAt:item.createdAt,updatedAt:item.updatedAt});
  }
  return phases;
}
function validateCardioEntries(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.cardioEntries) return null;
  const ids = new Set(), entries = [];
  for (const item of raw) {
    if (!isPlainObject(item)
        || !hasOnlyKeys(item,['id','date','activity','customName','durationMinutes',...Object.keys(CARDIO_NUMERIC_FIELDS),'note','createdAt','updatedAt','planId','templateId','templateName'])
        || !validId(item.id) || ids.has(item.id) || !validDateString(item.date)
        || !CARDIO_ACTIVITIES.has(item.activity)
        || (item.customName !== undefined && (item.activity !== 'other' || !validOptionalText(item.customName,LIMITS.templateNameLength)))
        || !Number.isInteger(item.durationMinutes) || item.durationMinutes < 1 || item.durationMinutes > 1440
        || !validOptionalText(item.note,LIMITS.noteLength)
        || (item.planId !== undefined && !validId(item.planId))
        || (item.templateId !== undefined && !validId(item.templateId))
        || (item.templateName !== undefined && (!item.templateId || typeof item.templateName !== 'string' || !item.templateName.trim() || item.templateName.length > LIMITS.templateNameLength))
        || !validTimestamp(item.createdAt) || !validTimestamp(item.updatedAt)) return null;
    const entry = {id:item.id,date:item.date,activity:item.activity,
      ...(item.customName?.trim() ? {customName:item.customName.trim()} : {}),durationMinutes:item.durationMinutes};
    for (const [field,[min,max]] of Object.entries(CARDIO_NUMERIC_FIELDS)) {
      if (item[field] === undefined) continue;
      if (!Number.isFinite(item[field]) || item[field] < min || item[field] > max) return null;
      entry[field] = item[field];
    }
    if (item.note?.trim()) entry.note = item.note.trim();
    if (item.planId !== undefined) entry.planId=item.planId;
    if (item.templateId !== undefined) entry.templateId=item.templateId;
    if (item.templateName !== undefined) entry.templateName=item.templateName.trim();
    entry.createdAt = item.createdAt; entry.updatedAt = item.updatedAt;
    ids.add(item.id); entries.push(entry);
  }
  return entries;
}

function validateTemplateDays(raw,templateIds) {
  if (!Array.isArray(raw) || raw.length>templateIds.length) return null;
  const seen=new Set(), result=[];
  for (const item of raw) {
    if (!isPlainObject(item) || !hasOnlyKeys(item,['templateId','weekdays'])
        || !validId(item.templateId) || !templateIds.includes(item.templateId) || seen.has(item.templateId)
        || !Array.isArray(item.weekdays) || item.weekdays.length<1 || item.weekdays.length>7
        || new Set(item.weekdays).size!==item.weekdays.length
        || !item.weekdays.every(day=>Number.isInteger(day)&&day>=0&&day<=6)) return null;
    seen.add(item.templateId);
    if (item.weekdays.length<7) result.push({templateId:item.templateId,weekdays:[...item.weekdays].sort((a,b)=>a-b)});
  }
  return result;
}
function validateCardioPlans(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.cardioPlans) return null;
  const ids = new Set(), plans = [];
  for (const item of raw) {
    if (!isPlainObject(item)
        || !hasOnlyKeys(item,['id','activity','customName','durationMinutes',...Object.keys(CARDIO_NUMERIC_FIELDS),'weekdays','templateIds','templateDays','createdAt','updatedAt'])
        || !validId(item.id) || ids.has(item.id) || !CARDIO_ACTIVITIES.has(item.activity)
        || (item.customName !== undefined && (item.activity !== 'other' || !validOptionalText(item.customName,LIMITS.templateNameLength)))
        || (item.durationMinutes !== undefined && (!Number.isInteger(item.durationMinutes) || item.durationMinutes < 1 || item.durationMinutes > 1440))
        || !Array.isArray(item.weekdays) || item.weekdays.length > 7 || new Set(item.weekdays).size !== item.weekdays.length
        || !item.weekdays.every(day=>Number.isInteger(day) && day >= 0 && day <= 6)
        || !validIdList(item.templateIds) || new Set(item.templateIds).size !== item.templateIds.length
        || !validTimestamp(item.createdAt) || !validTimestamp(item.updatedAt)) return null;
    const plan = {id:item.id,activity:item.activity,
      ...(item.customName?.trim() ? {customName:item.customName.trim()} : {}),
      ...(item.durationMinutes !== undefined ? {durationMinutes:item.durationMinutes} : {})};
    for (const [field,[min,max]] of Object.entries(CARDIO_NUMERIC_FIELDS)) {
      if (item[field] === undefined) continue;
      if (!Number.isFinite(item[field]) || item[field] < min || item[field] > max) return null;
      plan[field] = item[field];
    }
    plan.weekdays=[...item.weekdays]; plan.templateIds=[...item.templateIds];
    const templateDays=validateTemplateDays(item.templateDays===undefined?[]:item.templateDays,plan.templateIds);
    if (!templateDays) return null;
    if (templateDays.length) plan.templateDays=templateDays;
    plan.createdAt=item.createdAt; plan.updatedAt=item.updatedAt;
    ids.add(item.id); plans.push(plan);
  }
  return plans;
}
function cardioEntryLinks(item) {
  return {...(item?.planId !== undefined ? {planId:item.planId} : {}),
    ...(item?.templateId !== undefined ? {templateId:item.templateId} : {}),
    ...(item?.templateName !== undefined ? {templateName:item.templateName} : {})};
}

// Returns a rebuilt, whitelisted copy of the sync data, or null if invalid.
function validateSyncData(data) {
  if (!isPlainObject(data)) return null;
  if (!Object.keys(data).every((key) => SYNC_TOP_LEVEL_KEYS.has(key))) return null;
  if (!Array.isArray(data.exercises) || data.exercises.length > LIMITS.exercises) return null;
  if (!Array.isArray(data.workouts) || data.workouts.length > LIMITS.workouts) return null;
  const rawTemplates = data.templates === undefined ? [] : data.templates;
  const rawBodyWeights = data.bodyWeights === undefined ? [] : data.bodyWeights;
  if (!Array.isArray(rawTemplates) || rawTemplates.length > LIMITS.templates) return null;
  if (!Array.isArray(rawBodyWeights) || rawBodyWeights.length > LIMITS.bodyWeights) return null;

  const trainingPhases = validateTrainingPhases(data.trainingPhases === undefined ? [] : data.trainingPhases);
  const cardioEntries = validateCardioEntries(data.cardioEntries === undefined ? [] : data.cardioEntries);
  const cardioPlans = validateCardioPlans(data.cardioPlans === undefined ? [] : data.cardioPlans);
  if (!trainingPhases || !cardioEntries || !cardioPlans) return null;

  const exercises = [];
  const exerciseIds = new Set();
  for (const item of data.exercises) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'name', 'muscle', 'muscleRegion', 'loadType', 'weightStepKg', 'executionMarkers', 'secondaryMuscles', 'favorite', 'order', 'createdAt', 'note'])
      || !validId(item.id) || exerciseIds.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > LIMITS.nameLength
      || (item.muscle !== undefined && (typeof item.muscle !== 'string' || item.muscle.length > LIMITS.muscleLength))
      || (item.secondaryMuscles !== undefined && !validSecondaryMuscles(item.secondaryMuscles, item.muscle))
      || (item.muscleRegion !== undefined && !validMuscleRegion(item.muscle,item.muscleRegion))
      || (item.loadType !== undefined && !validLoadType(item.loadType))
      || (item.weightStepKg !== undefined && !validWeightStepKg(item.weightStepKg))
      || (item.favorite !== undefined && typeof item.favorite !== 'boolean')
      || (item.order !== undefined && item.order !== null && !Number.isFinite(item.order))
      || (item.createdAt !== undefined && !validTimestamp(item.createdAt))
      || (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > LIMITS.noteLength))) {
      return null;
    }
    exerciseIds.add(item.id);
    const exercise = {
      id: item.id,
      name: item.name,
      muscle: item.muscle || '',
      favorite: item.favorite === true,
      order: item.order === undefined ? null : item.order,
      createdAt: item.createdAt || new Date().toISOString(),
    };
    if (item.note) exercise.note = item.note;
    if (item.muscleRegion) exercise.muscleRegion = item.muscleRegion;
    if (item.loadType) exercise.loadType = item.loadType;
    if (item.weightStepKg !== undefined) exercise.weightStepKg = item.weightStepKg === null ? null : Math.round(item.weightStepKg * 100) / 100;
    if (item.secondaryMuscles !== undefined) exercise.secondaryMuscles = [...item.secondaryMuscles];
    if (item.executionMarkers !== undefined) {
      const markers=validateExecutionMarkers(item.executionMarkers);
      if (!markers) return null;
      exercise.executionMarkers=markers;
    }
    exercises.push(exercise);
  }

  const workouts = [];
  const workoutIds = new Set();
  for (const item of data.workouts) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'exerciseId', 'date', 'sets', 'note', 'rir', 'templateId', 'templateName', 'loadType', 'exerciseIndex', 'primaryMuscle', 'primaryMuscleRegion', 'secondaryMuscles', 'increaseWeightNext'])
      || !validId(item.id) || workoutIds.has(item.id)
      || !validId(item.exerciseId)
      || !validDateString(item.date)
      || (item.templateId !== undefined && !validId(item.templateId))
      || (item.templateName !== undefined && (!item.templateId || typeof item.templateName !== 'string' || !item.templateName.trim() || item.templateName.length > LIMITS.templateNameLength))
      || (item.loadType !== undefined && !validLoadType(item.loadType))
      || (item.increaseWeightNext !== undefined && typeof item.increaseWeightNext !== 'boolean')
      || (item.primaryMuscle !== undefined && (!validPrimaryMuscle(item.primaryMuscle) || !validSecondaryMuscles(item.secondaryMuscles, item.primaryMuscle)))
      || (item.secondaryMuscles !== undefined && item.primaryMuscle === undefined)
      || (item.primaryMuscleRegion !== undefined && !validMuscleRegion(item.primaryMuscle, item.primaryMuscleRegion))
      || (item.exerciseIndex !== undefined && (!item.templateId || !validExerciseIndex(item.exerciseIndex)))
      || !Array.isArray(item.sets) || item.sets.length < 1 || item.sets.length > LIMITS.setsPerWorkout
      || (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > LIMITS.noteLength))
      || (item.rir !== undefined && item.rir !== null
        && (!Number.isFinite(item.rir) || item.rir < 0 || item.rir > 10))) {
      return null;
    }
    const sets = [];
    for (const set of item.sets) {
      if (!isPlainObject(set)
        || !hasOnlyKeys(set, ['reps', 'weight', 'rir', 'restSeconds'])
        || !Number.isInteger(set.reps) || set.reps < 1 || set.reps > 1000
        || !Number.isFinite(set.weight) || set.weight < 0 || set.weight > 2000
        || (set.restSeconds !== undefined && !validRestSeconds(set.restSeconds))
        || (set.rir !== undefined && set.rir !== null && (!Number.isFinite(set.rir) || set.rir < 0 || set.rir > 10))) {
        return null;
      }
      sets.push({ reps: set.reps, weight: set.weight, ...(set.rir !== undefined && set.rir !== null ? {rir:set.rir} : {}), ...(set.restSeconds !== undefined ? {restSeconds:set.restSeconds} : {}) });
    }
    workoutIds.add(item.id);
    const workout = { id: item.id, exerciseId: item.exerciseId, date: item.date, sets };
    if (item.note) workout.note = item.note;
    if (item.rir !== undefined && item.rir !== null) workout.rir = item.rir;
    if (item.templateId) workout.templateId = item.templateId;
    if (item.templateName) workout.templateName = item.templateName;
    if (item.loadType) workout.loadType = item.loadType;
    if (item.increaseWeightNext !== undefined) workout.increaseWeightNext = item.increaseWeightNext;
    if (item.exerciseIndex !== undefined) workout.exerciseIndex = item.exerciseIndex;
    if (item.primaryMuscle !== undefined) {
      workout.primaryMuscle = item.primaryMuscle;
      workout.secondaryMuscles = [...item.secondaryMuscles];
      if (item.primaryMuscleRegion !== undefined) workout.primaryMuscleRegion = item.primaryMuscleRegion;
    }
    workouts.push(workout);
  }

  const templates = [];
  const templateIds = new Set();
  for (const item of rawTemplates) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'name', 'exerciseIds', 'createdAt', 'updatedAt'])
      || !validId(item.id) || templateIds.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > LIMITS.templateNameLength
      || !validIdList(item.exerciseIds)
      || (item.createdAt !== undefined && !validTimestamp(item.createdAt))
      || (item.updatedAt !== undefined && !validTimestamp(item.updatedAt))) {
      return null;
    }
    templateIds.add(item.id);
    templates.push({
      id: item.id,
      name: item.name,
      exerciseIds: [...item.exerciseIds],
      createdAt: item.createdAt || new Date().toISOString(),
      updatedAt: item.updatedAt || item.createdAt || new Date().toISOString(),
    });
  }

  let activeTemplateSession = null;
  if (data.activeTemplateSession !== undefined && data.activeTemplateSession !== null) {
    const session = data.activeTemplateSession;
    if (!isPlainObject(session)
      || !hasOnlyKeys(session, ['templateId', 'exerciseIds', 'date', 'completedExerciseIds', 'startedAt'])
      || !validId(session.templateId)
      || !validIdList(session.exerciseIds)
      || !validDateString(session.date)
      || !validIdList(session.completedExerciseIds)
      || !validTimestamp(session.startedAt)) {
      return null;
    }
    activeTemplateSession = {
      templateId: session.templateId,
      exerciseIds: [...session.exerciseIds],
      date: session.date,
      completedExerciseIds: [...session.completedExerciseIds],
      startedAt: session.startedAt,
    };
  }

  const selectedExerciseId = data.selectedExerciseId === undefined ? null : data.selectedExerciseId;
  if (selectedExerciseId !== null && !validId(selectedExerciseId)) return null;

  const bodyWeights = [];
  const bodyWeightIds = new Set();
  const bodyWeightDates = new Set();
  for (const item of rawBodyWeights) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'date', 'weight'])
      || !validId(item.id) || bodyWeightIds.has(item.id)
      || !validDateString(item.date) || bodyWeightDates.has(item.date)
      || !Number.isFinite(item.weight) || item.weight < 10 || item.weight > 500) {
      return null;
    }
    bodyWeightIds.add(item.id);
    bodyWeightDates.add(item.date);
    bodyWeights.push({ id: item.id, date: item.date, weight: item.weight });
  }

  return { exercises, workouts, templates, activeTemplateSession, selectedExerciseId, bodyWeights, trainingPhases, cardioEntries, cardioPlans };
}

// --- Handlers ---

async function handleRegister(request, env, ctx) {
  const db = env.DB;
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const email = normalizeEmail(body.value.email);
  const password = body.value.password;
  if (!validEmail(email)) return error(request, 400, 'invalid_email');
  if (!validPassword(password)) return error(request, 400, 'password_too_short');

  const now = Date.now();
  const buckets = [
    { key: await rateBucketKey('register:email', email), ...RATE_LIMITS.registerEmail },
    { key: await rateBucketKey('register:ip', clientIp(request)), ...RATE_LIMITS.registerIp },
  ];
  let retryAfter = 0;
  for (const bucket of buckets) {
    const hit = await rateHit(db, bucket.key, bucket.windowMs, now);
    if (hit.count > bucket.limit) {
      retryAfter = Math.max(retryAfter, Math.ceil((hit.windowStart + bucket.windowMs - now) / 1000));
    }
  }
  await maybeCleanupRateLimits(db, now);
  if (retryAfter > 0) return rateLimited(request, retryAfter);

  // The same status and body for newly created and existing addresses.
  // Never send a token or distinguish a duplicate in the registration response.
  // A new account and its pending verification record are created atomically.
  const salt = randomBytes(SALT_BYTES);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const timestamp = new Date().toISOString();
  const user = { id: crypto.randomUUID(), email, created_at: timestamp, email_verified: 0 };
  const accepted = () => json(request, 202, { ok:true });
  try {
    await db.batch([
      db.prepare(`INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind(user.id, email, bytesToBase64(hash), bytesToBase64(salt), PBKDF2_ITERATIONS, timestamp, timestamp),
      db.prepare('INSERT INTO email_verifications (user_id, created_at) VALUES (?, ?)').bind(user.id,timestamp),
    ]);
  } catch (e) {
    if (String(e && e.message).includes('UNIQUE')) return accepted();
    throw e;
  }
  const work = issueVerification(request,env,user).catch(()=>console.error('verification email issuance failed'));
  if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
  return accepted();
}

async function handleLogin(request, db) {
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const email = normalizeEmail(body.value.email);
  const password = body.value.password;
  if (!validEmail(email) || typeof password !== 'string' || !password || password.length > 256) {
    return error(request, 401, 'invalid_credentials');
  }

  const now = Date.now();
  const buckets = [
    { key: await rateBucketKey('login:email', email), ...RATE_LIMITS.loginEmail },
    { key: await rateBucketKey('login:ip', clientIp(request)), ...RATE_LIMITS.loginIp },
  ];
  const retryAfter = await rateCheck(db, buckets, now);
  if (retryAfter > 0) return rateLimited(request, retryAfter);

  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.created_at, u.password_hash, u.password_salt, u.password_iterations,
       CASE WHEN v.user_id IS NULL OR v.verified_at IS NOT NULL THEN 1 ELSE 0 END AS email_verified
       FROM users u LEFT JOIN email_verifications v ON v.user_id = u.id WHERE u.email = ?`,
    )
    .bind(email)
    .first();
  // Always run PBKDF2 so unknown emails cost the same as wrong passwords.
  const salt = row ? base64ToBytes(row.password_salt) : new Uint8Array(SALT_BYTES);
  const iterations = row ? row.password_iterations : PBKDF2_ITERATIONS;
  const hash = await hashPassword(password, salt, iterations);
  if (!row || !timingSafeEqual(hash, base64ToBytes(row.password_hash))) {
    for (const bucket of buckets) await rateHit(db, bucket.key, bucket.windowMs, now);
    await maybeCleanupRateLimits(db, now);
    return error(request, 401, 'invalid_credentials');
  }

  // Transparently upgrade stored hash parameters (e.g. longer salt, or more
  // iterations if the platform cap ever rises).
  let expectedHash = row.password_hash;
  if (row.password_iterations < PBKDF2_ITERATIONS || salt.length < SALT_BYTES) {
    const newSalt = randomBytes(SALT_BYTES);
    const newHash = await hashPassword(password, newSalt, PBKDF2_ITERATIONS);
    const upgraded = await db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ? AND password_hash = ?')
      .bind(bytesToBase64(newHash), bytesToBase64(newSalt), PBKDF2_ITERATIONS, new Date().toISOString(), row.id, expectedHash)
      .run();
    if (!upgraded.meta.changes) return error(request, 401, 'invalid_credentials');
    expectedHash = bytesToBase64(newHash);
  }
  const session = await createSession(db, row.id, expectedHash);
  if (!session) return error(request, 401, 'invalid_credentials');
  return json(request, 200, { token: session.token, expiresAt: session.expiresAt, user: publicUser(row) });
}

// --- Authenticated account maintenance ---
// Count every reauthentication attempt atomically, including concurrent requests.
async function reauthenticate(request, db, auth, password) {
  const now = Date.now();
  const buckets = [
    { key: await rateBucketKey('account:user', auth.user.id), ...RATE_LIMITS.accountUser },
    { key: await rateBucketKey('account:ip', clientIp(request)), ...RATE_LIMITS.accountIp },
  ];
  let retryAfter = 0;
  for (const bucket of buckets) {
    const hit = await rateHit(db, bucket.key, bucket.windowMs, now);
    if (hit.count > bucket.limit) retryAfter = Math.max(retryAfter,
      Math.ceil((hit.windowStart + bucket.windowMs - now) / 1000));
  }
  await maybeCleanupRateLimits(db, now);
  if (retryAfter) return { response: rateLimited(request, retryAfter) };
  const failed = () => ({ response: error(request, 403, 'invalid_current_password') });
  if (typeof password !== 'string' || !password || password.length > 256) return failed();
  const row = await db.prepare('SELECT password_hash, password_salt, password_iterations FROM users WHERE id = ?')
    .bind(auth.user.id).first();
  if (!row) return failed();
  const hash = await hashPassword(password, base64ToBytes(row.password_salt), row.password_iterations);
  if (!timingSafeEqual(hash, base64ToBytes(row.password_hash))) return failed();
  return { row };
}

async function handleChangePassword(request, db, auth) {
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const { currentPassword, newPassword } = body.value;
  if (!validPassword(newPassword)) return error(request, 400, 'password_too_short');
  const verified = await reauthenticate(request, db, auth, currentPassword);
  if (verified.response) return verified.response;
  const salt = randomBytes(SALT_BYTES);
  const hash = bytesToBase64(await hashPassword(newPassword, salt, PBKDF2_ITERATIONS));
  const now = new Date().toISOString();
  // D1 batch is transactional. The new random hash is also a guard for
  // both revocations, so a failed concurrent update cannot revoke sessions.
  const results = await db.batch([
    db.prepare(`UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ?
      WHERE id = ? AND password_hash = ? AND EXISTS (
        SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = users.id AND expires_at > ?)`)
      .bind(hash, bytesToBase64(salt), PBKDF2_ITERATIONS, now, auth.user.id, verified.row.password_hash, auth.tokenHash, now),
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash != ?
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ?)`)
      .bind(auth.user.id, auth.tokenHash, auth.user.id, hash),
    db.prepare(`DELETE FROM password_reset_tokens WHERE user_id = ?
      AND EXISTS (SELECT 1 FROM users WHERE id = ? AND password_hash = ?)`)
      .bind(auth.user.id, auth.user.id, hash),
  ]);
  if (!results[0].meta.changes) return error(request, 409, 'credentials_changed');
  return json(request, 200, { ok: true });
}

async function handleDeleteAccount(request, db, auth) {
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  if (body.value.confirm !== true) return error(request, 400, 'confirmation_required');
  const verified = await reauthenticate(request, db, auth, body.value.currentPassword);
  if (verified.response) return verified.response;
  // All dependent D1 rows cascade atomically via the existing foreign keys.
  const result = await db.prepare(`DELETE FROM users WHERE id = ? AND password_hash = ?
    AND EXISTS (SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = users.id AND expires_at > ?)`)
    .bind(auth.user.id, verified.row.password_hash, auth.tokenHash, new Date().toISOString()).run();
  if (!result.meta.changes) return error(request, 409, 'credentials_changed');
  return json(request, 200, { ok: true });
}

// --- Email verification ---
// The existing-account migration marks all current rows as verified.
// Absent rows are also grandfathered for registrations in the brief
// migration-to-deploy window; every registration in this Worker is atomic.
async function issueVerification(request, env, user) {
  const db=env.DB;
  const now=Date.now();
  const buckets=[
    {key:await rateBucketKey('verify:user',user.id),...RATE_LIMITS.verifyUser},
    {key:await rateBucketKey('verify:ip',clientIp(request)),...RATE_LIMITS.verifyIp},
  ];
  let retryAfter=0;
  for(const bucket of buckets){
    const hit=await rateHit(db,bucket.key,bucket.windowMs,now);
    if(hit.count>bucket.limit) retryAfter=Math.max(retryAfter,Math.ceil((hit.windowStart+bucket.windowMs-now)/1000));
  }
  await maybeCleanupRateLimits(db,now);
  if(retryAfter) return retryAfter;
  if(!env.BREVO_API_KEY || !env.RESET_FROM_EMAIL) {
    console.error('verification email sender not configured'); return 0;
  }
  const token=bytesToBase64Url(randomBytes(32));
  const tokenHash=await sha256Hex(token);
  const expiresAt=new Date(now+VERIFY_TTL_MS).toISOString();
  const result=await db.prepare(`UPDATE email_verifications SET token_hash=?, expires_at=?
    WHERE user_id=? AND verified_at IS NULL`).bind(tokenHash,expiresAt,user.id).run();
  if(!result.meta.changes) return 0;
  const link=VERIFY_LINK_BASE+encodeURIComponent(token);
  try {
    const response=await fetch(BREVO_SEND_URL,{
      method:'POST',headers:{'api-key':env.BREVO_API_KEY,'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({sender:{name:'Gymlogg',email:env.RESET_FROM_EMAIL},to:[{email:user.email}],
        subject:'Bekräfta din e-postadress för Gymlogg',
        textContent:'Hej!\nBekräfta din e-postadress för Gymlogg: '+link+'\nLänken gäller i 24 timmar och kan bara användas en gång. Om du inte skapade ett konto, ignorera mejlet.',
        htmlContent:'<p>Hej!</p><p>Bekräfta din e-postadress för Gymlogg.</p><p><a href="'+link+'">Bekräfta e-postadress</a></p><p>Länken gäller i 24 timmar och kan bara användas en gång. Om du inte skapade ett konto, ignorera mejlet.</p>'}),
    });
    if(!response.ok) console.error('verification email failed with status',response.status);
  } catch { console.error('verification email failed'); }
  return 0;
}

async function handleVerificationResend(request,env,auth) {
  // Bearer authentication already proves the requester owns this account.
  if(auth.user.email_verified===1) return json(request,200,{ok:true});
  const retry=await issueVerification(request,env,auth.user);
  if(retry) return rateLimited(request,retry);
  return json(request,200,{ok:true});
}

async function handleVerificationConfirm(request,db) {
  const body=await readJsonBody(request);
  const invalid=bodyError(request,body);
  if(invalid) return invalid;
  const token=body.value.token;
  const failure=()=>error(request,400,'invalid_or_expired_verification');
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(token)) return failure();
  const now=new Date().toISOString();
  const result=await db.prepare(`UPDATE email_verifications SET verified_at=?, token_hash=NULL, expires_at=NULL
    WHERE token_hash=? AND verified_at IS NULL AND expires_at>?`)
    .bind(now,await sha256Hex(token),now).run();
  return result.meta.changes===1?json(request,200,{ok:true}):failure();
}

// --- Password reset ---

// Sends the reset email via Brevo. Never throws and never logs the token,
// the link, the recipient or the API key; failures are visible only in
// server-side logs, the client response stays generic either way.
async function sendPasswordResetEmail(env, email, token) {
  if (!env.BREVO_API_KEY || !env.RESET_FROM_EMAIL) {
    console.error('password reset email not sent: BREVO_API_KEY/RESET_FROM_EMAIL not configured');
    return;
  }
  const link = RESET_LINK_BASE + encodeURIComponent(token);
  const textContent = [
    'Hej!',
    '',
    'Du har begärt att återställa lösenordet för ditt Gymlogg-konto.',
    'Öppna länken nedan för att välja ett nytt lösenord:',
    '',
    link,
    '',
    'Länken gäller i 60 minuter och kan bara användas en gång.',
    'Om du begär en ny länk slutar den här att fungera.',
    '',
    'Om du inte har begärt detta kan du ignorera det här mejlet.',
    'Ditt lösenord ändras inte.',
    '',
    'Hälsningar',
    'Gymlogg',
  ].join('\n');
  const htmlContent = [
    '<p>Hej!</p>',
    '<p>Du har begärt att återställa lösenordet för ditt Gymlogg-konto. ',
    'Öppna länken nedan för att välja ett nytt lösenord:</p>',
    `<p><a href="${link}">Återställ lösenordet</a></p>`,
    `<p>${link}</p>`,
    '<p>Länken gäller i 60 minuter och kan bara användas en gång. ',
    'Om du begär en ny länk slutar den här att fungera.</p>',
    '<p>Om du inte har begärt detta kan du ignorera det här mejlet. ',
    'Ditt lösenord ändras inte.</p>',
    '<p>Hälsningar<br>Gymlogg</p>',
  ].join('');
  try {
    const response = await fetch(BREVO_SEND_URL, {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'Gymlogg', email: env.RESET_FROM_EMAIL },
        to: [{ email }],
        subject: 'Återställ ditt lösenord för Gymlogg',
        textContent,
        htmlContent,
      }),
    });
    if (!response.ok) console.error('password reset email failed with status', response.status);
  } catch (e) {
    console.error('password reset email failed', e && e.message);
  }
}

// All request-side work (rate limits, account lookup, token creation, mail).
// Produces no client-visible result: the caller always answers the same
// generic 200, whether the email is unknown/invalid, the request is rate
// limited, or sending fails.
async function processPasswordResetRequest(request, env, body) {
  const db = env.DB;
  const email = body && body.value ? normalizeEmail(body.value.email) : '';

  const now = Date.now();
  const buckets = [
    { key: await rateBucketKey('reset:email', email.slice(0, 254)), ...RATE_LIMITS.resetEmail },
    { key: await rateBucketKey('reset:ip', clientIp(request)), ...RATE_LIMITS.resetIp },
  ];
  let rateLimitedHit = false;
  for (const bucket of buckets) {
    const hit = await rateHit(db, bucket.key, bucket.windowMs, now);
    if (hit.count > bucket.limit) rateLimitedHit = true;
  }
  await maybeCleanupRateLimits(db, now);
  if (rateLimitedHit || !validEmail(email)) return;

  const user = await db
    .prepare('SELECT id, email FROM users WHERE email = ?')
    .bind(email)
    .first();
  const token = bytesToBase64Url(randomBytes(RESET_TOKEN_BYTES));
  const tokenHash = await sha256Hex(token);
  if (!user) return; // Token generated and hashed anyway; nothing stored/sent.

  const createdAt = new Date(now).toISOString();
  const expiresAt = new Date(now + RESET_TOKEN_TTL_MS).toISOString();
  // One active token per user (UNIQUE user_id): inserting replaces any
  // previous token atomically, so old links stop working immediately.
  // Only the SHA-256 hash is stored, never the token itself.
  await db
    .prepare(
      `INSERT INTO password_reset_tokens (token_hash, user_id, created_at, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         token_hash = excluded.token_hash,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
    )
    .bind(tokenHash, user.id, createdAt, expiresAt)
    .run();
  await sendPasswordResetEmail(env, user.email, token);
}

async function handlePasswordResetRequest(request, env, ctx) {
  let body = null;
  try {
    body = await readJsonBody(request);
  } catch {
    body = null;
  }
  if (body && (body.unsupportedMediaType || body.tooLarge || body.invalid)) body = null;
  // Run the work in the background when possible so response timing reveals
  // neither account existence nor whether an email was sent. Without a ctx
  // (e.g. local tests) the same work is awaited; the response is identical.
  const work = processPasswordResetRequest(request, env, body).catch((e) => {
    console.error('password reset request failed', e && e.message);
  });
  if (ctx && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(work);
    } catch {
      await work;
    }
  } else {
    await work;
  }
  return json(request, 200, { ok: true });
}

async function handlePasswordResetConfirm(request, db) {
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const { token, password } = body.value;
  // Unknown, malformed, expired and already-used tokens all get the exact
  // same generic error.
  const genericError = () => error(request, 400, 'invalid_or_expired_token');
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return genericError();

  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare('SELECT user_id, expires_at FROM password_reset_tokens WHERE token_hash = ?')
    .bind(tokenHash)
    .first();
  if (!row) return genericError();
  if (Date.parse(row.expires_at) <= Date.now()) {
    await db.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').bind(tokenHash).run();
    return genericError();
  }
  // Validate the password before claiming the token, so a too-short password
  // does not burn the (single-use) link.
  if (!validPassword(password)) return error(request, 400, 'password_too_short');

  const salt = randomBytes(SALT_BYTES);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  // Atomically claim the token: exactly one confirm can win, even in parallel.
  const claimed = await db
    .prepare('DELETE FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ? RETURNING user_id')
    .bind(tokenHash, new Date().toISOString())
    .first();
  if (!claimed) return genericError();

  const userId = claimed.user_id;
  await db
    .prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ?')
    .bind(bytesToBase64(hash), bytesToBase64(salt), PBKDF2_ITERATIONS, new Date().toISOString(), userId)
    .run();
  // Remove any other reset tokens and log out every existing session.
  await db.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  return json(request, 200, { ok: true });
}

// --- Encrypted revision history / mixed-format primary data ---
async function syncEncryptionKey(env) {
  const value=typeof env.SYNC_ENCRYPTION_KEY==='string'?env.SYNC_ENCRYPTION_KEY.trim():'';
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('encryption unavailable');
  const bytes=base64ToBytes(value);
  if (bytes.length!==32 || bytesToBase64(bytes)!==value) throw new Error('encryption unavailable');
  return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);
}
function syncAad(userId,revision) {
  return encoder.encode(JSON.stringify(['gymlogg-sync',1,userId,revision]));
}
function syncBytes(value) {
  if (Array.isArray(value)) return Uint8Array.from(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  throw new Error('invalid stored sync frame');
}
function syncBinding(value) {
  return typeof value==='string'?value:syncBytes(value).slice().buffer;
}
async function encryptSync(serialized,userId,revision,key) {
  const plain=encoder.encode(serialized);
  if (plain.length>MAX_D1_SYNC_BYTES) throw new Error('sync data exceeds storage limit');
  const iv=randomBytes(SYNC_IV_BYTES);
  const cipher=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:syncAad(userId,revision),tagLength:128},key,plain));
  const frame=new Uint8Array(SYNC_MAGIC.length+iv.length+cipher.length);
  frame.set(SYNC_MAGIC); frame.set(iv,SYNC_MAGIC.length); frame.set(cipher,SYNC_MAGIC.length+iv.length);
  return frame.buffer;
}
async function decryptSync(value,userId,revision,key) {
  const bytes=syncBytes(value), offset=SYNC_MAGIC.length+SYNC_IV_BYTES;
  if (bytes.length<offset+SYNC_TAG_BYTES || !timingSafeEqual(bytes.subarray(0,SYNC_MAGIC.length),SYNC_MAGIC))
    throw new Error('invalid stored sync frame');
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(SYNC_MAGIC.length,offset),
    additionalData:syncAad(userId,revision),tagLength:128},key,bytes.subarray(offset));
  return new TextDecoder('utf-8',{fatal:true}).decode(plain);
}
async function verifiedSyncKey(env) {
  const key=await syncEncryptionKey(env),db=env.DB;
  const sentinelId='gymlogg-key-check',sentinel='gymlogg-key-check-v1';
  let row=await db.prepare('SELECT data FROM sync_key_check WHERE id=1').first();
  if (!row) {
    // Bootstrap only before any protected user row exists. Never silently
    // recreate a lost sentinel with a possibly different secret.
    const frame=await encryptSync(sentinel,sentinelId,1,key);
    await db.prepare(`INSERT OR IGNORE INTO sync_key_check(id,data)
      SELECT 1,? WHERE NOT EXISTS(SELECT 1 FROM sync_versions)`).bind(frame).run();
    row=await db.prepare('SELECT data FROM sync_key_check WHERE id=1').first();
  }
  if (!row || await decryptSync(row.data,sentinelId,1,key)!==sentinel) throw new Error('encryption unavailable');
  return key;
}
function validatedStoredSync(serialized) {
  // A corrupt/invalid row must NOT look like an empty cloud or be silently
  // overwritten. Old valid JSON is accepted by the current schema whitelist.
  const validated=validateSyncData(JSON.parse(serialized));
  if (!validated) throw new Error('stored sync data invalid');
  return validated;
}
async function decodeSyncRow(row,env,userId,key=undefined) {
  const serialized=typeof row.data==='string'?row.data:
    await decryptSync(row.data,userId,row.revision,key||await syncEncryptionKey(env));
  return {serialized,data:validatedStoredSync(serialized)};
}
async function readCurrentSync(db,userId) {
  return db.prepare(`SELECT s.data,s.revision,s.updated_at,v.data AS protected_data
    FROM sync_data s LEFT JOIN sync_versions v ON v.user_id=s.user_id AND v.revision=s.revision
    WHERE s.user_id=?`).bind(userId).first();
}
async function protectedCurrent(row,env,userId,key) {
  const decoded=await decodeSyncRow(row,env,userId,key);
  let frame;
  if (row.protected_data!==null && row.protected_data!==undefined) {
    // Reject a lost/wrong key or corrupt backup before overwriting primary.
    const backup=await decryptSync(row.protected_data,userId,row.revision,key);
    if (backup!==decoded.serialized) throw new Error('current backup mismatch');
    frame=syncBinding(row.protected_data);
  } else {
    frame=typeof row.data==='string'?await encryptSync(decoded.serialized,userId,row.revision,key):syncBinding(row.data);
  }
  return {...decoded,frame};
}
async function handleGetSync(request,env,userId) {
  const row=await env.DB.prepare('SELECT data,revision,updated_at FROM sync_data WHERE user_id=?').bind(userId).first();
  if (!row) return json(request,200,{data:null,revision:0,updatedAt:null});
  return json(request,200,{data:(await decodeSyncRow(row,env,userId)).data,revision:row.revision,updatedAt:row.updated_at});
}
async function conflictResponse(request,env,userId) {
  const row=await env.DB.prepare('SELECT data,revision,updated_at FROM sync_data WHERE user_id=?').bind(userId).first();
  return error(request,409,'revision_conflict',{revision:row?.revision??0,
    data:row?(await decodeSyncRow(row,env,userId)).data:null,updatedAt:row?.updated_at??null});
}
function utcDay(ms=Date.now()) { return new Date(ms).toISOString().slice(0,10); }
function versionPruneStatement(db,userId,day,newRevision,nextPrimary,now) {
  // Do not discard any old versions before today's daily snapshot completes.
  // Daily references always win over the latest-N pruning.
  return db.prepare(`DELETE FROM sync_versions WHERE user_id=?
    AND revision < COALESCE((SELECT revision FROM sync_versions WHERE user_id=? ORDER BY revision DESC LIMIT 1 OFFSET ${SYNC_VERSION_LIMIT-1}),0)
    AND NOT EXISTS (SELECT 1 FROM sync_daily d WHERE d.user_id=sync_versions.user_id AND d.revision=sync_versions.revision)
    AND EXISTS (SELECT 1 FROM sync_backup_runs WHERE day=?)
    AND EXISTS (SELECT 1 FROM sync_data WHERE user_id=? AND revision=? AND data=? AND updated_at=?)`).bind(userId,userId,day,userId,newRevision,nextPrimary,now);
}
async function commitProtectedSync(request,env,auth,current,prior,serialized,newRevision,key,passwordHash=null,sourceRevision=null) {
  const db=env.DB,userId=auth.user.id,now=new Date().toISOString();
  const nextFrame=await encryptSync(serialized,userId,newRevision,key);
  // Even an accidental redeploy of stage A may not downgrade an existing
  // encrypted primary row. The stage-B release must never be rolled back.
  const nextPrimary=ENCRYPT_PRIMARY || (current && typeof current.data!=='string')?nextFrame:serialized;
  const guard=`EXISTS (SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?)
    AND EXISTS (SELECT 1 FROM users WHERE id=? AND (? IS NULL OR password_hash=?))`;
  const authArgs=[auth.tokenHash,userId,now,userId,passwordHash,passwordHash];
  // For restore, a concurrent pruning operation cannot remove the selected
  // source between its authenticated read and this atomic commit.
  const sourceGuard=sourceRevision===null?'': ' AND EXISTS (SELECT 1 FROM sync_versions WHERE user_id=? AND revision=?)';
  const sourceArgs=sourceRevision===null?[]:[userId,sourceRevision];
  const statements=[];
  let changeIndex;
  if (current) {
    const expected='user_id=? AND revision=? AND data=?';
    const args=[userId,current.revision,syncBinding(current.data)];
    // D1 executes this batch transactionally. Both the old and new snapshot
    // are inserted before the primary UPDATE under the exact SAME CAS and
    // authentication predicates. No update can commit without its backup.
    statements.push(db.prepare(`INSERT OR IGNORE INTO sync_versions(user_id,revision,data,updated_at)
      SELECT user_id,revision,?,updated_at FROM sync_data WHERE ${expected} AND ${guard}${sourceGuard}`)
      .bind(prior.frame,...args,...authArgs,...sourceArgs));
    statements.push(db.prepare(`INSERT INTO sync_versions(user_id,revision,data,updated_at)
      SELECT user_id,?,?,? FROM sync_data WHERE ${expected} AND ${guard}${sourceGuard}`)
      .bind(newRevision,nextFrame,now,...args,...authArgs,...sourceArgs));
    changeIndex=2;
    statements.push(db.prepare(`UPDATE sync_data SET data=?,revision=?,updated_at=?
      WHERE ${expected} AND ${guard}${sourceGuard}`)
      .bind(nextPrimary,newRevision,now,...args,...authArgs,...sourceArgs));
  } else {
    const absent=' AND NOT EXISTS(SELECT 1 FROM sync_data WHERE user_id=?)';
    statements.push(db.prepare(`INSERT INTO sync_versions(user_id,revision,data,updated_at)
      SELECT ?,?,?,? WHERE ${guard}${sourceGuard}${absent}`)
      .bind(userId,newRevision,nextFrame,now,...authArgs,...sourceArgs,userId));
    changeIndex=1;
    statements.push(db.prepare(`INSERT INTO sync_data(user_id,data,revision,updated_at)
      SELECT ?,?,?,? WHERE ${guard}${sourceGuard}${absent}`)
      .bind(userId,nextPrimary,newRevision,now,...authArgs,...sourceArgs,userId));
  }
  statements.push(versionPruneStatement(db,userId,utcDay(),newRevision,nextPrimary,now));
  let results;
  try { results=await db.batch(statements); }
  catch (error) {
    // The entire batch rolled back. Only treat a concurrently changed primary
    // as a revision conflict; quota/constraint failures remain fail-closed.
    const fresh=await db.prepare('SELECT revision FROM sync_data WHERE user_id=?').bind(userId).first();
    if ((fresh?.revision??0)!==(current?.revision??0)) return conflictResponse(request,env,userId);
    throw error;
  }
  if (results[changeIndex].meta?.changes!==1) return conflictResponse(request,env,userId);
  return json(request,200,{ok:true,revision:newRevision,updatedAt:now});
}

// Installed clients write full snapshots. Older versions do not know all
// optional fields, so preserve only the metadata that they cannot express,
// and only for still-present records with the same stable identity.
// v2 can deliberately clear v2 fields; v3 can deliberately clear v3 fields.
function retainNewFieldsOnLegacyWrite(incoming, previous, dataSchemaVersion) {
  const knowsV2 = [2,3,4,5,6,7,8,9,10].includes(dataSchemaVersion);
  const knowsV3 = [3,4,5,6,7,8,9,10].includes(dataSchemaVersion);
  const knowsV4 = [4,5,6,7,8,9,10].includes(dataSchemaVersion);
  // Whole collections are unknown to legacy clients. An older client can
  // update its strength/bodyweight data, but cannot delete these arrays.
  if (![5,6,7,8,9,10].includes(dataSchemaVersion)) {
    incoming.trainingPhases = previous.trainingPhases ?? [];
    incoming.cardioEntries = previous.cardioEntries ?? [];
  }
  if (![6,7,8,9,10].includes(dataSchemaVersion)) {
    incoming.cardioPlans = previous.cardioPlans ?? [];
    if (dataSchemaVersion === 5) {
      // v5 may edit or delete cardio entries, but it does not know links.
      // Keep existing links only if the stable entry ID and date match.
      const priorEntries = new Map((previous.cardioEntries || []).map(entry=>[entry.id,entry]));
      for (const entry of incoming.cardioEntries) {
        delete entry.planId; delete entry.templateId; delete entry.templateName;
        const old = priorEntries.get(entry.id);
        if (old?.date === entry.date) Object.assign(entry,cardioEntryLinks(old));
      }
    }
  }
  if (dataSchemaVersion === 6) {
    const oldPlans=new Map((previous.cardioPlans||[]).map(plan=>[plan.id,plan]));
    for (const plan of incoming.cardioPlans) {
      delete plan.templateDays;
      const restrictions=(oldPlans.get(plan.id)?.templateDays||[]).filter(rule=>plan.templateIds.includes(rule.templateId));
      if (restrictions.length) plan.templateDays=restrictions;
    }
  }
  const priorExercises = new Map((previous.exercises || []).map(item=>[item.id,item]));
  for (const exercise of incoming.exercises) {
    const old = priorExercises.get(exercise.id);
    // Only v8 and later supported clients may change/reset weightStepKg;
    // absence still preserves it.
    // An older installed client may have rewritten its local DB.
    // Match stable IDs only, never resurrect deleted exercises.
    if (exercise.weightStepKg === undefined && old?.weightStepKg !== undefined)
      exercise.weightStepKg = old.weightStepKg;
    // v9 and later supported clients can explicitly replace or clear markers.
    // Earlier/unknown versions are stripped before this merge; omission
    // is preserved even in v9/v10.
    if (exercise.executionMarkers === undefined && old?.executionMarkers !== undefined)
      exercise.executionMarkers = old.executionMarkers;
    if (!knowsV2 && !exercise.muscleRegion && old?.muscle === exercise.muscle && old.muscleRegion) exercise.muscleRegion = old.muscleRegion;
    if (!knowsV4 && exercise.secondaryMuscles === undefined && validPrimaryMuscle(exercise.muscle) && Array.isArray(old?.secondaryMuscles))
      exercise.secondaryMuscles = old.secondaryMuscles.filter(group => group !== exercise.muscle);
    if (!knowsV3 && exercise.loadType === undefined && old?.loadType !== undefined) exercise.loadType = old.loadType;
  }
  const priorWorkouts = new Map((previous.workouts || []).map(item=>[item.id,item]));
  // The optional reminder belongs to a specific saved exercise log. Only
  // schema10 can author it; omitted values (including old local rewrites)
  // preserve a prior explicit boolean on that same stable identity.
  for (const workout of incoming.workouts) {
    const old = priorWorkouts.get(workout.id);
    if (old?.exerciseId === workout.exerciseId && workout.increaseWeightNext === undefined
      && old.increaseWeightNext !== undefined) workout.increaseWeightNext = old.increaseWeightNext;
  }
  if (knowsV4) return incoming; // supported v4+ clients know the older workout metadata
  for (const workout of incoming.workouts) {
    const old = priorWorkouts.get(workout.id);
    if (!old || old.exerciseId !== workout.exerciseId) continue;
    // Editing a historical date keeps the same workout id. The v3 load
    // snapshot still belongs to that record, not today's exercise setting.
    if (!knowsV3 && workout.loadType === undefined && old.loadType !== undefined) workout.loadType = old.loadType;
    if (!knowsV2 && old.date === workout.date && !workout.templateId && old.templateId) {
      workout.templateId = old.templateId;
      if (old.templateName) workout.templateName = old.templateName;
    }
    // A v2 client may move/clear a template reference, but can't supply
    // the exercise position. Never attach the old index to a different
    // template (or to independent workouts).
    if (!knowsV3 && workout.exerciseIndex === undefined && workout.templateId
      && workout.templateId === old.templateId && old.exerciseIndex !== undefined) workout.exerciseIndex = old.exerciseIndex;
    if (!knowsV4 && workout.primaryMuscle === undefined && old.primaryMuscle !== undefined) {
      workout.primaryMuscle = old.primaryMuscle;
      workout.secondaryMuscles = [...old.secondaryMuscles];
      if (old.primaryMuscleRegion !== undefined) workout.primaryMuscleRegion = old.primaryMuscleRegion;
    }
    if (knowsV4) continue;
    const previousSets=old.sets||[];
    const same=(a,b)=>a && b && a.reps===b.reps && a.weight===b.weight;
    // Keep v2's established RIR policy. Rest is new to v4; when set order
    // or count changed, preserve it only for an unambiguous exact match.
    const compatiblePrefix = workout.sets.slice(0,Math.min(previousSets.length,workout.sets.length)).every((set,i)=>same(set,previousSets[i]));
    const entireSequence = previousSets.length === workout.sets.length && compatiblePrefix;
    workout.sets.forEach((set,index)=>{
      const before=previousSets[index];
      if (!knowsV2 && old.date === workout.date && (previousSets.length === workout.sets.length || compatiblePrefix)
          && same(set,before) && set.rir===undefined && before.rir!==undefined) set.rir=before.rir;
      if (set.restSeconds !== undefined) return;
      let restSource = entireSequence ? before : undefined;
      if (!entireSequence) {
        const oldMatches = previousSets.filter(candidate=>same(set,candidate));
        const newMatches = workout.sets.filter(candidate=>same(set,candidate));
        if (oldMatches.length===1 && newMatches.length===1) restSource=oldMatches[0];
      }
      if (restSource?.restSeconds !== undefined) set.restSeconds=restSource.restSeconds;
    });
  }
  return incoming;
}

async function handlePutSync(request,env,auth) {
  const db=env.DB,userId=auth.user.id;
  const body=await readJsonBody(request);
  const invalid=bodyError(request,body);
  if (invalid) return invalid;
  const {data,baseRevision,dataSchemaVersion}=body.value;
  if (data===undefined) return error(request,400,'missing_data');
  if (!Number.isSafeInteger(baseRevision)||baseRevision<0||baseRevision>=Number.MAX_SAFE_INTEGER)
    return error(request,400,'invalid_base_revision');
  let validated=validateSyncData(data);
  if (!validated) return error(request,400,'invalid_data');
  // Earlier (and unknown future schema declarations) cannot express an
  // authoritative change to new fields. Strip pass-through values, then
  // retain existing preferences/history for still-present stable IDs.
  for (const exercise of validated.exercises) {
    if (![8,9,10].includes(dataSchemaVersion)) delete exercise.weightStepKg;
    if (![9,10].includes(dataSchemaVersion)) delete exercise.executionMarkers;
  }
  if (dataSchemaVersion !== 10) for (const workout of validated.workouts) delete workout.increaseWeightNext;
  const current=await readCurrentSync(db,userId);
  if ((current?.revision??0)!==baseRevision) return conflictResponse(request,env,userId);
  // A missing primary with surviving history is recoverable only explicitly,
  // not by an old/new client silently starting a new revision sequence.
  if (!current && await db.prepare('SELECT revision FROM sync_versions WHERE user_id=? LIMIT 1').bind(userId).first())
    return error(request,409,'restore_required');
  const key=await verifiedSyncKey(env); // fail closed before any mutation
  const prior=current?await protectedCurrent(current,env,userId,key):null;
  if (prior) {
    validated=validateSyncData(retainNewFieldsOnLegacyWrite(validated,prior.data,dataSchemaVersion));
    if (!validated) return error(request,400,'invalid_data');
  }
  const serialized=JSON.stringify(validated);
  if (encoder.encode(serialized).length>MAX_D1_SYNC_BYTES) return error(request,413,'payload_too_large');
  return commitProtectedSync(request,env,auth,current,prior,serialized,baseRevision+1,key);
}

async function handleGetBackups(request,env,userId) {
  const db=env.DB;
  const current=await db.prepare('SELECT revision FROM sync_data WHERE user_id=?').bind(userId).first();
  const versions=await db.prepare('SELECT revision,updated_at FROM sync_versions WHERE user_id=? ORDER BY revision DESC').bind(userId).all();
  const daily=await db.prepare('SELECT day,revision FROM sync_daily WHERE user_id=? ORDER BY day DESC').bind(userId).all();
  const byVersion=new Map();
  for (const row of daily.results||[]) {
    if (!byVersion.has(row.revision)) byVersion.set(row.revision,[]);
    byVersion.get(row.revision).push(row.day);
  }
  return json(request,200,{currentRevision:current?.revision??0,items:(versions.results||[]).map(row=>({
    revision:row.revision,updatedAt:row.updated_at,days:byVersion.get(row.revision)||[]
  }))});
}

async function handleRestoreSync(request,env,auth) {
  const db=env.DB,userId=auth.user.id;
  const body=await readJsonBody(request),invalid=bodyError(request,body);
  if (invalid) return invalid;
  const {sourceRevision,baseRevision,currentPassword,confirm,dataSchemaVersion}=body.value;
  if (confirm!==true) return error(request,400,'confirmation_required');
  if (!Number.isSafeInteger(baseRevision)||baseRevision<0||baseRevision>=Number.MAX_SAFE_INTEGER)
    return error(request,400,'invalid_base_revision');
  if (!Number.isSafeInteger(sourceRevision)||sourceRevision<1)
    return error(request,400,'invalid_source_revision');
  const verified=await reauthenticate(request,db,auth,currentPassword);
  if (verified.response) return verified.response;
  const current=await readCurrentSync(db,userId);
  if ((current?.revision??0)!==baseRevision) return conflictResponse(request,env,userId);
  const source=await db.prepare('SELECT data,revision,updated_at FROM sync_versions WHERE user_id=? AND revision=?').bind(userId,sourceRevision).first();
  if (!source) return error(request,404,'backup_not_found');
  const key=await verifiedSyncKey(env), prior=current?await protectedCurrent(current,env,userId,key):null;
  const snapshot=validatedStoredSync(await decryptSync(source.data,userId,source.revision,key));
  // Restoring is an explicit, authenticated snapshot operation. A v9/v10
  // client knows about marker history and can restore it exactly, even to
  // a pre-v9 snapshot. A legacy client cannot silently replace or erase
  // marker history on still-present exercise IDs. Restoring/deleting
  // whole exercises remains unchanged (including restoring an absent ID).
  if (![9,10].includes(dataSchemaVersion) && prior) {
    const currentById=new Map(prior.data.exercises.map(exercise=>[exercise.id,exercise]));
    for (const exercise of snapshot.exercises) {
      const old=currentById.get(exercise.id);
      if (!old) continue;
      if (old.executionMarkers === undefined) delete exercise.executionMarkers;
      else exercise.executionMarkers=old.executionMarkers;
    }
  }
  // A v10 restore deliberately restores the reminder exactly (including
  // its absence in an older snapshot). Legacy clients cannot replace or
  // clear the current reminder on a still-present workout identity.
  if (dataSchemaVersion !== 10 && prior) {
    const currentById=new Map(prior.data.workouts.map(workout=>[workout.id,workout]));
    for (const workout of snapshot.workouts) {
      const old=currentById.get(workout.id);
      if (!old || old.exerciseId !== workout.exerciseId) continue;
      if (old.increaseWeightNext === undefined) delete workout.increaseWeightNext;
      else workout.increaseWeightNext=old.increaseWeightNext;
    }
  }
  const serialized=JSON.stringify(snapshot);
  if (encoder.encode(serialized).length>MAX_D1_SYNC_BYTES) return error(request,413,'payload_too_large');
  const latest=await db.prepare('SELECT MAX(revision) AS revision FROM sync_versions WHERE user_id=?').bind(userId).first();
  const newRevision=Math.max(baseRevision,latest?.revision??0)+1;
  if (!Number.isSafeInteger(newRevision)) return error(request,400,'invalid_base_revision');
  return commitProtectedSync(request,env,auth,current,prior,serialized,newRevision,key,verified.row.password_hash,sourceRevision);
}

// Cron frequency: every 5 minutes. Each invocation backfills/migrates at most
// one account, and the first complete run of a UTC day makes a SQL-only daily
// snapshot. Re-running is safe; missed dates are never fabricated.
async function backfillSyncVersion(env,key) {
  const db=env.DB;
  const row=await db.prepare(`SELECT s.user_id,s.data,s.revision,s.updated_at FROM sync_data s
    WHERE NOT EXISTS(SELECT 1 FROM sync_versions v WHERE v.user_id=s.user_id AND v.revision=s.revision)
    ORDER BY s.user_id LIMIT 1`).first();
  if (!row) return;
  const decoded=await decodeSyncRow(row,env,row.user_id,key);
  const frame=typeof row.data==='string'?await encryptSync(decoded.serialized,row.user_id,row.revision,key):syncBinding(row.data);
  // CAS protects against a concurrent account save/delete during crypto.
  await db.prepare(`INSERT OR IGNORE INTO sync_versions(user_id,revision,data,updated_at)
    SELECT user_id,revision,?,updated_at FROM sync_data WHERE user_id=? AND revision=? AND data=?`)
    .bind(frame,row.user_id,row.revision,syncBinding(row.data)).run();
}
async function migrateOnePrimary(env,key) {
  const db=env.DB;
  const row=await db.prepare(`SELECT s.user_id,s.data,s.revision,s.updated_at,v.data AS protected_data
    FROM sync_data s JOIN sync_versions v ON v.user_id=s.user_id AND v.revision=s.revision
    WHERE typeof(s.data)='text' ORDER BY s.user_id LIMIT 1`).first();
  if (!row) return;
  // Decrypt and compare its existing verified backup before replacing TEXT.
  // Preserve exact revision/timestamp and CAS the original plaintext bytes.
  const prior=await protectedCurrent(row,env,row.user_id,key);
  await db.prepare(`UPDATE sync_data SET data=? WHERE user_id=? AND revision=? AND data=? AND typeof(data)='text'`)
    .bind(prior.frame,row.user_id,row.revision,row.data).run();
}
async function makeDailySnapshot(env,scheduledTime) {
  const db=env.DB,day=utcDay(scheduledTime),cutoff=utcDay(scheduledTime-(SYNC_DAILY_LIMIT-1)*86400000);
  if (await db.prepare('SELECT day FROM sync_backup_runs WHERE day=?').bind(day).first()) return;
  // All SQL runs inside one D1 batch. No history is pruned unless ALL current
  // rows have a protected matching revision and the daily capture succeeds.
  const complete=`NOT EXISTS(SELECT 1 FROM sync_data s WHERE NOT EXISTS(
    SELECT 1 FROM sync_versions v WHERE v.user_id=s.user_id AND v.revision=s.revision))`;
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO sync_daily(user_id,day,revision)
      SELECT s.user_id,?,s.revision FROM sync_data s WHERE ${complete}`).bind(day),
    db.prepare(`INSERT OR IGNORE INTO sync_backup_runs(day,completed_at) SELECT ?,? WHERE ${complete}`)
      .bind(day,new Date().toISOString()),
    db.prepare('DELETE FROM sync_daily WHERE day<? AND EXISTS(SELECT 1 FROM sync_backup_runs WHERE day=?)').bind(cutoff,day),
    db.prepare(`DELETE FROM sync_versions WHERE revision < COALESCE(
      (SELECT v.revision FROM sync_versions v WHERE v.user_id=sync_versions.user_id ORDER BY v.revision DESC LIMIT 1 OFFSET ${SYNC_VERSION_LIMIT-1}),0)
      AND NOT EXISTS(SELECT 1 FROM sync_daily d WHERE d.user_id=sync_versions.user_id AND d.revision=sync_versions.revision)
      AND EXISTS(SELECT 1 FROM sync_backup_runs WHERE day=?)`).bind(day),
    db.prepare('DELETE FROM sync_backup_runs WHERE day<? AND EXISTS(SELECT 1 FROM sync_backup_runs WHERE day=?)').bind(cutoff,day),
  ]);
}
async function scheduledBackup(env,scheduledTime) {
  const key=await verifiedSyncKey(env);
  await backfillSyncVersion(env,key);
  await makeDailySnapshot(env,scheduledTime);
  if (ENCRYPT_PRIMARY) await migrateOnePrimary(env,key);
}

const ROUTES = {
  '/auth/register': ['POST'],
  '/auth/login': ['POST'],
  '/auth/password-reset/request': ['POST'],
  '/auth/password-reset/confirm': ['POST'],
  '/auth/logout': ['POST'],
  '/auth/verify/resend': ['POST'],
  '/auth/verify/confirm': ['POST'],
  '/auth/change-password': ['POST'],
  '/auth/delete-account': ['POST'],
  '/me': ['GET'],
  '/sync': ['GET', 'PUT'],
  '/sync/backups': ['GET'],
  '/sync/restore': ['POST'],
};

export default {
  async scheduled(controller,env,ctx) {
    ctx.waitUntil(scheduledBackup(env,controller.scheduledTime).catch(()=>{
      console.error('Scheduled sync backup failed'); throw new Error('Scheduled sync backup failed');
    }));
  },
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') {
      if (request.headers.get('Origin') !== ALLOWED_ORIGIN) return error(request, 403, 'origin_not_allowed');
      return new Response(null, {
        status: 204,
        headers: { ...SECURITY_HEADERS, ...corsHeaders(request) },
      });
    }
    if (!env || !env.DB) return error(request, 500, 'server_misconfigured');
    if (!ROUTES[path]) return error(request, 404, 'not_found');
    if (!ROUTES[path].includes(request.method)) {
      return error(request, 405, 'method_not_allowed', null, { Allow: ROUTES[path].join(', ') });
    }

    try {
      if (path === '/auth/register') return await handleRegister(request, env, ctx);
      if (path === '/auth/login') return await handleLogin(request, env.DB);
      if (path === '/auth/password-reset/request') return await handlePasswordResetRequest(request, env, ctx);
      if (path === '/auth/password-reset/confirm') return await handlePasswordResetConfirm(request, env.DB);
      if (path === '/auth/verify/confirm') return await handleVerificationConfirm(request,env.DB);

      const auth = await authenticate(request, env.DB);
      if (!auth) return error(request, 401, 'unauthorized');

      if (path === '/auth/verify/resend') return await handleVerificationResend(request,env,auth);
      if (path.startsWith('/sync') && auth.user.email_verified !== 1) return error(request,403,'email_not_verified');
      if (path === '/auth/change-password') return await handleChangePassword(request, env.DB, auth);
      if (path === '/auth/delete-account') return await handleDeleteAccount(request, env.DB, auth);
      if (path === '/auth/logout') {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
        return json(request, 200, { ok: true });
      }
      if (path === '/me') return json(request, 200, { user: publicUser(auth.user) });
      if (path === '/sync' && request.method === 'GET') return await handleGetSync(request,env,auth.user.id);
      if (path === '/sync' && request.method === 'PUT') return await handlePutSync(request,env,auth);
      if (path === '/sync/backups') return await handleGetBackups(request,env,auth.user.id);
      if (path === '/sync/restore') return await handleRestoreSync(request,env,auth);
      return error(request, 404, 'not_found');
    } catch (e) {
      // Server-side log only; the client always gets a generic code.
      console.error('sync-worker operation failed');
      return error(request, 500, 'internal_error');
    }
  },
};
