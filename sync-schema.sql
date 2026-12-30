-- Gymlogg sync schema for Cloudflare D1.
-- Apply with: wrangler d1 execute <database-name> --remote --file=sync-schema.sql
-- Worker binding name must be: DB
--
-- Safe to re-run on an existing database (all statements are IF NOT EXISTS).
-- Deploy order: apply this schema BEFORE deploying a sync-worker.js that
-- expects auth_rate_limits, otherwise login/register fail closed with 500.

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

-- Fixed-window rate limiting for /auth/login and /auth/register.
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
