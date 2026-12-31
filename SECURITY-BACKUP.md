# Cloud sync: encrypted versions and recovery

The Worker uses AES-256-GCM for training snapshots in D1. Every primary write has a random nonce; authenticated associated data binds a snapshot to its user and revision. Existing valid plaintext rows can be read during migration. The Worker fails closed on write if the key is missing, wrong or a protected snapshot cannot be authenticated. This is **server-side encryption at rest**, not end-to-end encryption; account metadata is not encrypted by this feature.

Keep the production Worker secret `SYNC_ENCRYPTION_KEY` (canonical Base64 of 32 random bytes) in a secure key manager. Never put it in source, build variables, SQL or logs. Do not rotate or remove it without a separate authenticated migration/key retention plan. A non-user encrypted check value detects accidental key changes.

## Protection and retention

Each successful sync write atomically protects the outgoing and incoming revisions. Keep the latest 20 revisions per user plus versions referenced by the last 30 UTC daily snapshots. Daily captures reference the encrypted version instead of duplicating unchanged training data. No missed snapshot date is fabricated. A failed backup or revision conflict must never silently discard the previous cloud state. Account deletion cascades the user's version and daily pointer rows. D1 provider Time Travel may retain previous database states for its defined window (7 days on Free). Its database-level recovery is separate and must never be used to overwrite all users just to recover one account.

This is per-user rollback history in the same D1, not a separate off-site disaster-recovery copy. Retain the key and, if independent disaster recovery is required, use privately encrypted authorized exports in a separate location. The public encryption-readiness endpoint has been removed.

## Restore

In Konto & säkerhet → Säkerhetskopior, a verified signed-in user can select a previous revision. The application requires an explicit confirmation and current password. Restoration creates a new revision; it does not overwrite the historical record. The client refuses to automatically replace unsynced or active-workout local data, and pauses outgoing sync if a restore result cannot be confirmed locally. Other devices use the normal revision conflict flow.

## Operations

Apply additive schema changes to the production D1 **before** deploying a Worker which requires them. The initial rollout first verified existing encrypted revision coverage and the daily snapshot, then activated primary encryption. The daily Cron runs at 03:00 UTC. Keep the existing generated Worker config (DB binding, sender, observability and workers.dev); the schedule belongs in the Wrangler triggers section.

Aggregate-only checks (no raw training data, emails, credentials or encryption key):

```sql
SELECT COUNT(*) AS current_rows,
       COALESCE(SUM(typeof(s.data)='text'),0) AS legacy_rows,
       COALESCE(SUM(v.user_id IS NULL),0) AS missing_current_backups
FROM sync_data s LEFT JOIN sync_versions v ON v.user_id=s.user_id AND v.revision=s.revision;
SELECT COUNT(*) AS version_rows,
       COALESCE(SUM(typeof(data)!='blob' OR hex(substr(data,1,4))!='474C4731'),0) AS bad_frames
FROM sync_versions;
SELECT COUNT(*) AS daily_rows FROM sync_daily;
SELECT day,completed_at FROM sync_backup_runs ORDER BY day DESC LIMIT 1;
PRAGMA foreign_key_check;
```

Expected after migration: zero legacy rows, missing backups, invalid frames and foreign-key violations. A daily snapshot should exist for the most recent completed scheduled UTC date. Never roll back encrypted production data to a Worker which cannot decrypt it. Use the tested mixed-format decoder and encrypted writer in subsequent fixes.
