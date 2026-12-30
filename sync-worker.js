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
//   PUT  /sync          (Bearer token) {data, baseRevision}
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
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB HTTP
const MAX_D1_SYNC_BYTES = 1_999_700; // leave room for D1 row metadata and AEAD overhead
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
  'exercises', 'workouts', 'templates', 'activeTemplateSession', 'selectedExerciseId', 'bodyWeights',
]);
const LIMITS = {
  exercises: 2000,
  workouts: 20000,
  templates: 500,
  bodyWeights: 5000,
  setsPerWorkout: 100,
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

  const exercises = [];
  const exerciseIds = new Set();
  for (const item of data.exercises) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'name', 'muscle', 'favorite', 'order', 'createdAt', 'note'])
      || !validId(item.id) || exerciseIds.has(item.id)
      || typeof item.name !== 'string' || !item.name.trim() || item.name.length > LIMITS.nameLength
      || (item.muscle !== undefined && (typeof item.muscle !== 'string' || item.muscle.length > LIMITS.muscleLength))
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
    exercises.push(exercise);
  }

  const workouts = [];
  const workoutIds = new Set();
  for (const item of data.workouts) {
    if (!isPlainObject(item)
      || !hasOnlyKeys(item, ['id', 'exerciseId', 'date', 'sets', 'note', 'rir'])
      || !validId(item.id) || workoutIds.has(item.id)
      || !validId(item.exerciseId)
      || !validDateString(item.date)
      || !Array.isArray(item.sets) || item.sets.length < 1 || item.sets.length > LIMITS.setsPerWorkout
      || (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > LIMITS.noteLength))
      || (item.rir !== undefined && item.rir !== null
        && (!Number.isFinite(item.rir) || item.rir < 0 || item.rir > 10))) {
      return null;
    }
    const sets = [];
    for (const set of item.sets) {
      if (!isPlainObject(set)
        || !hasOnlyKeys(set, ['reps', 'weight'])
        || !Number.isInteger(set.reps) || set.reps < 1 || set.reps > 1000
        || !Number.isFinite(set.weight) || set.weight < 0 || set.weight > 2000) {
        return null;
      }
      sets.push({ reps: set.reps, weight: set.weight });
    }
    workoutIds.add(item.id);
    const workout = { id: item.id, exerciseId: item.exerciseId, date: item.date, sets };
    if (item.note) workout.note = item.note;
    if (item.rir !== undefined && item.rir !== null) workout.rir = item.rir;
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

  return { exercises, workouts, templates, activeTemplateSession, selectedExerciseId, bodyWeights };
}

// Stored data was validated on write; re-validate on read so nothing outside
// the whitelist can ever be returned, even from rows written by older code.
// If a legacy row fails full validation, fall back to whitelisted top-level
// keys only rather than leaking unknown fields or dropping the user's data.
function parseStoredSyncData(serialized) {
  let parsed = null;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return null;
  }
  const validated = validateSyncData(parsed);
  if (validated) return validated;
  if (!isPlainObject(parsed)) return null;
  const filtered = {};
  for (const key of SYNC_TOP_LEVEL_KEYS) {
    if (key in parsed) filtered[key] = parsed[key];
  }
  return filtered;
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

// --- Authenticated encryption at rest (AES-256-GCM, versioned binary frame) ---
// No schema rewrite: SQLite's existing TEXT-affinity column can also hold BLOBs.
// A binary frame avoids base64 inflation and permits old plaintext JSON reads.
// AAD binds ciphertext to its user and revision, preventing row substitution.
const SYNC_MAGIC = encoder.encode('GLG1');
const BACKUP_MAGIC = encoder.encode('GLB1');
const IV_BYTES = 12, TAG_BYTES = 16;

async function encryptionKey(env) {
  const value = typeof env.SYNC_ENCRYPTION_KEY === 'string' ? env.SYNC_ENCRYPTION_KEY.trim() : '';
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('encryption key is not configured correctly');
  const bytes = base64ToBytes(value);
  if (bytes.length !== 32) throw new Error('encryption key is not configured correctly');
  return crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['encrypt','decrypt']);
}

async function encryptFrame(plain,magic,aad,env) {
  const iv=randomBytes(IV_BYTES);
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(aad),tagLength:128},await encryptionKey(env),plain));
  const frame=new Uint8Array(magic.length+IV_BYTES+ciphertext.length);
  frame.set(magic);frame.set(iv,magic.length);frame.set(ciphertext,magic.length+IV_BYTES);
  return frame;
}

