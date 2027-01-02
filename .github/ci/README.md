# Gymlogg CI

Run from the root of the repository with Node 24:

```sh
npm --prefix .github/ci run test:node
npm --prefix .github/ci ci
npm --prefix .github/ci exec -- playwright install --with-deps chromium
npm --prefix .github/ci run test:browser
```

The tests resolve the **actual source files in this checkout**, never a copied prior release. An optional `GYMLOGG_TEST_CHECKOUT` absolute path is for running this test suite against another local checkout. `GYMLOGG_CHROMIUM_PATH` optionally selects an existing local Chromium executable instead of Playwright's pinned browser. Neither is required in GitHub Actions.

The browser test dependencies are confined to this directory; the app is still dependency-free. The calculation tests include large historical datasets. Worker tests use in-memory SQLite (real SQL from the current `sync-schema.sql`), a thin D1 compatibility adapter, fake Brevo send, and generated in-process credentials. The app integration test intercepts its sync requests and executes the same Worker locally. Unexpected external traffic fails the tests. Do not supply real credentials, production URLs, or production data as test inputs.

The security backup tests require the final production Worker to enable primary encryption and remove the temporary readiness endpoint. They exercise the one-off Stage A rollout by deriving exactly one changed boolean from the **current** final Worker in a temporary test module. The final Worker is tested directly for encrypted primary reads/writes, migration of plaintext legacy rows, authenticated restore, concurrent revision guards, 30-day daily retention, invalid keys/tampered frames, backup transaction failures, and account deletion. The temporary rollout source is removed after import; neither a duplicate Worker nor a production key is committed. A few generic Worker error log lines are expected because the tests deliberately inject corrupt data and failures.

The metadata test aborts the actual IndexedDB sidecar write, after the main store has changed. It compares all persisted records before and after, checks that cloud sync did not run, reloads the previous data, and retries successfully. Both the workout-template editor and JSON import are tested; the latter also verifies a fresh export immediately after the failure (before reloading) equals the original in-memory model.

The focused backup restore browser test executes the real encrypted Worker and simulates a lost response **after** its authenticated restore transaction commits. It verifies the local pending marker survives reload, neither auto-upload nor restore replay takes place, Cancel leaves cloud and local data unchanged, and explicit cloud download persists the restored (including empty) history and clears the marker.

The interactions browser test exercises template draft undo, multi-record deletion safety after a newer write, real IndexedDB abort on undo and workout/cardio saving, single historical log restoration, feedback and reduced-motion haptic invocation across SV/EN widths 320/360/390/430. All data is synthetic.

## Deployment gate (one-time repository configuration)

GitHub Actions runs on PRs into `main`, and on `main` pushes. Running a check on a `main` push does **not** prevent the independent GitHub Pages and Cloudflare Workers Builds auto-deployments triggered by that push.

To make this a deploy gate while retaining existing deploy commands:

1. Verify Cloudflare's production branch remains `main`. Disable non-production previews if they could access production bindings/data; don't run CI tests against real services.
2. Run the workflow on a non-production branch PR; verify it passes. A deliberate failing change belongs on a disposable non-production branch, never `main`.
3. Configure the GitHub `main` protection/ruleset to require a pull request, the workflow's observed required check name (job `required` under workflow `CI`), and branches up to date. Restrict force pushes/deletion and disable admin/bypass exemptions. A solo maintainer can require CI without requiring a second approval.
4. Verify a failing PR is blocked and a green PR is mergeable. On merge, existing Pages and Worker auto-deployments proceed from `main`; no deployment credentials or build-command modifications are included in this CI workflow.
5. Check Pages and Cloudflare independently after every deployment. CI does not emulate Cloudflare execution limits or validate an actual D1 migration. Apply required migrations before deploying a Worker that needs them, using the established production procedure, and keep client/server compatibility during rollouts.

Documentation:
- https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches
- https://developers.cloudflare.com/workers/ci-cd/builds/build-branches/
- https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site

### Completed-set logging (2.1)
`completed-sets-ui.cjs` uses real local IndexedDB in a synthetic guest profile at 320/360/390/430 px in Swedish and English. It checks all populated sets saved explicitly (including valid untouched prefills), wholly empty rows omitted, partial or invalid entries rejected, actual optional RIR/rest, notes, removal/undo, reopening a durable staged exercise after reload, cancellation and final history. No set-level checkboxes or completion count. The current exercise's raw edits are separately recovered by the local-only 2.6 draft mechanism.

### Exercise weight steps (schema 8)
`worker-schema8.mjs` validates the optional `exercise.weightStepKg` field (0.01–2000 kg, at most two decimal places). An explicit `null` resets to the default; omission preserves the prior preference for the same stable exercise ID. Schemas 1–7 and unknown declarations cannot overwrite or erase it. Deleted IDs are not recreated. v8 also retains existing v7 authority over older fields. The test verifies actual encrypted revision frames, revision conflict and authenticated restoration. The D1 schema is unchanged because this is an optional field inside the existing encrypted JSON sync payload; deploy the Worker before a schema-8-writing client.

