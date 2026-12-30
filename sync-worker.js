// Gymlogg account + sync API for Cloudflare Workers + D1.
// Required D1 binding: DB (see sync-schema.sql). No secrets in code.
//
// API (unchanged):
//   POST /auth/register {email, password} -> 201 {token, expiresAt, user}
//   POST /auth/login    {email, password} -> 200 {token, expiresAt, user}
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
//   login failures per email + per IP, register attempts per email + per IP.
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
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, hard maximum
const MAX_SESSIONS_PER_USER = 10;
const PBKDF2_ITERATIONS = 100000; // Cloudflare Workers maximum for PBKDF2
const SALT_BYTES = 32;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Rate limits: {limit, windowMs}. Login counts failures only (checked before
// the attempt, recorded after a failure); register counts every attempt
// (recorded atomically up front, so parallel bursts cannot slip past).
const RATE_LIMITS = {
  loginEmail: { limit: 10, windowMs: 15 * 60 * 1000 },
  loginIp: { limit: 30, windowMs: 15 * 60 * 1000 },
  registerEmail: { limit: 5, windowMs: 60 * 60 * 1000 },
  registerIp: { limit: 10, windowMs: 60 * 60 * 1000 },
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
  return { id: row.id, email: row.email, createdAt: row.created_at };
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

async function createSession(db, userId) {
  const token = bytesToBase64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, now.toISOString(), expiresAt)
    .run();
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
      `SELECT u.id, u.email, u.created_at, s.token_hash, s.created_at AS session_created_at, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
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

async function handleRegister(request, db) {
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

  // Hash before the existence check so taken and free emails cost the same;
  // the UNIQUE constraint decides. (email_taken itself is kept for API/UX
  // compatibility; the rate limits above bound enumeration attempts.)
  const salt = randomBytes(SALT_BYTES);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const timestamp = new Date().toISOString();
  const user = { id: crypto.randomUUID(), email, created_at: timestamp };
  try {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(user.id, email, bytesToBase64(hash), bytesToBase64(salt), PBKDF2_ITERATIONS, timestamp, timestamp)
      .run();
  } catch (e) {
    if (String(e && e.message).includes('UNIQUE')) return error(request, 409, 'email_taken');
    throw e;
  }
  const session = await createSession(db, user.id);
  return json(request, 201, { token: session.token, expiresAt: session.expiresAt, user: publicUser(user) });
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
      `SELECT id, email, created_at, password_hash, password_salt, password_iterations
       FROM users WHERE email = ?`,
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
  if (row.password_iterations < PBKDF2_ITERATIONS || salt.length < SALT_BYTES) {
    const newSalt = randomBytes(SALT_BYTES);
    const newHash = await hashPassword(password, newSalt, PBKDF2_ITERATIONS);
    await db
      .prepare('UPDATE users SET password_hash = ?, password_salt = ?, password_iterations = ?, updated_at = ? WHERE id = ?')
      .bind(bytesToBase64(newHash), bytesToBase64(newSalt), PBKDF2_ITERATIONS, new Date().toISOString(), row.id)
      .run();
  }
  const session = await createSession(db, row.id);
  return json(request, 200, { token: session.token, expiresAt: session.expiresAt, user: publicUser(row) });
}

async function handleGetSync(request, db, userId) {
  const row = await db
    .prepare('SELECT data, revision, updated_at FROM sync_data WHERE user_id = ?')
    .bind(userId)
    .first();
  if (!row) return json(request, 200, { data: null, revision: 0, updatedAt: null });
  return json(request, 200, { data: parseStoredSyncData(row.data), revision: row.revision, updatedAt: row.updated_at });
}

async function conflictResponse(request, db, userId) {
  const row = await db
    .prepare('SELECT data, revision, updated_at FROM sync_data WHERE user_id = ?')
    .bind(userId)
    .first();
  return error(request, 409, 'revision_conflict', {
    revision: row ? row.revision : 0,
    data: row ? parseStoredSyncData(row.data) : null,
    updatedAt: row ? row.updated_at : null,
  });
}

async function handlePutSync(request, db, userId) {
  const body = await readJsonBody(request);
  const invalid = bodyError(request, body);
  if (invalid) return invalid;
  const { data, baseRevision } = body.value;
  if (data === undefined) return error(request, 400, 'missing_data');
  if (!Number.isInteger(baseRevision) || baseRevision < 0) {
    return error(request, 400, 'invalid_base_revision');
  }
  const validated = validateSyncData(data);
  if (!validated) return error(request, 400, 'invalid_data');
  const serialized = JSON.stringify(validated);
  if (encoder.encode(serialized).length > MAX_BODY_BYTES) {
    return error(request, 413, 'payload_too_large');
  }
  const now = new Date().toISOString();

  if (baseRevision === 0) {
    try {
      await db
        .prepare('INSERT INTO sync_data (user_id, data, revision, updated_at) VALUES (?, ?, 1, ?)')
        .bind(userId, serialized, now)
        .run();
      return json(request, 200, { ok: true, revision: 1, updatedAt: now });
    } catch (e) {
      if (String(e && e.message).includes('UNIQUE')) return conflictResponse(request, db, userId);
      throw e;
    }
  }

  const result = await db
    .prepare('UPDATE sync_data SET data = ?, revision = revision + 1, updated_at = ? WHERE user_id = ? AND revision = ?')
    .bind(serialized, now, userId, baseRevision)
    .run();
  if (!result.meta || result.meta.changes !== 1) return conflictResponse(request, db, userId);
  return json(request, 200, { ok: true, revision: baseRevision + 1, updatedAt: now });
}

const ROUTES = {
  '/auth/register': ['POST'],
  '/auth/login': ['POST'],
  '/auth/logout': ['POST'],
  '/me': ['GET'],
  '/sync': ['GET', 'PUT'],
};

export default {
  async fetch(request, env) {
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
      if (path === '/auth/register') return await handleRegister(request, env.DB);
      if (path === '/auth/login') return await handleLogin(request, env.DB);

      const auth = await authenticate(request, env.DB);
      if (!auth) return error(request, 401, 'unauthorized');

      if (path === '/auth/logout') {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
        return json(request, 200, { ok: true });
      }
      if (path === '/me') return json(request, 200, { user: publicUser(auth.user) });
      if (path === '/sync' && request.method === 'GET') return await handleGetSync(request, env.DB, auth.user.id);
      if (path === '/sync' && request.method === 'PUT') return await handlePutSync(request, env.DB, auth.user.id);
      return error(request, 404, 'not_found');
    } catch (e) {
      // Server-side log only; the client always gets a generic code.
      console.error('sync-worker error', e && e.message);
      return error(request, 500, 'internal_error');
    }
  },
};