async function decryptFrame(bytes,magic,aad,env) {
  if(bytes.length<magic.length+IV_BYTES+TAG_BYTES || !timingSafeEqual(bytes.subarray(0,magic.length),magic)) throw new Error('invalid encrypted frame');
  const iv=bytes.subarray(magic.length,magic.length+IV_BYTES);
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:encoder.encode(aad),tagLength:128},await encryptionKey(env),bytes.subarray(magic.length+IV_BYTES)));
}

function syncAad(userId,revision) { return JSON.stringify(['gymlogg-sync',1,userId,revision]); }
function syncBytes(value) {
  // D1 returns BLOB as an array of bytes; local runtimes may use a typed array.
  if(Array.isArray(value)) return Uint8Array.from(value);
  if(value instanceof ArrayBuffer) return new Uint8Array(value);
  if(ArrayBuffer.isView(value)) return new Uint8Array(value.buffer,value.byteOffset,value.byteLength);
  throw new Error('invalid stored sync data');
}
async function decodeSyncRow(row,env,userId) {
  const serialized=typeof row.data==='string' ? row.data
    : new TextDecoder('utf-8',{fatal:true}).decode(await decryptFrame(syncBytes(row.data),SYNC_MAGIC,syncAad(userId,row.revision),env));
  const result=parseStoredSyncData(serialized);
  // A corruption or wrong key must fail closed, never masquerade as an empty cloud.
  if(!result) throw new Error('stored sync data could not be decoded');
  return result;
}

async function handleGetSync(request, env, userId) {
  const db=env.DB;
  const row = await db
    .prepare('SELECT data, revision, updated_at FROM sync_data WHERE user_id = ?')
    .bind(userId)
    .first();
  if (!row) return json(request, 200, { data: null, revision: 0, updatedAt: null });
  return json(request, 200, { data: await decodeSyncRow(row,env,userId), revision: row.revision, updatedAt: row.updated_at });
}

async function conflictResponse(request, env, userId) {
  const db=env.DB;
  const row = await db
    .prepare('SELECT data, revision, updated_at FROM sync_data WHERE user_id = ?')
    .bind(userId)
    .first();
  return error(request, 409, 'revision_conflict', {
    revision: row ? row.revision : 0,
    data: row ? await decodeSyncRow(row,env,userId) : null,
    updatedAt: row ? row.updated_at : null,
  });
}

async function handlePutSync(request, env, userId) {
  const db=env.DB;
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const { data, baseRevision } = body.value;
  if (data === undefined) return error(request, 400, 'missing_data');
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 0 || baseRevision >= Number.MAX_SAFE_INTEGER) {
    return error(request, 400, 'invalid_base_revision');
  }
  const validated = validateSyncData(data);
  if (!validated) return error(request, 400, 'invalid_data');
  const plain = encoder.encode(JSON.stringify(validated));
  if (plain.length > MAX_D1_SYNC_BYTES) return error(request,413,'payload_too_large');
  // Always encrypt before any D1 mutation. A missing/invalid key fails closed.
  const encrypted = await encryptFrame(plain,SYNC_MAGIC,syncAad(userId,baseRevision+1),env);
  const serialized = encrypted.buffer;
  const now = new Date().toISOString();

  if (baseRevision === 0) {
    try {
      await db
        .prepare('INSERT INTO sync_data (user_id, data, revision, updated_at) VALUES (?, ?, 1, ?)')
        .bind(userId, serialized, now)
        .run();
      return json(request, 200, { ok: true, revision: 1, updatedAt: now });
    } catch (e) {
      if (String(e && e.message).includes('UNIQUE')) return conflictResponse(request, env, userId);
      throw e;
    }
  }

  const result = await db
    .prepare('UPDATE sync_data SET data = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?')
    .bind(serialized, now, userId, baseRevision)
    .run();
  if (!result.meta || result.meta.changes !== 1) return conflictResponse(request, env, userId);
  return json(request, 200, { ok: true, revision: baseRevision + 1, updatedAt: now });
}