### Individual weight step UI
`weight-step-ui.cjs` exercises optional individual increments, exact decimal arithmetic and default/reset/invalid values using the real guest UI, normal and template/draft/history paths, reload, SV/EN at 320/360/390/430 px. `weight-step-sync-ui.cjs` uses the real Worker and two isolated Playwright profiles: account changes sync and download, schema-7 writes preserve preferences, missing compact storage after an older client is durably repaired by stable ID (including real transaction-abort rollback), unrelated local edits and explicit conflict choices remain intact, reset to default syncs and export contains no session data. All test identities and values are synthetic.

### Template authoring and independent copies (2.5)
`template-authoring-ui.cjs` and `exercise-duplicate-ui.cjs` cover actual browser guest CRUD, cancellation, local persistence failures, duplicate naming/metadata/identity and history boundaries. `template-authoring-sync-ui.cjs` uses two independent Playwright profiles and the real Worker with synthetic identities, proving no sync of cancelled draft exercises, new exercise+template atomic save, copied template references, local set targets/schedule behavior, copied exercise metadata/no history, no unintended cardio links, downloaded data and encrypted version frames. No new backend schema or fields.

### Active workout recovery (2.6)

`draft-recovery-ui.cjs` exercises real browser recovery in two languages and four mobile widths, actual IndexedDB failure and retry, local raw-storage failure, compatibility with old raw checklist snapshots, recovery of populated and partially typed rows, explicit discard, session cancel, duplicate-submit and stale-tab rejection. `quicklog-recovery-sync-ui.cjs` uses the real Worker and two isolated synthetic browser profiles: current raw edits and staged exercises must not alter synced workout history until final Save workout. Local exports retain the existing explicitly staged session as a draft, never as completed history; raw editor storage is not exported.

### Historical comparison policy (3.1)
The strict comparison policy treats legacy missing or explicitly unknown historical load snapshots as unknown, even when the exercise currently has a known setting. Same stable exercise, recorded type, template context and selected set ordinal (where specified), and same recorded assistance/extra load for assisted/bodyweight comparisons. Raw history is never removed or reclassified. Strict graph calculations remain separate by recorded context; v163 introduces an independent, simpler display graph without changing these calculation rules. Browser regression `comparability-ui.cjs` verifies approved overview, compact coverage disclosure, per-set comparison, raw history preservation, and changing the current exercise type without altering historical snapshots at SV/EN × 320/360/390/430.

### Execution change markers (schema 9)

`worker-schema9.mjs` covers optional per-exercise marker history, bounded canonical validation, explicit empty-array deletion, omission preservation by stable exercise ID, older schema write/restore compatibility, v8 weight-step authority, authenticated exact v9 restore, encrypted revisions and conflict handling. D1 schema unchanged: the field is inside the existing encrypted sync payload. Deploy the Worker first.

`execution-markers-engine.cjs` verifies dated inclusive boundaries for comparable sets, graphs, trends, records, dashboard, period comparison, no post-marker data and raw history preservation. `execution-markers-ui.cjs`, `execution-markers-details-ui.cjs` validate split and filtered chart, optional marker CRUD/undo, pagination, period/set views, SV/EN at 320/360/390/430 px. `execution-marker-sync-ui.cjs` exercises real encrypted Worker and two browsers, compact storage, legacy hydration, rollback, stale tabs, JSON import/export and duplication.

### Unified progression display (v163)

`unified-progression-engine.cjs` verifies one display series for an exercise across template and unlinked logs, both weight and rep progression using the existing index, equal values, exact explicit filters, marker boundaries, real incompatible load types and unchanged strict analyses. `raw-progression-mini-engine.cjs` tests the corresponding compact plot and unchanged strict metrics. `raw-progression-ui.cjs` covers the user-reported missing-template/optional-load-type scenario with synthetic values, exact filter scopes, no redundant metadata, actual points, neutral per-set differences, page layout and unchanged exports in both languages and four mobile widths.

### Remove an exercise only from the active workout (v164)

`session-remove-ui.cjs` uses synthetic session data to verify removal in Edit workout, local draft persistence, confirmation for staged/edited values, preserving templates and prior history, explicit empty session after reload, and saving only retained staged exercise logs.

### User-authored next-weight reminder (schema 10)

`worker-schema10.mjs` verifies optional strict boolean `workout.increaseWeightNext`, including explicit false, exact stable workout/exercise identity, old/unknown schema retention and rejection of unauthorized changes, deletion, conflict, encrypted revision and restore rules. Deploy Worker schema10 first; existing schema9 clients remain compatible. No D1 SQL migration, new tables or keys.

`weight-reminder-ui.cjs` exercises the real logging surfaces and history edits, cross-template prior marker, exact current weights, freshly unchecked selection, raw/staged/final/cancel/remove/rollback paths and import/export in SV/EN at 320/360/390/430 px. `weight-reminder-storage-ui.cjs` tests IDB and localStorage fallback, legacy absence/explicit false, compact migration, duplicate records, rollback and stale tabs; `weight-reminder-sync-ui.cjs` uses real local Worker, synthetic profiles, schema9 writes retaining flags, explicit clearing, safe hydration, export and encrypted backup. The expanded metadata rollback test confirms flag retention through actual sidecar abort and retry. Never log real credentials, production training data or encryption secrets.
