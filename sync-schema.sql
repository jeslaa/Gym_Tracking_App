-- Gymlogg sync schema for Cloudflare D1.
-- Apply with: wrangler d1 execute <database-name> --remote --file=sync-schema.sql
-- Worker binding name must be: DB
--
-- Safe to re-run on an existing database (all statements are IF NOT EXISTS).
-- Deploy order: apply this schema BEFORE deploying a sync-worker.js that
-- expects auth_rate_limits / password_reset_tokens, otherwise the affected
-- auth endpoints fail closed. Password reset also needs the Worker env
-- BREVO_API_KEY (secret) and RESET_FROM_EMAIL (verified Brevo sender).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_iterations INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS sync_data (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- Password reset tokens: only the SHA-256 hash of the 32-byte token is
-- stored, never the token itself. UNIQUE user_id means one active token per
-- user: a new request atomically replaces (invalidates) the previous one.
-- Tokens expire after 60 minutes and are deleted on use (single use).
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires_at ON password_reset_tokens(expires_at);

-- Fixed-window rate limiting for /auth/login, /auth/register and
-- /auth/password-reset/request.
-- bucket_key is a SHA-256 hash of e.g. "login:ip:<ip>" / "login:email:<email>",
-- so raw IP addresses and emails are never stored here.
-- window_start / updated_at are Unix epoch milliseconds.
CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_updated_at ON auth_rate_limits(updated_at);

-- v116: a verification row is created atomically with every new account.
-- Existing accounts are grandfathered as verified. Running the migration
-- again never verifies or modifies an already pending account.
CREATE TABLE IF NOT EXISTS email_verifications (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified_at TEXT,
  token_hash TEXT UNIQUE,
  expires_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_email_verifications_expires_at ON email_verifications(expires_at);
INSERT OR IGNORE INTO email_verifications (user_id, verified_at, created_at)
SELECT id, created_at, created_at FROM users;
-- Apply BEFORE backup stage A. Additive, idempotent; no old rows rewritten.
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS sync_versions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision > 0),
  data BLOB NOT NULL CHECK(typeof(data) = 'blob'),
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, revision)
);
CREATE TABLE IF NOT EXISTS sync_daily (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY(user_id, day),
  FOREIGN KEY(user_id, revision) REFERENCES sync_versions(user_id, revision) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sync_daily_day ON sync_daily(day);
CREATE INDEX IF NOT EXISTS idx_sync_daily_revision ON sync_daily(user_id, revision);
CREATE TABLE IF NOT EXISTS sync_backup_runs (
  day TEXT PRIMARY KEY,
  completed_at TEXT NOT NULL
);
-- Nonsecret encrypted key-check challenge, so an accidentally changed valid
-- 32-byte secret fails closed even when a new account has no existing rows.
CREATE TABLE IF NOT EXISTS sync_key_check (
  id INTEGER PRIMARY KEY CHECK(id=1),
  data BLOB NOT NULL CHECK(typeof(data)='blob')
);