// --- Daily D1 backup (Cron + private R2) ---
// Use Cloudflare's consistent SQL export rather than separate live table reads.
// Backup files are encrypted with an independently domain-separated AAD.
// Configuration is exclusively in Worker bindings/secret variables, never Git.
const BACKUP_PREFIX='gymlogg/';
const BACKUP_MAX_BYTES=32*1024*1024; // bounded memory on Workers Free
const BACKUP_MAX_POLLS=30;
function utcDay(ms) { return new Date(ms).toISOString().slice(0,10); }
function backupAad(key) { return JSON.stringify(['gymlogg-backup',1,key]); }
async function boundedDownload(response,maxBytes) {
  if(!response.ok||!response.body)throw new Error('backup download failed');
  const declared=Number(response.headers.get('Content-Length')||0);
  if(declared>maxBytes)throw new Error('backup exceeds size cap');
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    for(;;) {
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes)throw new Error('backup exceeds size cap');
      chunks.push(value);
    }
  } catch(e) { await reader.cancel().catch(()=>{});throw e; }
  if(!size)throw new Error('empty backup');
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return bytes;
}
async function dailyBackup(env,scheduledTime) {
  // Validate all config before initiating the export (which can briefly lock D1).
  if(!env.BACKUP_BUCKET||!env.D1_EXPORT_API_TOKEN||
    !/^[a-f0-9]{32}$/i.test(env.D1_ACCOUNT_ID||'')||
    !/^[a-f0-9-]{36}$/i.test(env.D1_DATABASE_ID||'')) throw new Error('backup configuration incomplete');
  await encryptionKey(env);
  const key=BACKUP_PREFIX+utcDay(scheduledTime)+'.sql.aesgcm';
  if(!await env.BACKUP_BUCKET.head(key)){
    const endpoint='https://api.cloudflare.com/client/v4/accounts/'+env.D1_ACCOUNT_ID+'/d1/database/'+env.D1_DATABASE_ID+'/export';
    let bookmark=null,signedUrl=null;
    for(let i=0;i<BACKUP_MAX_POLLS;i++){
      const body=bookmark?{output_format:'polling',current_bookmark:bookmark}:{output_format:'polling'};
      const response=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+env.D1_EXPORT_API_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body)});
      if(!response.ok)throw new Error('D1 export request failed');
      const payload=await response.json(),result=payload?.result;
      if(payload?.success===false||!result||result.status==='error')throw new Error('D1 export failed');
      signedUrl=result.signed_url||result.result?.signed_url||null;
      if(signedUrl)break;
      bookmark=result.at_bookmark||bookmark;
      if(!bookmark)throw new Error('D1 export did not return a bookmark');
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    if(!signedUrl||new URL(signedUrl).protocol!=='https:')throw new Error('D1 export did not complete');
    // Do not forward the export API credential to the signed download URL.
    const response=await fetch(signedUrl);
    const plain=await boundedDownload(response,BACKUP_MAX_BYTES);
    const encrypted=await encryptFrame(plain,BACKUP_MAGIC,backupAad(key),env);
    await env.BACKUP_BUCKET.put(key,encrypted.buffer,{httpMetadata:{contentType:'application/octet-stream'},customMetadata:{format:'GLB1',utcDay:utcDay(scheduledTime)}});
  }
  // 30 calendar-day snapshots; prune only this dedicated backup namespace,
  // and only after today's backup exists. R2 also gets a 30-day lifecycle rule.
  const cutoff=utcDay(scheduledTime-29*86400000);
  let cursor;
  do {
    const page=await env.BACKUP_BUCKET.list({prefix:BACKUP_PREFIX,limit:1000,...(cursor?{cursor}:{})});
    const old=page.objects.filter(object=>/^gymlogg\/\d{4}-\d{2}-\d{2}\.sql\.aesgcm$/.test(object.key)&&object.key.slice(BACKUP_PREFIX.length,BACKUP_PREFIX.length+10)<cutoff).map(object=>object.key);
    if(old.length)await env.BACKUP_BUCKET.delete(old);
    cursor=page.truncated?page.cursor:null;
  }while(cursor);
  console.log('Daily encrypted D1 backup completed');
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
};

export default {
  async scheduled(controller,env,ctx) {
    ctx.waitUntil(dailyBackup(env,controller.scheduledTime).catch(()=>{
      console.error('Daily D1 backup failed');throw new Error('Daily D1 backup failed');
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
      if (path === '/sync' && auth.user.email_verified !== 1) return error(request,403,'email_not_verified');
      if (path === '/auth/change-password') return await handleChangePassword(request, env.DB, auth);
      if (path === '/auth/delete-account') return await handleDeleteAccount(request, env.DB, auth);
      if (path === '/auth/logout') {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
        return json(request, 200, { ok: true });
      }
      if (path === '/me') return json(request, 200, { user: publicUser(auth.user) });
      if (path === '/sync' && request.method === 'GET') return await handleGetSync(request, env, auth.user.id);
      if (path === '/sync' && request.method === 'PUT') return await handlePutSync(request, env, auth.user.id);
      return error(request, 404, 'not_found');
    } catch (e) {
      // Server-side log only; the client always gets a generic code.
      console.error('sync-worker internal error');
      return error(request, 500, 'internal_error');
    }
  },
};
