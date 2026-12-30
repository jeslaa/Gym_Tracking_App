// Gymlogg account + sync API for Cloudflare Workers + D1.
// Required D1 binding: DB (see sync-schema.sql). No secrets in code.
//
// API:
//   POST /auth/register {email, password} -> 201 {token, expiresAt, user}
//   POST /auth/login    {email, password} -> 200 {token, expiresAt, user}
//   POST /auth/logout   (Bearer token)    -> 200 {ok:true}
//   GET  /me            (Bearer token)    -> 200 {user}
//   GET  /sync          (Bearer token)    -> 200 {data, revision, updatedAt}
//   PUT  /sync          (Bearer token) {data, baseRevision}
//                       -> 200 {ok:true, revision, updatedAt}
//                       -> 409 {error:"revision_conflict", revision, data, updatedAt}

const ALLOWED_ORIGIN = 'https://jeslaa.github.io';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const PBKDF2_ITERATIONS = 100000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function json(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(request),
    },
  });
}

function error(request, status, code, extra) {
  return json(request, status, { error: code, ...(extra || {}) });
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

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function validPassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 256;
}

function publicUser(row) {
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

async function createSession(db, userId) {
  const token = bytesToBase64Url(randomBytes(32));
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, now.toISOString(), expiresAt)
    .run();
  return { token, expiresAt };
}

async function authenticate(request, db) {
  const header = request.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const tokenHash = await sha256Hex(match[1].trim());
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.created_at, s.token_hash, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first();
  if (!row) return null;
  if (Date.parse(row.expires_at) <= Date.now()) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  return { user: row, tokenHash };
}

async function handleRegister(request, db) {
  const body = await readJsonBody(request);
  if (body.tooLarge) return error(request, 413, 'payload_too_large');
  if (body.invalid) return error(request, 400, 'invalid_json');
  const email = normalizeEmail(body.value.email);
  const password = body.value.password;
  if (!EMAIL_RE.test(email) || email.length > 254) return error(request, 400, 'invalid_email');
  if (!validPassword(password)) return error(request, 400, 'password_too_short');

  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (existing) return error(request, 409, 'email_taken');

  const salt = randomBytes(16);
  const hash = await hashPassword(password, salt, PBKDF2_ITERATIONS);
  const now = new Date().toISOString();
  const user = { id: crypto.randomUUID(), email, created_at: now };
  try {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(user.id, email, bytesToBase64(hash), bytesToBase64(salt), PBKDF2_ITERATIONS, now, now)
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
  if (body.tooLarge) return error(request, 413, 'payload_too_large');
  if (body.invalid) return error(request, 400, 'invalid_json');
  const email = normalizeEmail(body.value.email);
  const password = body.value.password;
  if (!EMAIL_RE.test(email) || typeof password !== 'string' || !password) {
    return error(request, 401, 'invalid_credentials');
  }

  const row = await db
    .prepare(
      `SELECT id, email, created_at, password_hash, password_salt, password_iterations
       FROM users WHERE email = ?`,
    )
    .bind(email)
    .first();
  // Always run PBKDF2 so unknown emails cost the same as wrong passwords.
  const salt = row ? base64ToBytes(row.password_salt) : new Uint8Array(16);
  const iterations = row ? row.password_iterations : PBKDF2_ITERATIONS;
  const hash = await hashPassword(password, salt, iterations);
  if (!row || !timingSafeEqual(hash, base64ToBytes(row.password_hash))) {
    return error(request, 401, 'invalid_credentials');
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
  let data = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return json(request, 200, { data, revision: row.revision, updatedAt: row.updated_at });
}

async function conflictResponse(request, db, userId) {
  const row = await db
    .prepare('SELECT data, revision, updated_at FROM sync_data WHERE user_id = ?')
    .bind(userId)
    .first();
  let data = null;
  if (row) {
    try {
      data = JSON.parse(row.data);
    } catch {
      data = null;
    }
  }
  return error(request, 409, 'revision_conflict', {
    revision: row ? row.revision : 0,
    data,
    updatedAt: row ? row.updated_at : null,
  });
}

async function handlePutSync(request, db, userId) {
  const body = await readJsonBody(request);
  if (body.tooLarge) return error(request, 413, 'payload_too_large');
  if (body.invalid) return error(request, 400, 'invalid_json');
  const { data, baseRevision } = body.value;
  if (data === undefined) return error(request, 400, 'missing_data');
  if (!Number.isInteger(baseRevision) || baseRevision < 0) {
    return error(request, 400, 'invalid_base_revision');
  }
  const serialized = JSON.stringify(data);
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
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }
    if (!env || !env.DB) return error(request, 500, 'server_misconfigured');
    if (!ROUTES[path]) return error(request, 404, 'not_found');
    if (!ROUTES[path].includes(request.method)) return error(request, 405, 'method_not_allowed');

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
      console.error('sync-worker error', e && e.message);
      return error(request, 500, 'internal_error');
    }
  },
};
