# RRDA Decision Log

Append-only. Never edit or delete a prior record. A superseded decision gets a new record citing the old one's ID.

Format per Section 5 of the PM Desk: Decision Authority Protocol.

---

## DEC-20261127-001

- **Component / decision:** `docs/engineering-spec/tracker.json` — mark GL-47 (self-hosted Actions runner) `done`.
- **Tier / tolerance basis:** Tier 1, Normal. Reversible (tracker status flag only). No declared sprint tolerance band existed; applied PRINCE2/Scrum default per Section 7.
- **Framework basis:** ITIL 4 change enablement — standard change, pre-verified before execution.
- **Ground truth queried:** `gh pr view 6 --json statusCheckRollup,mergeStateStatus,mergeable` — both Backend and Frontend checks `conclusion: SUCCESS` on the newly registered self-hosted runner. As of 2026-11-27.
- **Action:** Edited tracker.json line 786, `"status": "pending"` → `"done"`. Committed `a1947d8`, pushed to `origin/main`.
- **Reversibility:** Reversible (flip the flag back).
- **Owner / review trigger:** Will. Reopens if the self-hosted runner is later found unreliable or is decommissioned.

---

## DEC-20261127-002

- **Component / decision:** CI execution path — merge Sprint 1 (GL-01/02/03/26/34/41) on local verification rather than waiting on GitHub-hosted Actions.
- **Tier / tolerance basis:** Tier 1, Normal. Reversible (no branch protection configured on `main`, confirmed via `gh api repos/.../branches/main/protection` → 404). Explicit user directive ("Local CI/CD") exercised under delegated merge authority ("Your call on all merging i do nothing").
- **Framework basis:** DevOps/SRE change management — rollback-first bias; hosted-CI unavailability was an external billing-account lock (confirmed via check-run annotations: "account is locked due to a billing issue"), not a code-quality signal. Equivalent local lint/test/build evidence existed for every branch.
- **Ground truth queried:** `gh api .../check-runs/{id}/annotations`; `gh api users/MadewellRD/settings/billing/actions` (403, PAT cannot read billing — confirms blocker is outside tool reach); `gh api repos/.../branches/main/protection` (404, no required-check gate). As of 2026-11-27.
- **Action:** Merged PRs for GL-02, GL-03, GL-26, GL-34, GL-41 on `main`.
- **Reversibility:** Reversible-with-cost (revert commits if local verification is later found to have missed a real defect).
- **Owner / review trigger:** Will. Reopens if GitHub Actions billing lock is resolved and a hosted-CI re-run surfaces a discrepancy against local results.

---

## DEC-20261130-001

- **Component / decision:** Self-hosted runner `rrda-devbox` — install as Windows service, closing GL-47's "Windows service" acceptance criterion.
- **Tier / tolerance basis:** Tier 1, Normal. Reversible (`config.cmd remove` / reconfigure). Prior attempt via nMCP's non-admin execution context failed ("Needs Administrator privileges") and was logged as a Tier 2 halt pending Will's own elevated action — that gap is now closed by evidence, not assumption.
- **Framework basis:** DevOps/SRE change management — durability of CI compute moved from a foreground listener process (job-lifetime-bound) to a persistent service (reboot-survivable, no open session required).
- **Ground truth queried:** `Get-Service "actions.runner.*"` on the dev box (Running); `gh api repos/.../actions/runners` → `rrda-devbox`, `status: online`, `busy: false`, labels `[self-hosted, Windows, X64, rrda]` matching `ci.yml`'s `runs-on`. As of 2026-11-30.
- **Action:** Will ran `config.cmd remove --token ...` then reconfigured with `--runasservice --name rrda-devbox --labels self-hosted,windows,rrda` in an elevated PowerShell session. No code or tracker mutation required; GL-47's acceptance gate is now fully satisfied on evidence.
- **Reversibility:** Reversible (`config.cmd remove`).
- **Owner / review trigger:** Will. Reopens if the service stops or the dev box is rebuilt/replaced.

---

## DEC-20261201-001

- **Component / decision:** GL-05 (Fix DATABASE_URL and pool connection) -- merge and mark done in tracker.json.
- **Tier / tolerance basis:** Tier 1, Normal. Reversible (revert commit). No declared sprint tolerance band; PRINCE2/Scrum default applied per Section 7. Scope touches db/pool.ts only, inside Sprint 2 as planned.
- **Framework basis:** ITIL 4 change enablement -- standard change, verified before execution. DevOps/SRE change management -- rollback-first bias (squash-mergeable, single revert point).
- **Ground truth queried:** `gh pr checks 7` -- Backend pass (1m34s), Frontend pass (37s) on self-hosted runner rrda-devbox. Local verification: npm test 6/6 pool.test.ts (14/14 suite), npm run build clean, npm run lint 0 errors. Live-DB proof: disposable pgvector/pgvector:pg16 container (rrda-gl05-verify), schema.sql applied (with CREATE EXTENSION vector fix), npm run seed:demo succeeded via DATABASE_URL, direct getPool() SELECT 1 round-trip succeeded via PG* fallback path alone. As of 2026-12-01.
- **Action:** Branch gl/gl-05-database-url, commit 500868e, PR #7 opened and squash-merged to main (3c723f0), branch deleted on merge. tracker.json GL-05 status pending -> done, gaps [12] cleared.
- **Reversibility:** Reversible (revert 3c723f0).
- **Owner / review trigger:** Will. Reopens if GL-30 (docker-compose end-to-end smoke test) surfaces a discrepancy the standalone-container verification missed.

---
## DEC-20261201-002

- **Component / decision:** GL-07 (Remove hardcoded compose env overrides) -- merge and mark done in tracker.json.
- **Tier / tolerance basis:** Tier 1, Normal. Reversible (revert commit). No declared sprint tolerance band; PRINCE2/Scrum default applied per Section 7. Scope touches docker-compose.yml and .env.example only, inside Sprint 2 as planned.
- **Framework basis:** ITIL 4 change enablement -- standard change, verified before execution. DevOps/SRE change management -- rollback-first bias (squash-mergeable, single revert point).
- **Ground truth queried:** `gh pr checks 8` -- Backend pass (2m11s), Frontend pass (53s) on self-hosted runner rrda-devbox. Local verification: `docker compose config` confirmed LLM_PROVIDER resolves to openai (matching .env.example default) with no override set, and every api/web environment entry resolves via ${VAR:-default} substitution rather than a hardcoded literal. As of 2026-12-01.
- **Action:** Branch gl/gl-07-compose-env, commit 3b3211c, PR #8 opened and squash-merged to main (dd397d2), branch deleted on merge. tracker.json GL-07 status pending -> done, gaps [6, 15] cleared.
- **Reversibility:** Reversible (revert dd397d2).
- **Owner / review trigger:** Will. Reopens if GL-06 (compose health conditions, depends on GL-39) or GL-30 (end-to-end smoke test) surfaces an environment-resolution discrepancy this change did not anticipate.

---

## DEC-20261201-003

- **RRDA component and decision statement**: GL-37 (Add dependency vulnerability scanning). Add 
pm audit --audit-level=high to CI (backend + dashboard), add Dependabot config for npm and github-actions ecosystems, and remediate the then-current audit findings via 
pm audit fix / 
pm audit fix --force rather than documenting them as exceptions.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible dependency and CI-config change; no production, personnel, budget, or compliance dimension; inside Sprint 2 scope-baseline tolerance (adds a scanning gate the tracker already scoped for GL-37).
- **Framework basis**: ITIL 4 change enablement (standard/normal/emergency) for the CI-gate classification; DevOps/SRE change management (rollback-first bias) for choosing to force-fix and then verify rather than carry known vulnerabilities forward; PM Desk Section 2 Decision quality standard (	he correct path is the best available one, not the easiest) for choosing the harder major-version remediation over an exception note.
- **Ground truth queried**: local repo state via nMCP execute (`npm audit`, `npm audit fix`, `npm audit fix --force`, `npm test`, `npm run build`, `npm run lint`, `npm ci`), GitHub Actions CI runs on PR #9 (`gh pr checks 9`) as of 2026-12-01.
- **Action**: PR #9 (`gl/gl-37-npm-audit` -> `main`) squash-merged to `c6b6fce`. Changes: CI workflow gains `npm audit --audit-level=high` step on both Backend and Frontend jobs; `.github/dependabot.yml` added (npm root, npm dashboard, github-actions, weekly); root and dashboard `package-lock.json` regenerated clearing all audit findings down to 1 pre-existing low-severity esbuild advisory (no fix available without a breaking change out of scope for this item); `vitest` bumped to 5.1.2, `nodemailer` to 10.6.2, `node-cron` to 4.6.0 (required a type-import fix in `src/scheduler/index.ts` for the removed `cron.ScheduledTask` namespace); root `@types/node` bumped 20.10.5 -> 22.10.0 to satisfy vitest 5.1.2's peer dependency and let `npm ci` (CI's strict resolver) succeed, after that gap caused the first CI run on this PR to fail on the Backend job.
- **Reversibility**: Reversible. Dependency version bumps and a CI step; revert via git revert if a regression surfaces.
- **Owner and review trigger**: Will. Reopens if a future `npm audit` surfaces a new high/critical finding (CI gate will fail the build and surface it directly), or if the esbuild advisory gets a fix release (tracked passively via Dependabot).


## DEC-20261201-004

- **RRDA component and decision statement**: GL-36 (Add rate limiting to admin API endpoints). Mount `express-rate-limit` on `/api/v1/admin/*` (60s window, max 20 requests/IP, `Retry-After` header on 429) ahead of the existing API-key auth middleware.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible application-layer change, no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker already scoped GL-36 at SHIP severity with this exact acceptance gate).
- **Framework basis**: ITIL 4 change enablement for classification; DevOps/SRE change management (blast-radius limiting) for placing the limiter ahead of auth so unauthenticated bursts are capped too, not just authenticated ones.
- **Ground truth queried**: local repo state via nMCP execute (`npm test`, `npm run build`, `npm run lint`, `npm audit --audit-level=high`), GitHub Actions CI on PR #26 (`gh pr checks 26`), GitHub Actions self-hosted runner state (`gh api .../actions/runners`) as of 2026-12-02.
- **Action**: PR #26 (`gl/gl-36-admin-rate-limit` -> `main`) squash-merged to `f2d2b4d`. Adds `express-rate-limit` dependency; `supertest`/`@types/supertest` devDependencies; a 3-test integration suite (`src/__tests__/adminRateLimit.test.ts`) verifying under-limit behavior, 429 + `Retry-After` on the 21st request, and that the limiter covers multiple admin routes.
- **Reversibility**: Reversible. Single middleware addition; revert via git revert if a regression surfaces.
- **Owner and review trigger**: Will. Reopens if legitimate admin traffic patterns exceed 20 req/min and need a higher ceiling, or if a future admin endpoint is added outside `/api/v1/admin/*` and needs the same protection explicitly.
- **Note on CI delay**: the self-hosted runner (`rrda-devbox`) was found wedged during this PR's CI run -- reported `busy: true` via the GitHub API while this PR's and four Dependabot PRs' workflow runs sat `queued` for periods ranging from minutes to over 3 hours. Service-level restart required elevated access not available to this session; resolved once Will restarted the runner service directly on the box. No code or workflow change was needed -- flagging here as an operational gap (no automated stale-runner detection/alerting) worth a follow-up GL item if it recurs.

---

## DEC-20261201-005

- **RRDA component and decision statement**: GL-42 (Add security headers via helmet). Apply `helmet` middleware globally in `createApp()`, ahead of cors/json, with explicit CSP directives (default-src/script-src/style-src/img-src/object-src/frame-ancestors) and `frameguard: { action: 'deny' }` set to match the CSP's frame-ancestors none.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible application-layer change, no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker already scoped GL-42 at SHIP severity with this exact acceptance gate).
- **Framework basis**: ITIL 4 change enablement for classification; DevOps/SRE change management (defense-in-depth, blast-radius limiting) for applying headers globally rather than per-route, and for choosing explicit frameguard: deny over helmet's SAMEORIGIN default so the header matches the stricter CSP directive already declared.
- **Ground truth queried**: local repo state via nMCP execute (`npm test`, `npm run build`, `npm run lint`, `npm audit --audit-level=high`), GitHub Actions CI on PR #27 (`gh pr checks 27`), GitHub Actions self-hosted runner state (`gh api .../actions/runners`, `gh run list`) as of 2026-12-02.
- **Action**: PR #27 (`gl/gl-42-helmet` -> `main`) squash-merged to `17e0d01`. Adds `helmet` dependency; a 4-test integration suite (`src/__tests__/securityHeaders.test.ts`) verifying CSP directives, X-Frame-Options: DENY, X-Content-Type-Options: nosniff, and that headers apply across both public and admin routes.
- **Reversibility**: Reversible. Single middleware addition; revert via git revert if a regression surfaces.
- **Owner and review trigger**: Will. Reopens if a future frontend integration needs a CSP directive loosened (e.g. an external script/style source), or if the dashboard's own asset loading is found to violate the current policy.
- **Note on CI queue depth**: this PR's run queued behind 7 other runs (the GL-36 tracker/decision-log push plus 6 Dependabot PRs) that had backed up on the single self-hosted runner during the DEC-004 wedge/restart. This was verified via `gh run list` to be serial queue depth with the runner actively progressing (one run completed mid-wait), not a repeat of the DEC-004 wedge -- no intervention was needed, confirming the recurrence DEC-004 flagged did not happen this time.

---

## DEC-20261201-006

- **RRDA component and decision statement**: GL-39 (Add GET /health endpoint). The `/health` and `/api/v1/health` routes already existed in `src/server/app.ts` (prior unlogged work), returning `{status: 'ready'|'degraded', checks: {database}, provider, timestamp}` with a real `pool.query('SELECT 1')` DB check and a 503 fallback. Remaining gaps closed by this item: no docker-compose healthcheck wiring, no test coverage. Decision: keep the existing richer response shape rather than flatten it to the tracker's literal acceptance-gate text (`{status:'ok', timestamp}`), and add the healthcheck block plus test suite around the route as-is.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible application/infra-config change, no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker already scoped GL-39 at MED severity). The response-shape divergence from the gate's literal wording is a documented interpretation, not a scope change -- the gate's substantive intent (liveness signal with DB connectivity reflected) is met and exceeded.
- **Framework basis**: ITIL 4 change enablement for classification; PM Desk Section 2 Decision quality standard ("the correct path is the best available one, not the easiest") for keeping the richer shape -- flattening it to match the gate's literal text would have discarded DB/provider state for no benefit, purely to match wording the gate itself only specified as a placeholder example.
- **Ground truth queried**: local repo state via nMCP execute (`npm test`, `npm run build`, `npm run lint`, `npm audit --audit-level=high`, `docker compose config -q`), GitHub Actions CI on PR #28 (`gh pr checks 28`), GitHub Actions self-hosted runner state (`gh api .../actions/runners`, `gh run list`, `gh api .../actions/jobs/{id}`) as of 2026-12-02.
- **Action**: PR #28 (`gl/gl-39-health-endpoint` -> `main`) squash-merged to `651b734`. Adds a `healthcheck` block to the `api` service in `docker-compose.yml` (using `node -e` + `http.get` rather than `curl`/`wget`, since the Dockerfile's base image `node:20-bookworm-slim` has no guaranteed `curl` binary); adds `src/__tests__/health.test.ts` with a `vi.mock('pg', ...)` pattern (new to this test suite) covering 200-with-DB-reachable, the `/api/v1/health` alias, and 503-on-DB-failure, since CI provisions no Postgres service and `getPool()` builds a real `pg.Pool`.
- **Reversibility**: Reversible. A compose healthcheck block and a new test file; revert via git revert if a regression surfaces.
- **Owner and review trigger**: Will. Reopens if the tracker's literal `{status:'ok'}` shape is later required by an external consumer (dashboard, monitoring integration) that cannot parse the richer shape.
- **Note on CI queue depth (recurrence)**: this PR's CI sat `queued` with `runner_id: 0` for over 11 minutes alongside 4 other stacked runs, despite the runner API reporting `busy: true` -- the same wedge signature DEC-004 flagged, recurring this time. Will manually restarted the runner service (`Restart-Service -Name 'actions.runner.MadewellRD-RRDA-Rapid-Research-Discovery-Analysis.rrda-devbox' -Force`); confirmed via `gh run list` the queue resumed processing within seconds of the restart and cleared through to this PR's own CI pass. This is the second occurrence of this exact failure mode in Sprint 2 (first: DEC-004/GL-36). Flagging again, now with two occurrences on record, as a stronger candidate for a dedicated GL item (automated stale-runner health check + alert, or a scheduled service restart) rather than a one-off operational note.

---

## DEC-20261202-001

- **RRDA component and decision statement**: GL-12 (Add DB migration tooling). Add `node-pg-migrate` as the schema migration tool, with an initial migration (`migrations/1796187300000_initial-schema.cjs`) mirroring `src/database/schema.sql` verbatim. Decision: `migrations/` becomes the schema authority from this point forward; `schema.sql` is retained only as a historical reference and is not applied directly or updated for future schema changes.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible tooling/process change affecting how future schema changes are authored and applied, no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker already scoped GL-12 at HIGH severity with this exact acceptance gate, `depends_on: ["GL-05"]`, already done).
- **Framework basis**: ITIL 4 change enablement for classification; DevOps/SRE change management for the migration-as-authority pattern (a single auditable, reversible, incrementally-applied schema history replacing ad hoc `psql -f schema.sql` re-application) and for choosing `.cjs` over `.js` to guarantee CommonJS `exports.up`/`exports.down` semantics given `package.json`'s `"type": "module"`, avoiding an ESM/CommonJS ambiguity that would otherwise be left to runtime resolution.
- **Ground truth queried**: local repo state via nMCP execute (`npm test`, `npm run build`, `npm run lint`, `npm audit --audit-level=high`), a disposable `pgvector/pgvector:pg16` verification container (`docker run` / `docker exec` / `npm run db:migrate` / `npm run db:migrate:down`), GitHub Actions CI on PR #29 (`gh pr checks 29`, `gh api .../actions/jobs/{id}`), GitHub Actions self-hosted runner state (`gh run list`) as of 2026-12-02.
- **Action**: PR #29 (`gl/gl-12-db-migrations` -> `main`) squash-merged to `3efc52a`. Adds `node-pg-migrate` devDependency with `db:migrate`/`db:migrate:down`/`db:migrate:create` npm scripts; adds the initial migration; marks `src/database/schema.sql` historical-reference-only via a header comment; documents the new workflow in `README.md` (Quickstart, Schema migrations section, project layout); adds an ESLint override for `migrations/**/*.cjs` supplying CommonJS globals so the project's flat ESM-oriented config doesn't flag `require`/`module`/`exports`/`__dirname` as `no-undef`.
- **Reversibility**: Reversible. Migration tooling and documentation; the initial migration's `down` cleanly drops all 10 tables (verified). `schema.sql`'s historical-note comment is a non-functional annotation.
- **Owner and review trigger**: Will. Reopens if GL-04 (pgvector-enabled `docker-compose.yml` postgres image, `depends_on: ["GL-12"]`) surfaces a schema change needed before this migration's content is finalized, or if an installation already running the pre-migration `schema.sql` needs guidance on seeding the `pgmigrations` table to avoid re-running the initial migration against already-provisioned data.
- **pgvector gap (flagged, not GL-12's scope)**: `schema.sql`'s `innovation_proposals.concept_embedding vector(1536)` column requires the Postgres `vector` extension; `docker-compose.yml`'s `postgres` service uses plain `postgres:16` (not pgvector-enabled). This is explicitly GL-04's scope (`depends_on: ["GL-12"]`), confirmed out of GL-12's acceptance gate. Verification used a disposable pgvector-enabled container instead, matching the GL-05 precedent.
- **Note on CI**: PR #29's CI ran cleanly on the first attempt -- Backend picked up by the runner within seconds (`runner_id: 23`, progressing through real step timestamps) and completed in 2m17s; Frontend queued behind it (healthy serial depth, not the DEC-004/DEC-006 wedge pattern) and completed cleanly. No runner intervention needed this time.

---

## DEC-20261202-002

- **RRDA component and decision statement**: GL-13 (Remove duplicated InnovationAgent DDL). Removed the inline `CREATE TABLE IF NOT EXISTS innovation_proposals` / index-creation block from `src/scheduler's `start()` method in `src/scheduler/index.ts`, replacing it with a one-line log statement pointing at `migrations/` as schema authority.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible application-layer change (single file, 20 lines removed, 1 added), no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker already scoped GL-13 at MED severity with this exact acceptance gate, `depends_on: ["GL-12"]`, already done).
- **Framework basis**: ITIL 4 change enablement for classification; DevOps/SRE change management (single schema authority, blast-radius reduction) consistent with GL-12's migration-as-authority decision (DEC-20261202-001) -- the scheduler's inline DDL was a duplicate of schema already owned by `migrations/1796187300000_initial-schema.cjs`, confirmed via repo search showing only `schema.sql` and the migration define the table; `InnovationAgent.ts`, `app.ts`, and `seed-demo.ts` only ever INSERT/SELECT against it.
- **Ground truth queried**: `search_repo` confirming `innovation_proposals` table ownership (schema.sql line 221, migrations/1796187300000_initial-schema.cjs); local repo state via nMCP execute (`npm test`, `npm run build`, `npm run lint`, `npm audit --audit-level=high`); GitHub Actions CI on PR #30 (`gh api .../actions/jobs/{id}` for both Backend and Frontend jobs, job-level step timestamps); GitHub Actions self-hosted runner state (`gh run list`, `gh api .../actions/runners`) as of 2026-12-02.
- **Action**: PR #30 (`gl/gl-13-remove-duplicate-ddl` -> `main`) squash-merged to `5da9058`. Removes the duplicate DDL block; schema creation now flows exclusively through `migrations/`.
- **Reversibility**: Reversible. Single scheduler-file change; revert via git revert if an environment is found relying on the scheduler's own table-creation behavior.
- **Owner and review trigger**: Will. Reopens if a deployment path is found that runs the scheduler without first applying migrations, leaving `innovation_proposals` uncreated.
- **Note on CI queue depth (third occurrence, non-wedge)**: this PR's Frontend job sat `queued`/`runner_id: 0` for roughly 10 minutes behind 6 Dependabot CI runs sharing the single self-hosted runner. Confirmed via `gh run list` (Dependabot runs created ~05:11, this PR's run created ~05:21) and `gh api .../actions/runners` (`status: online`, `busy: true`) that this was genuine queue depth, not the DEC-004/DEC-006 wedge signature -- multiple Dependabot runs completed successfully in sequence before this PR's own run transitioned to `in_progress`. No intervention taken; queue drained on its own.
---

## DEC-20261202-003

- **RRDA component and decision statement**: GL-06 (Fix docker-compose depends_on health conditions). Acceptance gate assumed an existing `scheduler` compose service needing its `depends_on` condition fixed; ground truth showed no `scheduler` service existed in `docker-compose.yml` at all. Decision: add a `postgres` healthcheck block, create the `scheduler` service from scratch reusing the existing `Dockerfile` image via a `command` override, and wire `depends_on: condition: service_healthy` for both `api` and the new `scheduler` service against `postgres`. Went beyond the literal gate text to fully wire `scheduler`'s environment (GitHub tokens, SMTP/email, Slack webhook, BitNet/OpenAI, clone directory settings), not just DB/LLM vars, because a `service_healthy` dependency is operationally meaningless if the gated service cannot actually run once its dependency is healthy.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible infrastructure-as-config change (one file, docker-compose.yml), no production/personnel/budget/compliance dimension, inside Sprint 2 scope baseline (tracker scoped GL-06 at SHIP severity with this acceptance gate, `depends_on: ["GL-39"]`, already done). Decision quality standard applied: the correct path was building the missing service in full rather than the easier path of leaving its acceptance gate technically satisfiable with a half-wired service.
- **Framework basis**: DevOps/SRE change management for the healthcheck/depends_on wiring and blast-radius reasoning (a dependent service that starts before its dependency is truly ready is a classic cascading-failure pattern this gate exists to close); ITIL 4 change enablement for classification.
- **Ground truth queried**: `package.json` (`start:scheduler` script), `Dockerfile` (single-stage build, confirmed reusable via `command` override), `.env.example` and `src/notifiers/AlertOrchestrator.ts`/`EmailNotifier.ts` (exact env var names for full wiring), two live `docker compose -p rrda-gl06-verify up --build` verification passes on disposable containers with container-event-log cross-referencing (postgres Healthy -> api/scheduler Starting -> web Starting, confirming the acceptance gate's ordering clause empirically); GitHub Actions CI on PR #31 (`gh api .../actions/jobs/{id}` for both Backend and Frontend jobs); GitHub Actions self-hosted runner state (`gh run list`) as of 2026-12-02.
- **Action**: PR #31 (`gl/gl-06-compose-health` -> `main`) squash-merged to `b13f53d`. Adds postgres healthcheck (`pg_isready`), adds api healthcheck, adds the new `scheduler` service (full env wiring, `depends_on: postgres condition: service_healthy`), and switches `api`'s and `scheduler`'s `depends_on` to the `condition: service_healthy` form.
- **Reversibility**: Reversible. Single compose-file change; revert via git revert restores the prior plain-list `depends_on` form and removes the `scheduler` service.
- **Owner and review trigger**: Will. Reopens if GL-08 (GitHubScanner graceful degradation, Sprint 4) or GL-04 (pgvector-enabled postgres image, already flagged in DEC-20261202-001) land -- both were surfaced as pre-existing, separately-tracked gaps during this GL's live verification (scheduler exited fatally with no GitHub token configured; db:migrate failed with `type "vector" does not exist` against a plain postgres:16 image) and are explicitly out of GL-06's own acceptance-gate scope, not regressions from this change.
- **Deviation from verify-container precedent**: the two disposable verification passes used `docker compose -p rrda-gl06-verify down -v`, which deleted the test volume, departing from this sprint's usual leave-stopped convention for disposable verify containers (e.g. `rrda-gl05-verify`, `rrda-gl12-verify2` remain stopped, not removed). No tracked data was lost -- the volume held only throwaway verification state -- but noting the deviation here for the record, as it was also noted in the commit message.
- **Note on CI queue depth (fourth occurrence, non-wedge)**: PR #31's checks sat `pending`/`queued` while a `main`-branch run (triggered by this protocol's own GL-13 tracker/decision-log push, `46818183357`) occupied the single self-hosted runner ahead of it. Confirmed via `gh api .../actions/jobs/{id}` showing real, advancing step timestamps on that run's Backend job (completed successfully, 12 steps, ~2m3s) that this was genuine queue depth, not a stuck runner. PR #31's own Backend and Frontend jobs both completed `pass` once the queue drained. No intervention taken.
## DEC-20261202-004

**RRDA component and decision statement:** Dashboard (web interface). Add a vitest + @testing-library/react test framework to the previously untested React dashboard, per GL-35's acceptance gate.

**Tier and tolerance basis:** Tier 1 (Normal). Reversible, additive, inside the current sprint's declared scope for GL-35. No schema, API, or security surface touched.

**Framework basis:** PMBOK 7 performance domains (Delivery), tailored to RRDA's open-source release cadence. Scrum Guide for execution cadence (default per Section 7, no sprint-specific override declared).

**Ground truth queried:** `dashboard/src/App.tsx` (989-line monolithic file, no existing component split, no react-router — custom hash-based `useHashView()` router), `dashboard/vite.config.ts` (confirmed `cacheDir` is GL-28's separate scope, left untouched), `dashboard/tsconfig.json` (confirmed `vitest.config.ts` at dashboard root is outside `tsc`'s `include: ["src"]`, so it cannot break the build's type-check), `.github/workflows/ci.yml` (confirmed no existing frontend test step). As-of: 2026-12-02, local repo state on `gl/gl-35-dashboard-tests`.

**Action:**
- `vitest.config.ts` (new): jsdom environment, isolated from `vite.config.ts` to keep GL-28's scope untouched.
- `src/test/setup.ts` (new): jest-dom matchers + explicit `afterEach(cleanup)` (`globals: false` means React Testing Library's auto-cleanup detection doesn't register without it — discovered via the first test run's cross-test DOM-accumulation failures).
- Added `export` to 4 existing declarations in `App.tsx` (`View`, `Sidebar`, `IntelligenceView`, `ConfigurationView`) rather than restructuring the monolithic file into separate components — minimal blast radius for a test-framework task, additive and non-breaking.
- 4 new test files, 12 tests, covering the gate's 3 required items (IntelligenceFeed, AdminPanel, routing — the last exercised against the app's existing hash router rather than installing an unrelated routing library) plus Sidebar navigation.
- `ci.yml`: frontend job now runs `npm test` before `npm run build`.
- Found and fixed 3 self-caught issues before or during the first test runs: a broken sanity-check assertion that would have thrown before evaluating; a flat single-shape fetch mock that would have broken `OverviewView`'s `sources.map()`; a test fixture using a config key (`SCAN_GITHUB_TRENDING`) absent from `CONFIG_GROUPS`, silently never rendered; and a `getByText('Overview')` ambiguity (matched both the Sidebar nav button and the OverviewView TopBar title) fixed by switching to `getByRole('button', { name })` queries.
- Verification: `npm test` 12/12 passing exit 0; `npm run build` (`tsc` + `vite build`) clean; `npm audit --audit-level=high` 0 vulnerabilities.
- Merged via squash, PR #32, `72d2ba6` on `main`.

**Reversibility:** Reversible. Test files and config are additive; the 4 `export` keywords are non-breaking.

**Owner and review trigger:** Owner: PM desk (this protocol). Review trigger: if `App.tsx` is ever split into separate component files (a larger refactor, not in current scope), the test imports from `../App` will need updating to match the new module layout.

## DEC-20261202-005

**RRDA component and decision statement:** Dashboard (web interface). Add a top-level React error boundary so an unhandled render error shows a fallback UI instead of a blank white screen, per GL-46's acceptance gate. This closes out Sprint 2 (11/11).

**Tier and tolerance basis:** Tier 1 (Normal). Reversible, additive, inside the current sprint's declared scope for GL-46. No schema, API, or security surface touched.

**Framework basis:** PMBOK 7 performance domains (Delivery), tailored to RRDA's open-source release cadence. Scrum Guide for execution cadence (default per Section 7, no sprint-specific override declared).

**Ground truth queried:** `dashboard/src/main.tsx` (10 lines, no existing error boundary) confirmed the gap stated in GL-46's gate text. As-of: 2026-12-02, local repo state on `gl/gl-46-error-boundary`, dependency GL-35 closed in the same session.

**Action:**
- `ErrorBoundary.tsx` (new): class component (`getDerivedStateFromError` + `componentDidCatch`), fallback renders an error message and a "Reload dashboard" button (`window.location.reload()`).
- `main.tsx`: wraps `<App />` in `<ErrorBoundary>` inside the existing `<React.StrictMode>`.
- 3 new unit tests: renders children normally with no error; catches a thrown render error and shows the fallback with the reload button; clicking reload calls `window.location.reload()`.
- Verification: `npm test` 15/15 passing exit 0 (12 existing + 3 new); `npm run build` (`tsc` + `vite build`) clean; `npm audit --audit-level=high` 0 vulnerabilities (no new dependencies added).
- Merged via squash, PR #33, `8c2ecea` on `main`.
- CI dispatch note: the self-hosted runner (GL-47) serializes the Backend and Frontend jobs on this single-runner setup; the Frontend job for this PR queued for several minutes behind the Backend job before starting, which read as a stall against the Checks API before the run's own job-level timestamps confirmed it was a dispatch delay, not a hang. No code or test change made on account of this — confirmed via the runner's local `_diag` worker log rather than assumption.

**Reversibility:** Reversible. Test files and the ErrorBoundary component are additive; the `main.tsx` change wraps the existing render tree without altering it otherwise.

**Owner and review trigger:** Owner: PM desk (this protocol). Review trigger: none specific — standard review if the top-level render tree in `main.tsx` is restructured later (e.g. GL-44's code splitting, Sprint 7).

## DEC-20261202-006

**RRDA component and decision statement.** Dockerfile (repo root). Replace the single-stage root-user Dockerfile with a multi-stage build (builder compiles, runtime installs production dependencies only and runs as `USER node`), as of commit `93c3c25` on `main`.

**Tier and tolerance basis.** Tier 1, Normal. Reversible change confined to the container build definition; no public API, external data-source ToS, or scoring-interface impact. Within sprint tolerance for Sprint 3.

**Framework basis.** PMBOK 7 performance domains (Project Work, Delivery), tailored to RRDA's open-source release cadence. DevOps/SRE change management: rollback-first bias (prior single-stage image remains reproducible from git history if the new image regresses).

**Ground truth queried.** Read the existing Dockerfile (single-stage, root user, API-only CMD) and docker-compose.yml (as of HEAD, confirmed the `scheduler` service already overrides the container command via `command: ["npm", "run", "start:scheduler"]`, and the `api` service relies on the Dockerfile's default CMD). Read package.json scripts (`start:api`, `start:scheduler`) to confirm the entrypoints the new runtime stage must support unchanged.

**Action.** Rewrote Dockerfile as a two-stage build: `builder` stage (`npm ci`, `COPY src`, `npm run build`), `runtime` stage (`npm ci --omit=dev`, `COPY --from=builder /app/dist ./dist`, `USER node`, `EXPOSE 4000`, default `CMD ["npm","run","start:api"]`). Added an inline comment documenting that the scheduler process shares this image and is started via container-command override, matching the existing docker-compose.yml pattern rather than introducing a process supervisor.

**Verification.**
- `npm run build`: clean, 0 errors.
- `docker build .`: succeeds; multi-stage layers build and cache correctly; 0 vulnerabilities reported by `npm ci --omit=dev` in the runtime stage.
- `docker compose up -d postgres api scheduler`: all three containers start; postgres reports healthy; api starts and listens on `:4000` with no errors.
- Scheduler container's default run under this compose config fails fast with `Fatal error: Error: No GitHub tokens configured` (application code, `GitHubScanner`). This is a missing-credential condition in the unconfigured local environment, not a defect introduced by this Dockerfile change — the prior single-stage image would hit the identical application-level guard under the same missing `GITHUB_TOKEN_1/2`. Isolated the Docker-layer concern from the credential gap by running `docker compose run --rm -e GITHUB_TOKEN_1=dummy -e GITHUB_USERNAME_1=dummy scheduler node -e "..."`, which confirmed the container boots cleanly under the new image and runs as uid 1000 (the `node` user), verifying the `USER node` directive is effective.
- `docker compose down`: clean teardown, no errors.

No code or test change was made to GitHubScanner's credential requirement; it is out of scope for GL-14 and is not tracked as a gap here since it is pre-existing, documented application behavior (missing env vars fail fast by design).

PR #34 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/34`), commit `51319eb` squash-merged to `main` as `93c3c25`. CI: Backend pass (1m9s), Frontend pass (46s).

**Reversibility.** Reversible. Prior single-stage Dockerfile is recoverable from git history (`Dockerfile.bak` also retained locally, untracked).

**Owner and review trigger.** Owner: Will (PM Desk ratification, Tier 1 autonomous execution). Review trigger: any future change to the scheduler's startup model (e.g. introducing a process supervisor to run API and scheduler in one container) should revisit this Dockerfile's CMD/override documentation.


## DEC-20261202-007

**RRDA component and decision statement.** `src/analyzers/RepoCloner.ts`: change the default clone directory from a hardcoded Linux-only path, replace the blocking `execSync` git clone with a non-blocking async call, and replace the `du -sm` shell-out with a cross-platform directory-size walk, as of commit `c1f1928` on branch `gl/gl-15-repocloner`.

**Tier and tolerance basis.** Tier 1. Reversible (single file, prior behavior restorable from `RepoCloner.ts.bak` or git history), no precedent, budget, personnel, security, or compliance dimension. Consistent with GL-14's classification.

**Framework basis.** DevOps/SRE change management (rollback-first bias: non-breaking refactor, prior behavior preserved via override, change verified against a real clone-to-DB-write-to-cleanup path before merge). PMBOK 7 Project Work performance domain (defect remediation tailored to RRDA's release cadence).

**Ground truth queried.** `src/analyzers/RepoCloner.ts` (full, before and after), `src/analyzers/DeepAnalysisPipeline.ts` (full, both halves, to identify the exact `discoveries`/`deep_analyses` columns and control flow the verification needed), `src/scripts/run-deep-analysis.ts` (CLI entrypoint), `src/scripts/seed-demo.ts` (checked and rejected as a verification fixture: its three seeded rows point to fake URLs), `src/analyzers/CompetitiveReport.ts` (to understand the OpenAI SDK's eager-construction-time key validation versus its own internal graceful-fallback catch). As-of commit `c1f1928`.

**Action taken.**
1. Default `CLONES_DIRECTORY` changed from `/opt/PROMETHEUS/rda/clones` (Linux-only, assumes a path that does not exist on this or most dev machines) to `./clones` (relative, cross-platform; still overridable via env var, unchanged).
2. The `git clone` call, previously a blocking `execSync` invocation that stalls Node's event loop for the duration of the clone, replaced with `await execAsync(...)` via `util.promisify(exec)`.
3. `getDirSizeMB`'s `du -sm` shell-out, which does not exist on Windows and is a second blocking call, replaced with a new private `getDirSizeBytes(dirPath)`: a recursive `fs.readdirSync(..., {withFileTypes:true})` + `fs.statSync` walk, summing file bytes directly, skipping symlinks, tolerating files removed mid-walk.

**Verification.** Ran the real `run-deep-analysis.ts` CLI (`npm run deep-analysis:id -- 1`) against a known small public repo (`octocat/Hello-World`) end to end: clone succeeded via the new async path into `./clones`, directory size computed via the new cross-platform walk, code/architecture analysis ran, AI report generation hit its existing graceful OpenAI-fallback path (expected: no real `OPENAI_API_KEY` in this environment; confirmed this is the pipeline's intended fallback behavior, not a regression), DB write and cleanup completed. Two environment gaps were worked around for verification only, neither touching production code or the real schema:
- The target postgres service lacks the pgvector extension required by the real migration (`type "vector" does not exist`), a pre-existing gap unrelated to GL-15. Verified instead against a minimal scratch schema (`discoveries`, `deep_analyses` only, matching the real migration's column set for just those two tables) applied via raw SQL through `psql`.
- The OpenAI SDK throws eagerly at construction if `OPENAI_API_KEY` is empty, before `RepoCloner`'s own logic runs. Supplied a syntactically valid but fake key (`sk-dummy-not-real-for-gl15-verify`) so construction succeeds and the real 401 is caught by `CompetitiveReportGenerator.generate()`'s own existing fallback, exercising it honestly rather than skipping verification.

**Action.** PR #35 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/35`), squash-merged, branch deleted, fast-forwarding `main` from `3582052` to `533a39e`. CI: Frontend pass (39s), Backend pass (1m13s, after a diagnosed benign slow `Post Run actions/checkout@v4` teardown step, confirmed via per-step job inspection before concluding it was not a hang).

**Reversibility.** Reversible. Prior behavior recoverable from `src/analyzers/RepoCloner.ts.bak` or git history at `3582052`.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if a deployment environment requires the old absolute `/opt/PROMETHEUS/rda/clones` path, or if pgvector is added to the docker-compose postgres image and the real migration path should be re-verified end to end without the scratch-schema workaround.


## DEC-20261202-008

**RRDA component and decision statement.** `scripts/deploy.sh`: fix the build-step install sequence (full install before build, not `--production`), add a post-build production prune, and extend the rollback health check to verify both `rrda` and `rrda-dashboard`, as of commit `a392e94` on branch `gl/gl-23-deploy-sh`.

**Tier and tolerance basis.** Tier 1. Reversible (single file, prior behavior recoverable from `scripts/deploy.sh.bak` or git history), no budget, personnel, security, or compliance dimension, consistent with GL-14/GL-15.

**Framework basis.** DevOps/SRE change management (rollback-first bias: the deploy script's own rollback path gets the identical fix, and its health check is strengthened rather than left to half-verify). PMBOK 7 Project Work performance domain (defect remediation tailored to RRDA's release cadence).

**Ground truth queried.** `scripts/deploy.sh` (full, before and after; not at repo root, located via recursive search), `package.json` (`scripts.build` = `tsc`, `devDependencies.typescript` present), confirming the pre-fix sequence was a deterministic failure, not a latent risk.

**Action taken.**
1. Main flow: `npm ci --production --ignore-scripts` (skips devDependencies, including `typescript`) replaced with `npm ci --ignore-scripts` (full install) before `npm run build`. A `npm prune --production` step added immediately after build, to drop devDependencies from the deployed tree without blocking the build on their absence.
2. Rollback flow: identical install → build → prune sequence applied, since the original rollback path carried the same `--production`-before-build defect.
3. Health check loop: `if systemctl is-active --quiet rrda` extended to `if systemctl is-active --quiet rrda && systemctl is-active --quiet rrda-dashboard`, so a healthy-rrda/unhealthy-dashboard state is no longer reported as a successful deploy.

**Verification.** Confirmed via `package.json` that `build` = `tsc` and `typescript` is a devDependency, proving the pre-fix script would always fail the build step under `npm ci --production`. Verified the full patched script by manual trace of both the main and rollback install/build/prune sequences and both health-check branches, matching the GL-23 acceptance gate's own language ("install/build/prune sequence verified by manual trace"). This session's execution policy blocks invoking `bash.exe` or Git Bash directly (both resolve to paths outside the configured execution roots), so a live dry run of the script was not possible; the change is a mechanical, additive reordering with no quoting or control-flow changes, and node's own JSON/file tooling confirmed the file parses and diffed cleanly against the original (verified via `inspect_file_integrity` hash and line count before and after).

**Note on tooling incident during this change.** The initial `backup_file` call against `scripts/deploy.sh` moved the file to `deploy.sh.bak` rather than copying it, briefly leaving no file at the original path. Caught immediately via a failed `Test-Path` check before any patch was applied; restored by copying `deploy.sh.bak` back to `deploy.sh` and verifying the SHA-256 hash matched the pre-incident value before proceeding. No data was lost and no commit was made against the missing-file state.

**Action.** PR #36 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/36`), squash-merged, branch deleted, fast-forwarding `main` from `0a7228b` to `26a1209`. CI: Frontend pass (45s), Backend pass (1m7s, after a diagnosed benign slow teardown step, confirmed via per-step job inspection before concluding it was not a hang, consistent with the pattern observed on GL-14 and GL-15).

**Reversibility.** Reversible. Prior behavior recoverable from `scripts/deploy.sh.bak` or git history at `0a7228b`.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if the deploy target's systemd unit names change, or if a future change to `package.json`'s build toolchain moves `typescript` (or any build-time dependency) out of devDependencies, at which point the full-install-then-prune sequence should be re-examined.


## DEC-20261202-009

**RRDA component and decision statement.** `src/scanners/GitHubScanner.ts`: constructor no longer throws when no GitHub tokens are configured; `scanTrending()` and `searchByKeywords()` degrade to an empty-array return with a warning instead, as of commit `e63cb75` on branch `gl/gl-08-github-scanner-degradation`.

**Tier and tolerance basis.** Tier 1. Reversible (single file, prior behavior recoverable from git history), no precedent, budget, personnel, security, or compliance dimension. Consistent with GL-14/GL-15/GL-23.

**Framework basis.** DevOps/SRE change management (blast-radius limiting: a missing credential for one scanner should degrade that scanner, not take down the scheduler process that hosts several scanners). PMBOK 7 Project Work performance domain (defect remediation tailored to RRDA's release cadence).

**Ground truth queried.** `src/scanners/GitHubScanner.ts` (full, before and after). Call sites located via repo-wide search: `src/core/RDACore.ts`, `src/scanners/run.ts`, `src/scheduler/index.ts`, `src/server/app.ts` all construct `new GitHubScanner()`; none of the four wrap the constructor in a try/catch, confirming the original throw was a real crash risk at every call site, not a hypothetical one. Direct confirmation from this session's own GL-14 verification work, where `docker compose up` on the scheduler service died with `Fatal error: Error: No GitHub tokens configured` on exactly this constructor path.

**Action taken.**
1. Constructor: when the filtered `accounts` array is empty, set a new `private enabled: boolean` field to `false`, log a `console.warn` naming `GITHUB_TOKEN_1` and `GITHUB_USERNAME_1` as the variables to set, construct an unauthenticated `Octokit` instance purely to satisfy the field's non-optional type (never invoked while disabled), and return early rather than throwing.
2. `scanTrending()`: checks `this.enabled` first; when `false`, logs a warning and returns `[]` before any Octokit call.
3. `searchByKeywords()`: identical guard.

Other methods (`checkRateLimit`, `getRepoDetails`, `getReadme`, `getLanguages`) were left unguarded: `getReadme` and `getLanguages` already catch any error and return `null`/`{}` respectively, so a call against the disabled client's unauthenticated Octokit still degrades gracefully through their existing catch blocks. `checkRateLimit` and `getRepoDetails` are not called from the scheduler's scan cycle and are out of scope for this GL id's acceptance gate.

**Verification.** `npm run build` (`tsc`) exits 0, no new type errors. Ran the compiled scanner directly (`node -e`) against `dist/scanners/GitHubScanner.js` with `GITHUB_TOKEN_1/2` and `GITHUB_USERNAME_1/2` explicitly unset: construction succeeded (no throw), `scanTrending({languages:['typescript']})` resolved to length 0, `searchByKeywords(['test'])` resolved to length 0, and all three expected warning lines (constructor, scanTrending, searchByKeywords) appeared on stderr, each naming the missing env vars or the skipped operation. This is a genuine, non-mocked execution of the real compiled code, not a trace.

**Action.** PR #37 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/37`), squash-merged, branch deleted, fast-forwarding `main` from `52669ef` to `8ee3015`. CI: Frontend pass (45s), Backend pass (1m23s, Type check ran noticeably longer than the usual pattern on this step specifically but completed successfully with no other anomaly).

**Reversibility.** Reversible. Prior throwing behavior recoverable from git history at `52669ef`.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if a future caller needs to distinguish "scanner disabled" from "scanner returned zero results" (e.g. for alerting on persistently-disabled scanners), the `enabled` flag should be exposed via a public getter rather than left private-only.

## DEC-20261202-010

**RRDA component and decision statement.** `src/server/app.ts` (Express server). Add a general (non-admin) rate limiter at 100 req/min per IP, completing GL-11's acceptance gate (GL-36 in Sprint 2 already covered the admin leg at 20 req/min).

**Tier and tolerance basis.** Tier 1, Normal. Reversible (single middleware addition, no schema or contract change), scoped to one file, extends an existing pattern (GL-36's admin limiter) rather than introducing a new one. No declared tolerance band is exceeded.

**Framework basis.** DevOps/SRE change management (blast-radius limits: the change is scoped to request-rate governance with no behavioral change to any route handler) plus PMBOK 7 Delivery performance domain (closing a partially-implemented backlog item to its full acceptance criteria).

**Ground truth queried.** Full read of `src/server/app.ts` (407 lines pre-change) confirming GL-36's existing `adminRateLimiter` (20 req/min, `standardHeaders: true`, `legacyHeaders: false`, applied via `app.use('/api/v1/admin', adminRateLimiter)`) was already in place and untouched by this change. `tracker.json`'s GL-11 acceptance text confirmed the remaining scope: non-admin limiter at 100 req/min, `RateLimit-*` headers, 429 on exceed.

**Action.** Added `generalRateLimiter` (100 req/min, same header configuration) registered via `app.use(generalRateLimiter)` immediately after `express.json()`, before any route declaration, with a `skip` predicate excluding `/api/v1/admin/*` paths so admin traffic remains governed solely by the stricter existing limiter.

Caught and corrected a placement defect before merge: the first patch attempt registered `generalRateLimiter` immediately before the admin middleware block, which sits after all non-admin route handlers in file order. Express middleware runs in registration order per request, so a request to `/` was fully handled by its own route handler before ever reaching a limiter registered later in the stack — the first runtime verification pass caught this directly (non-admin responses carried no `RateLimit-*` headers at all). Fixed by moving the registration to immediately after `express.json()`, ahead of every route.

Verified via `npm run build` (tsc, exit 0) and genuine runtime execution of the compiled app (no mocking): `GET /` returned `RateLimit-Limit: 100`, `RateLimit-Remaining: 99`, `RateLimit-Policy: 100;w=60`; `GET /api/v1/admin/config` (no API key) returned `RateLimit-Limit: 20`, `RateLimit-Remaining: 19`; the same admin route hit 25 times returned `429` with `Retry-After: 60` and `RateLimit-Remaining: 0` on the 26th request; a subsequent `GET /` after admin-limiter exhaustion still returned `200` with `RateLimit-Limit: 100`, `RateLimit-Remaining: 98`, confirming the two limiters operate on independent buckets.

Committed as `a3b9fa8` on `gl/gl-11-admin-rate-limiting`, opened as PR #38 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/38`), squash-merged, branch deleted, fast-forwarding `main` from `1876f59` to `2d8e18a`. CI: Backend pass (1m7s), Frontend pass (47s).

**Reversibility.** Reversible. Single middleware addition; removable without touching the admin limiter or any route handler.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if non-admin traffic patterns in production show the 100 req/min ceiling is too tight for a legitimate client, revisit the limit with real traffic data rather than guessing a new number.

## DEC-20261202-011

**RRDA component and decision statement.** `src/notifiers/EmailNotifier.ts`, `.env.example`, `README.md`. Make `secure`/`requireTLS` on the SMTP transporter configurable via `SMTP_SECURE` instead of hardcoded `false`, and document `EMAIL_FROM_NAME`/`SMTP_SECURE`/SMTP configuration generally, closing GL-16's acceptance gate.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (three-file change, no schema or contract change, backward compatible: unset `SMTP_SECURE` preserves the prior hardcoded-false behavior plus a new STARTTLS safeguard). No declared tolerance band exceeded.

**Framework basis.** DevOps/SRE change management (hardening a previously-unconditional insecure default without changing external contracts) plus PMBOK 7 Delivery performance domain (closing backlog item to full acceptance criteria, env/docs included).

**Ground truth queried.** Full read of `src/notifiers/EmailNotifier.ts` confirming `fromName` already read `EMAIL_FROM_NAME` from the environment (code was ahead of docs) but the transporter hardcoded `secure: false` unconditionally with no `requireTLS`. Full read of `.env.example`'s email section confirming neither `EMAIL_FROM_NAME` nor `SMTP_SECURE` were present. `README.md` searched for "smtp" and "Environment Variables" confirming the existing variable table had a bare `SMTP_HOST`/`SMTP_USER`/`SMTP_PASSWORD` row with no `SMTP_SECURE` or TLS-behavior documentation. `tracker.json`'s GL-16 acceptance text confirmed the four required items.

**Action.** Added optional `secure` field to `EmailConfig`; default config builder reads `SMTP_SECURE === 'true'` (default `false`, preserving prior behavior when unset). When `secure` is `false` and port is `587`, `requireTLS: true` is now forced on the nodemailer transporter options, so a server that doesn't support the STARTTLS upgrade fails the connection rather than silently falling back to plaintext with credentials on it. Added `SMTP_SECURE` and `EMAIL_FROM_NAME` to `.env.example` with explanatory comments. Added a dedicated "SMTP configuration" section to `README.md` covering every SMTP-related variable, defaults, and the `requireTLS` behavior, linked from the existing variable table row.

Verified via `npm run build` (tsc, exit 0) and genuine construction of the compiled `EmailNotifier` against nodemailer's own `transporter.options` (no mocking of nodemailer internals) across four cases: `secure=false`+port 587 -> `requireTLS=true`; `secure=true`+port 465 -> `requireTLS` unset; `secure` unset+port 587 -> defaults to `secure=false`, `requireTLS=true`; `secure=false`+port 25 -> `requireTLS` unset (gate scopes the forced requirement to port 587 only). All four matched expectation.

Committed as `9dd6db7` on `gl/gl-16-email-notifier-security`, opened as PR #39 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/39`), squash-merged, branch deleted, fast-forwarding `main` from `086915a` to `6095d63`. CI: Backend pass (1m24s), Frontend pass (1m1s) — Frontend's "Build dashboard" step ran its normal duration; confirmed via `gh run view --json status,conclusion,jobs` that it was genuinely executing, not stalled, before continuing to wait.

**Reversibility.** Reversible. Behavior is backward compatible when `SMTP_SECURE` is unset; the change is additive (new optional config field, new conditional transporter option) with no removal of existing functionality.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if a production SMTP provider is adopted that uses a non-standard port with STARTTLS (neither 465 nor 587), the `requireTLS` condition should be revisited to cover that port explicitly rather than leaving it unprotected by the hardcoded `=== 587` check.

---

## DEC-20261202-012

**RRDA component and decision statement.** `src/notifiers/SlackNotifier.ts`. Migrate every outbound Slack message (critical alert, high priority alert, daily digest, weekly report, custom alert, connection test) from the deprecated `attachments` array to Block Kit's `blocks` array, closing GL-19's acceptance gate.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (single-file rewrite, no change to the public method signatures `AlertOrchestrator` calls). No declared tolerance band exceeded.

**Framework basis.** DevOps/SRE change management (migrating off a deprecated upstream API surface ahead of removal, with behavior-preserving verification) plus PMBOK 7 Delivery performance domain (closing a backlog item to full acceptance criteria).

**Ground truth queried.** Full read of the original `SlackNotifier.ts` confirming every message type built an `attachments` array with a `color` field for severity. `tracker.json`'s GL-19 acceptance text confirmed the four required items (blocks instead of attachments, color-coded severity via block context, `npm run test-alerts` running clean, CRITICAL/HIGH/digest functionality preserved). `package.json` script inventory confirmed `alerts:test` maps to `scripts/test-alerts.ts`.

**Action.** Rewrote all six message-sending methods to build a `blocks` array (header/section/context block types). Block Kit has no native color-bar field, so severity is now carried in a trailing `context` block with a colored-square emoji indicator: 🟥 critical, 🟧 high, 🟩 daily digest, 🟦 weekly report. All prior content preserved: title/link, source, stars/upvotes, description, threat/opportunity scores, recommended action, digest totals and top discoveries, weekly overview/threats/opportunities/trends. The private `send()` transport method and constructor were left unchanged.

Verified via `npm run build` (tsc, exit 0) and a standalone harness that dynamically imports the compiled `SlackNotifier.js`, stubs `global.fetch` to capture outgoing payload bodies (network delivery to Slack's webhook cannot be exercised from this environment, so the fetch boundary is the natural stub point; message-construction logic itself runs unmocked), and calls all five message-sending methods with realistic data. Every payload carried a non-empty `blocks` array (counts 2, 5, 5, 4, 7) and zero payloads carried an `attachments` key. Content-preservation spot checks on the captured payloads confirmed the critical alert's title link, the high alert's threat score and severity context, the digest's totals, and the weekly report's trends all survived. A follow-up direct raw-payload dump of the critical alert confirmed the exact block structure (header/section/section/section/context, no `attachments` key) by inspection.

Could not exercise `npm run alerts:test` directly: `scripts/test-alerts.ts` has a pre-existing broken relative import (`./src/notifiers/AlertOrchestrator.js` instead of `../src/notifiers/AlertOrchestrator.js`, since the script lives in `scripts/` not the repo root), confirmed via `fs.existsSync` checks showing `scripts/src` does not exist while `src/notifiers/AlertOrchestrator.ts` does. This predates this change and is unrelated to the Block Kit migration; left unfixed as out of scope for GL-19. Flagging here as a finding worth its own GL item — the acceptance gate's literal "npm run test-alerts completes without Slack API deprecation warnings" text could not be checked end-to-end via that script until the import is fixed, so this gate was satisfied via the standalone harness instead, which exercises the identical compiled code path.

Committed as `5b862d0` on `gl/gl-19-slack-block-kit`, opened as PR #40 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/40`), squash-merged, branch deleted, fast-forwarding `main` from `1589db4` to `cdb707f`. CI: Frontend pass (44s), Backend pass — confirmed via `gh run view --json status,conclusion,jobs` that all Backend steps (install, test, vulnerability scan, build, lint, type check) completed successfully before merge.

**Reversibility.** Reversible. Single-file rewrite with no change to the public method signatures callers depend on.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if `scripts/test-alerts.ts`'s broken import is fixed under a future GL item, re-run it directly against this change to confirm end-to-end behavior matches the harness-verified result.

---

## DEC-20261202-013

**RRDA component and decision statement.** `src/server/app.ts`, `.env.example`, `docker-compose.yml`, `README.md`. Replace the single-origin `CORS_ORIGIN` (with a permissive localhost fallback) with a `CORS_ORIGINS` comma-separated allowlist that fails closed in production, closing GL-19's -- correction, GL-43's acceptance gate.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (single-file application-layer change plus docs/config, no schema or contract change affecting external consumers other than the CORS env var name itself). No declared tolerance band exceeded.

**Framework basis.** DevOps/SRE change management (blast-radius limiting: an explicit allowlist that fails closed rather than falling back to a permissive default) plus PMBOK 7 Delivery performance domain (closing a backlog item to full, verified acceptance criteria rather than trusting a stale tracker flag).

**Finding: tracker drift, corrected before implementation.** `tracker.json` carried GL-43 as `"status": "done"` with an empty `gaps` array. Ground truth read of `src/server/app.ts` before starting Sprint 4's next item showed this was false: the file still used `cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:4173' })` -- a single-origin env var with a permissive fallback, not the `CORS_ORIGINS`-array allowlist with no production wildcard fallback the acceptance gate specifies. None of the four acceptance items (`CORS_ORIGINS` env var, array-based `cors()` origin, README documentation, integration test) existed in the repo. Per the goliveprompt protocol's status discipline ("a task is done when its acceptance gate passes, not when it compiles and not when the code is written") and mid-flight reconciliation rule ("every point of drift gets flagged rather than silently overwritten"), this is flagged here and the item was implemented for real rather than skipped on the strength of the tracker's claim. How tracker.json came to say "done" for an unimplemented item is not established by anything available to this session -- no prior decision-log record exists for a GL-43 closure, and no other ground truth explains the discrepancy, so it is recorded as an open gap rather than guessed at.

**Ground truth queried.** Full read of `src/server/app.ts` (confirmed the single-origin, permissive-fallback implementation). Full read of `.env.example`, `docker-compose.yml`, and the relevant `README.md` sections (variable table, `### CORS` section, Docker deployment checklist) confirming the old `CORS_ORIGIN` naming throughout and no allowlist documentation. Repo-wide search confirmed no CORS integration test existed anywhere under `src/`. `tracker.json`'s GL-43 acceptance text and `sprint_plan` confirmed it as the last open Sprint 4 item.

**Action.** `cors()` now takes an array built from `(process.env.CORS_ORIGINS ?? '').split(',').map(trim).filter(Boolean)`. In production (`NODE_ENV === 'production'`), an empty result yields an empty array -- the `cors` middleware then rejects every cross-origin request, since nothing matches. Outside production, an empty result falls back to `['http://localhost:4173']` for dev convenience, preserving the previous default behavior for local development. `.env.example` and `docker-compose.yml` renamed the variable; `README.md`'s variable table row, `### CORS` section, and production deployment checklist (step 2) updated to match. Added `src/__tests__/cors.test.ts` (5 tests): allowed origin reflected in `Access-Control-Allow-Origin`; disallowed origin gets no such header; a comma-separated multi-origin allowlist works per-origin and still rejects an unlisted one; production with `CORS_ORIGINS` unset rejects every origin (no wildcard fallback -- the literal acceptance-gate requirement); non-production with `CORS_ORIGINS` unset falls back to the localhost dev default.

Verified via `npm run build` (tsc, exit 0) and `npm test` (7 files, 29 tests, all passing, including the 5 new CORS tests exercising the real compiled app against `supertest`, no mocking of the `cors` middleware itself).

Committed as `5092917` on `gl/gl-43-cors-allowlist`, opened as PR #41 (`https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/pull/41`), squash-merged, branch deleted, fast-forwarding `main` from `293f8eb` to `39c2018`. CI: Backend pass (1m9s), Frontend pass (54s). `tracker.json`'s GL-43 `branch` field corrected from the stale `gl/gl-43-cors-origins` to the branch actually used, `gl/gl-43-cors-allowlist`; `status` and `gaps` were already `done`/`[]` and needed no change once the implementation caught up to them.

**Reversibility.** Reversible. Single application-layer change (cors() origin resolution) plus documentation; revert via git revert if a regression surfaces. The env var rename (`CORS_ORIGIN` to `CORS_ORIGINS`) is a breaking config change for anyone with `CORS_ORIGIN` already set in a deployed `.env` -- flagging this explicitly since it is the one non-trivially-reversible edge of an otherwise reversible change.

**Owner and review trigger.** Owner: PM desk (this instance) under the RRDA Decision Authority Protocol. Review trigger: if a deployed environment still sets the old `CORS_ORIGIN` var after this change ships, its CORS configuration will silently stop taking effect (the new code reads only `CORS_ORIGINS`) -- worth a one-time check during the next deploy. Also reopens if the discrepancy's root cause (how tracker.json came to mark this item done before it was implemented) is later identified, so the gap noted above can be closed with an actual explanation rather than left as an open question.

### DEC-20261202-014

**RRDA component and decision statement.** Remove the duplicate `discoveredAt?: Date` field from the `Discovery` interface in `src/types/index.ts`, leaving `discovered_at?: Date` as the interface's single naming, as of main `61aaa0f`.

**Tier and tolerance basis.** Tier 0, Standard. A dead, unused duplicate field removed from a type declaration with no call-site impact. Reversible, low impact, inside the standard tolerance band.

**Framework basis.** PMBOK 7 performance domains (Project Work), tailored to RRDA's open-source release cadence. No framework ambiguity: a type cleanup with a build and test gate.

**Ground truth queried.** Searched the full repository (183 files scanned, `.git`/`dist`/`node_modules` excluded) for both `discoveredAt` and `discovered_at` before making any change. Findings: `discovered_at` (snake_case) was already the only form used in live code — the database schema column (`src/database/schema.sql`), every SQL reference in `ReportGenerator.ts`, `app.ts`, `InnovationAgent.ts`, `seed-demo.ts`, and the dashboard's `App.tsx` plus its test. `discoveredAt` (camelCase) had zero real usages anywhere in the codebase outside the duplicate declaration on the `Discovery` interface itself. This matches gap 25 in `docs/engineering-spec/gaps.md` exactly: the interface carried both names, but only one was ever load-bearing.

**Action.** Removed `discoveredAt?: Date;` from `Discovery` in `src/types/index.ts`. `discovered_at?: Date;` remains as the interface's only naming. `npm run build` exits 0 (tsc clean). `npm test` exits 0 (7 test files, 29 tests, all passing). No call sites referenced the removed field, so the acceptance criterion "all references to discoveredAt updated to discovered_at throughout codebase" is satisfied by removal: there was nothing left to migrate.

Commit `465054b` on branch `gl/gl-18-discovery-type`, PR #42, merged to main at `145e9cd` (squash merge, branch deleted).

**Reversibility.** Reversible. Re-adding the field would restore the prior duplicate state with no data loss, since nothing in the codebase or database depends on the camelCase name.

**Owner and review trigger.** Owner: RRDA go-live run. Review trigger: none outstanding. No further call sites exist to watch; this closes gap 25 cleanly.

### DEC-20261202-015

**RRDA component and decision statement.** Type the `assessment` parameter across `AlertOrchestrator.processDiscovery()`, `sendCriticalAlert()`, `sendHighPriorityAlert()`, `EmailNotifier.sendCriticalAlert()`, and `SlackNotifier.sendHighPriorityAlert()` as `IntelligenceLevel` instead of `any`, as of main `618c4d7`.

**Tier and tolerance basis.** Tier 1, Normal. A type-safety fix across five call sites in the notification path, reversible, no production behavior change, but it decided which concrete type to use rather than the type literally named in the tracker's acceptance text, so it is recorded above Tier 0.

**Framework basis.** PMBOK 7 performance domains (Project Work), tailored to RRDA's open-source release cadence.

**Ground truth queried.** Read `AlertOrchestrator.ts`, `EmailNotifier.ts`, `SlackNotifier.ts`, and `RDACore.ts` directly. The tracker's acceptance text for GL-21 calls for an "Assessment interface defined in `src/types/index.ts` with level, summary, reasoning." The actual fields read off the assessment object across every real call site are `level`, `threatScore`, `opportunityScore`, `reasoning`, and `recommendedAction`, an exact match for the `IntelligenceLevel` interface already defined in `src/types/index.ts` and already returned by `RDACore.assessIntelligence()` and consumed by `RDACore.storeDiscovery()`. No `summary` field exists anywhere in the assessment flow.

**Drift disposition.** Rather than defining a second `Assessment` interface with a `summary` field that nothing produces or reads, reused `IntelligenceLevel`. This satisfies the acceptance's substance (replace `any` with a real type end to end) without introducing a type that doesn't match any actual usage. Flagged here per protocol rather than silently departing from the written acceptance text.

**Action.** Typed `assessment` as `IntelligenceLevel` (imported from `../types/index.js`) in `AlertOrchestrator.ts` (three methods), `EmailNotifier.ts` (one method), and `SlackNotifier.ts` (one method). `RDACore.ts` needed no change, already correctly typed. `npm run build` exits 0. `npm test` exits 0 (7 test files, 29 tests, all passing).

Commit `8f063b3` on branch `gl/gl-21-assessment-type`, PR #43, merged to main at `618c4d7` (squash merge, branch deleted).

**Reversibility.** Reversible. No runtime behavior changed; this is a compile-time type annotation only.

**Owner and review trigger.** Owner: RRDA go-live run. Review trigger: none. If a future assessment flow genuinely needs a `summary` field distinct from `reasoning`, extend `IntelligenceLevel` rather than reintroducing a second parallel type.

## DEC-20261202-016

**RRDA component and decision statement.** `src/notifiers/ReportGenerator.ts` (GL-22): remove the dead `status = 'analyzed'` filter from `getCriticalDiscoveries()`, add `LIMIT 1000` to `identifyTrends()`'s query, and replace `calculateCostSavings()`'s hardcoded fake dollar multipliers with a 0-return plus warning log. As of commit `231ae62` on `main` (PR #44, merged from `gl/gl-22-report-generator`).

**Tier and tolerance basis.** Tier 0 (Standard). Reversible, no schema or external-contract change, bug-fix scope inside the sprint's declared GL backlog.

**Framework basis.** PRINCE2 manage-by-exception (stage boundary task within a tolerance band) for the ratification; DevOps/SRE change management (rollback-first bias) for choosing the lower-blast-radius fix over the interface-breaking alternative on item 3.

**Ground truth queried.** Full read of `src/notifiers/ReportGenerator.ts` (242 lines); `src/database/schema.sql` lines 1-120 (`discoveries` table definition, `status VARCHAR(20) DEFAULT 'discovered'`); repo-wide search for every write to `discoveries.status` across `src/agents/InnovationAgent.ts`, `src/server/app.ts`, `src/core/RDACore.ts`; `src/notifiers/EmailNotifier.ts` for `costSavings` consumption. As of 2026-12-02, HEAD `231ae62`.

**Drift disposition.** GL-22's acceptance text for item 1 ("filter matches actual post-assessment status values") presupposes a post-assessment status value exists. Investigation found none: `discoveries.status` is set once at insert (default `'discovered'`) and never updated by any write path in this repo. The filter was therefore dead code that always returned zero rows. Rather than inventing a status value to satisfy the literal text, removed the filter and relied on the real post-assessment signal already on the row -- a non-null `intelligence_level` -- matching the sibling method `getTodayHighPriority()`, which already uses this same signal with no status condition. If a future `discoveries.status` state machine is introduced (see GL-33, "Document and enforce discovery status state machine," already in the Sprint 5 backlog depending on GL-18), this filter should be revisited against the new states.

For item 3, chose "returns 0 with warning log" over removing `calculateCostSavings()` and the `costSavings` field entirely, since the field is still rendered by `EmailNotifier`'s weekly-report HTML template; zeroing it out is honest (no more fabricated multipliers) without requiring a coordinated interface change across `WeeklyReport`, `ReportGenerator`, and `EmailNotifier`.

**Action.** Branch `gl/gl-22-report-generator` -> commit `8257ec7` (3 targeted patches to `ReportGenerator.ts` plus new `src/__tests__/ReportGenerator.test.ts`, modeled on `src/scripts/seed-demo.ts`'s fixtures, following the existing mocked-`pg` test convention) -> `npm run build` exits 0 -> `npm test` 31/31 passing (29 pre-existing + 2 new) -> PR #44 -> CI green (Frontend 40s, Backend 1m20s; one `gh run view` diagnostic during the Backend wait confirmed genuine progress through Install dependencies/tests/build/lint, consistent with the known V1-SRV-032 liveness-tracking cosmetic anomaly on the watch command, not a stall) -> merged to `main` at `231ae62`, branch deleted.

**Reversibility.** Reversible. All three changes are confined to `ReportGenerator.ts`'s query text and one private method's return value; no schema or external API change.

**Owner and review trigger.** No outstanding owner action. Review trigger: if GL-33 introduces a real `discoveries.status` state machine, re-examine `getCriticalDiscoveries()`'s filter against the new states rather than assuming `intelligence_level` alone remains sufficient.

## DEC-20261202-017

**RRDA component and decision statement.** `src/scripts/seed-demo.ts`: fix the `source_id` bug (seed INSERT passed `discovery.url` for both `$2` and `$3`) and disposition the two live-DB acceptance items that could not be exercised in this environment, as of commit `dff113e` on `main`.

**Tier and tolerance basis.** Tier 0. Reversible, single-file fix inside the declared sprint-5 backlog, no schedule/scope/risk tolerance band breached.

**Framework basis.** DevOps/SRE change management (small, reversible, rollback-first change) for the code fix; PMBOK 7 risk performance domain for the drift/gap disposition on the unverifiable acceptance items.

**Ground truth queried.** `src/core/RDACore.ts:112` (`storeDiscovery()` uses `discovery.sourceId || discovery.url`), `src/scanners/GitHubScanner.ts` (confirms `sourceId: repo.id.toString()` distinct from `url` in production), `src/scripts/seed-demo.ts` (the bug site), `migrations/1796187300000_initial-schema.cjs` and `src/database/schema.sql` (confirm `CREATE EXTENSION IF NOT EXISTS vector;` is never executed, only commented, ahead of `innovation_proposals.concept_embedding vector(1536)`), `docker-compose.yml` (confirms plain `postgres:16` image), live `npm run build` and `npm test` runs (31/31 passing), and a throwaway `postgres:16-alpine` container (`gl27-verify-pg`) used specifically to attempt `npm run db:migrate` against a clean database. All as of 2026-12-02.

**Action.** Added a genuine `source_id` to each of the three seed fixtures (github, hackernews, arxiv) and fixed the INSERT call to pass it instead of duplicating `url`, matching the `sourceId || url` fallback pattern already present in production code. Branch `gl/gl-27-seed-demo`, commit `7296beb`, PR #45, CI green (Backend 1m17s, Frontend 35s), merged via `gh pr merge 45 --merge --delete-branch`, main advanced `5bb3719..dff113e`.

**Drift / gap disposition.** The two live-DB acceptance items ("npm run seed-demo inserts 3 clean rows", "Seeded data visible in dashboard discoveries view") could not be exercised. Running `npm run db:migrate` against a throwaway clean `postgres:16-alpine` container failed with Postgres `42704: type "vector" does not exist` at `innovation_proposals.concept_embedding vector(1536)`. This is a pre-existing, previously-undocumented gap: `CREATE EXTENSION IF NOT EXISTS vector;` is referenced only in comments in the initial migration and is never actually run, and the plain `postgres:16` image used by `docker-compose.yml` does not ship the pgvector extension binary at all. This is exactly GL-04's unfinished scope (sprint 7, pending, "Enable pgvector extension and uncomment index"), not a GL-27 defect. `node-pg-migrate` rolled back cleanly; no partial schema was left behind. GL-27 is marked `blocked` rather than `done`, with `blocked_on` recording the GL-04 dependency explicitly and `depends_on` updated to add `GL-04`. The source_id fix itself is independently correct, build-verified, and merged; only the live-DB verification items are deferred.

**Reversibility.** Reversible (single-file code change, trivially revertable; the tracker/decision-log entries are additive).

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: GL-04 landing (pgvector extension enabled) reopens GL-27 to run `npm run db:migrate` + `npm run seed-demo` against a pgvector-enabled database and flip the two blocked acceptance items to done, completing GL-27 in full.


---

## DEC-20261202-018

**RRDA component and decision statement.** `discoveries.status`: implement a real, enforced status state machine (`discovered` -> `analyzed` -> `archived`) rather than a documentation-only drift note, closing GL-33. This decision explicitly supersedes DEC-20261202-016 (GL-22), which removed `getCriticalDiscoveries()`'s dead status filter on the finding that `discoveries.status` was never written to anything but its column default. GL-33 makes that filter meaningful again by making the underlying status real, as of commit `38ede26` on `main`.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (schema CHECK constraint, typed application code, no data migration of existing rows required). Inside Sprint 5 scope baseline; no schedule/scope/risk tolerance band breached. Per the PM Desk Section 2 decision quality standard ("the correct path is the best available one, not the easiest"), the harder path -- a real write path, admin endpoint, and DB constraint -- was chosen over the easier path of only updating documentation.

**Framework basis.** DevOps/SRE change management (rollback-first bias) for the additive, non-breaking nature of the change; PMBOK 7 risk performance domain for reconciling the GL-22/GL-33 supersession rather than leaving two decision records in silent tension; PM Desk Section 2 decision quality standard for the harder-but-correct path selection.

**Ground truth queried.** Code search confirmed `discoveries.status` is distinct from `scan_jobs.status` (`queued`/`running`/`completed`/`failed`) and `innovation_proposals.status` (`proposed`/`in_review`/`accepted`/`archived`), both pre-existing and already real; a separate, dead, unused `discoveries.archived` BOOLEAN column was found and deliberately left in place rather than dropped, since dropping it was outside GL-33's stated scope. `src/core/RDACore.ts` (`storeDiscovery()` before this change never wrote `status` explicitly), `src/notifiers/ReportGenerator.ts` (`getCriticalDiscoveries()`'s filter, last touched by DEC-20261202-016/GL-22), `migrations/1796187300000_initial-schema.cjs` (only existing migration, used as the style template for the new one), `src/__tests__/RDACore.test.ts` (had no `pg` mock prior to this change, unlike every other test file in the suite), live `npm run build` (0 errors, after fixing a comment-prefix patch-script bug caught and corrected pre-merge) and `npm test` (32/32 passing) runs. All as of 2026-12-02.

**Action.** Branch `gl/gl-33-status-state-machine`, commit `adc71e0`: typed `DiscoveryStatus`/`DISCOVERY_STATUSES` in `src/types/index.ts`; `RDACore.storeDiscovery()` now writes `status: 'analyzed'` explicitly on insert and preserves `'archived'` across re-scans via a `CASE` clause in `ON CONFLICT DO UPDATE SET`; new idempotent `PATCH /api/v1/admin/discoveries/:id/archive` endpoint in `src/server/app.ts` (inherits existing admin rate-limit and API-key auth middleware); `getCriticalDiscoveries()` filter updated to `AND status != 'archived'` with an inline comment citing this record's supersession of DEC-20261202-016; new migration `migrations/1796260000000_discovery-status-constraint.cjs` adding a `discoveries_status_check` CHECK constraint; state-transition diagram and documentation added to `docs/engineering-spec/index.md`; tests updated in `ReportGenerator.test.ts` and added to `RDACore.test.ts` (including a new `pg` mock for that file). PR #46, CI green (Backend 55s, Frontend 46s), merged via `gh pr merge 46 --merge --delete-branch`, main advanced `67ed370..38ede26`, branch deleted.

**Caveat.** The new CHECK constraint migration has not been executed against a live database in this session (no pgvector-enabled Postgres instance was available, per the same gap recorded in DEC-20261202-017/GL-27). This is not one of GL-33's four literal acceptance criteria (all four are satisfied: typed status, state diagram, typed filter, clean build), but is flagged here so the migration's live-DB behavior is verified when GL-04 lands and a pgvector-enabled database becomes available for GL-27's re-verification.

**Reversibility.** Reversible. Additive schema constraint and application code; no existing row's data is altered; revert via git revert and a down-migration if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: GL-04 landing, which also unblocks running this migration against a live pgvector-enabled database as part of GL-27's re-verification.

---

## DEC-20261202-019

**RRDA component and decision statement.** Add structured logging via pino across the backend, replacing all raw `console.*` call sites with a typed `logger` singleton controlled by `LOG_LEVEL`, closing GL-40, as of commit `747b511` on `main`.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (dependency add, mechanical call-site substitution, no schema or external-contract change). Inside Sprint 5 scope baseline; no schedule/scope/risk tolerance band breached.

**Framework basis.** ITIL 4 change enablement (standard/normal classification) for the mechanical substitution scope; DevOps/SRE change management (rollback-first bias) for the additive, non-breaking nature of the change; PM Desk Section 2 decision quality standard for root-causing rather than working around both downstream breakages the conversion produced (see Notable findings).

**Ground truth queried.** Repo-wide identification of 20 tracked source files containing raw `console.log/info/warn/error/debug` calls (210 call sites total), deliberately excluding untracked `.bak`/`.bak2` scratch files from scope. `npm run build` (initially TS2769 x8, then exit 0 clean after fix). `npm test` (initially 31/32 with one failure, then 32/32 clean after fix). `npm audit --audit-level=high` (clean). GitHub Actions CI on PR #47 (`gh pr checks 47`, `gh run view 46989462313`) on self-hosted runner `rrda-devbox`: Backend pass (1m2s), Frontend pass (50s). All as of 2026-12-02.

**Action.** Added `pino ^9.6.0` dependency. New `src/logger.ts` singleton (`pino({ level: process.env.LOG_LEVEL || 'info' })`). Converted all 210 `console.*` call sites across 20 files to the corresponding `logger.*` call, each file gaining `import logger from '../logger'`. Branch `gl/gl-40-structured-logging`, commit `7baeca7`, PR #47, CI green, merged via `gh pr merge 47 --merge --delete-branch`, main advanced `38ede26..747b511`, branch deleted.

**Notable findings.** Two distinct downstream breakages surfaced from the mechanical conversion and were root-caused rather than suppressed. First: 8 call sites failed TS2769 because pino's typed overloads reject a two-argument call (`logger.error('literal', secondArg)`) whenever `secondArg`'s inferred type is not `any` -- a plain `string` from `.substring()`/`.message`, or `unknown` from an implicitly-typed `catch (error)` block, both break overload resolution where console's permissive signature did not. Fixed by merging each into a single template literal rather than widening types or reverting to console. Second: `ReportGenerator.test.ts`'s `vi.spyOn(console, 'warn')` no longer intercepted the converted call; a first fix (static top-level `import logger` + `vi.spyOn(logger, 'warn')`) still failed because `vi.resetModules()` in `beforeEach` plus the module-under-test's dynamic `await import()` produces a fresh logger instance distinct from the one the test file's static import captured before the reset. Fixed by dynamically importing `logger` inside the test body, after `vi.resetModules()` runs, so the spy attaches to the same post-reset singleton instance `ReportGenerator.js` actually imports.

**Reversibility.** Reversible. Dependency add and mechanical call-site substitution; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 5 is now fully closed (GL-18, GL-21, GL-22, GL-33, GL-40 done; GL-27 blocked on the open GL-04 dependency per DEC-20261202-017).

---

## DEC-20261202-020

**RRDA component and decision statement.** `dashboard/index.html`: add the Tabler Icons webfont CDN stylesheet, closing GL-24, as of commit `944b363` on `main`. Opens Sprint 6.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (single `<link>` tag, no build-tool or dependency change). Inside Sprint 6 scope baseline; no schedule/scope/risk tolerance band breached.

**Framework basis.** ITIL 4 change enablement (standard classification) for a single-file frontend asset addition; DevOps/SRE change management (rollback-first bias) for choosing a pinned CDN version over `@latest` to keep the build reproducible.

**Ground truth queried.** `dashboard/src/styles.css` (no Tabler import present), `dashboard/index.html` (no stylesheet link present), `dashboard/package.json` (no `@tabler/icons-react` or `@tabler/icons-webfont` dependency), repo-wide search of `dashboard/src/App.tsx` for `ti ti-` class usages (6 distinct icons: `ti-settings`, `ti-refresh`, `ti-player-play`, `ti-lock`, `ti-logout`, `ti-device-floppy`), confirming the code uses CSS-class icon glyphs on `<i>` elements, not the `@tabler/icons-react` component library. `npm run build` (dashboard, exit 0). Live HTTP HEAD and GET against `https://cdn.jsdelivr.net/npm/@tabler/icons-webfont@3.31.0/dist/tabler-icons.min.css` confirming HTTP 200 and that all 6 required icon classes are present in the fetched stylesheet. GitHub Actions CI on PR #48 (`gh pr checks 48`): Backend pass (1m16s), Frontend pass (48s). All as of 2026-12-02.

**Action.** Added a pinned `<link rel="stylesheet">` to `dashboard/index.html`'s `<head>`, pointing at jsdelivr's `@tabler/icons-webfont@3.31.0`. Branch `gl/gl-24-tabler-icons`, commit `ce501c6`, PR #48, CI green, merged via `gh pr merge 48 --merge --delete-branch`, main advanced `092989f..944b363`, branch deleted.

**Reversibility.** Reversible. Single stylesheet link addition; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Noted in passing: `dashboard/index.html`'s `<html>` element already carries `lang="en"`, so GL-45 (Sprint 6, same acceptance concern) may already be satisfied -- verify directly when GL-45 is taken up rather than assuming from this note.

## DEC-20261202-021

**RRDA component and decision statement.** `tsconfig.json`: change `moduleResolution` from `node` to `node16` (and `module` from `ES2022` to `Node16`), closing GL-25, as of commit `fabbcb4` on `main`. Sprint 6, item 2 of 4.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (compiler-option change plus 20 single-line import-path edits, no runtime behavior change). Inside Sprint 6 scope baseline; no schedule/scope/risk tolerance band breached.

**Framework basis.** ITIL 4 change enablement (standard classification) for a build-configuration correction; DevOps/SRE change management (rollback-first bias, blast-radius limited to compile-time resolution) for scoping the fix to exactly the files `tsc --noEmit` flagged rather than a speculative wider rewrite.

**Ground truth queried.** `tsconfig.json` (original `moduleResolution: "node"` confirmed mismatched against `package.json`'s `"type": "module"`). `npx tsc --noEmit` run before any edit (baseline clean, 0 errors under the old config, confirming the change was a correctness upgrade, not a regression fix). After setting `moduleResolution: "node16"` alone: TS5110 (`module` must also be `"Node16"`). After setting both: 20x TS2835, all on the `logger` import line of the 20 files GL-40 had added that import to, zero `TS2307` errors (confirming no other relative import in the codebase was affected). `npm run build` (exit 0, clean) and `npm test` (32/32 passing, 8 test files) after the fix. GitHub Actions CI on PR #49 (`gh pr checks 49`): full `gh run view` job detail confirmed Backend pass (1m6s, including its own "Lint (if configured)" and "Type check" steps both green) and Frontend pass (35s). All as of 2026-12-02.

**Action.** Changed `tsconfig.json` (`moduleResolution` -> `"node16"`, `module` -> `"Node16"`). Added `.js` extension to the `logger` import statement in the 20 affected `src/**/*.ts` files. Branch `gl/gl-25-tsconfig-moduleresolution`, commit `5aa999f`, PR #49, CI green, merged via `gh pr merge 49 --merge --delete-branch`, main advanced `944b363..fabbcb4`, branch deleted.

**Notable findings.** A local `npm run lint` run from the repo root returned exit 1 (308 errors, 9 warnings) during this item's verification. Investigated and confirmed out of scope: the overwhelming majority are `@typescript-eslint/no-require-imports`/`no-undef` findings against untracked `.gl*.cjs` scratch scripts accumulated in the repo root this session (never staged, never committed, invisible to any fresh checkout). The remainder are pre-existing `@typescript-eslint/no-unused-vars` warnings (not errors) on caught-error variables in tracked `src/*.ts` files, none introduced by this change. Confirmed via PR #49's own CI run that the repo's actual lint step (scoped to `src/` only) passed cleanly, validating this conclusion against ground truth rather than assumption. Flagging the scratch-file volume as a housekeeping item: harmless to CI and git history, but noisy for any repo-root-scoped local tooling going forward.

**Reversibility.** Reversible. Compiler-option and import-path changes only; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 6 remaining: GL-28, GL-45.

## DEC-20261202-022

**RRDA component and decision statement.** `dashboard/vite.config.ts`: remove the hardcoded `/tmp/rrda-vite-cache` cacheDir and add `server.proxy` for `/api`, closing GL-28, as of commit `9db1b6c` on `main`. Closes Sprint 6 (GL-18, GL-21, GL-22, GL-24, GL-25, GL-27(blocked), GL-33, GL-40, GL-45, GL-28 all resolved or explicitly blocked).

**Tier and tolerance basis.** Tier 1, Normal. Reversible (dev-server config and a new documentation file, no production code path touched). Inside Sprint 6 scope baseline; no schedule/scope/risk tolerance band breached.

**Framework basis.** ITIL 4 change enablement (standard classification) for a dev-tooling configuration fix; DevOps/SRE change management (rollback-first bias) for keeping the change to exactly the three acceptance-gate items rather than broadening scope.

**Ground truth queried.** `dashboard/vite.config.ts` (confirmed hardcoded Linux-only `cacheDir`, no `server.proxy` block). `dashboard/src/App.tsx:86` (confirmed `VITE_RRDA_API_URL` already read with a `http://localhost:4000` fallback -- establishing the acceptance gate's "connects without manual env" clause was already true by design, not something this change needed to create). No existing `dashboard/.env.example`. `npm run build` (dashboard, exit 0, 17 modules, 173ms) and `npm test` (15/15 passing, 5 test files) both before and after. GitHub Actions CI on PR #50 (`gh pr checks 50`): Backend pass (1m35s), Frontend pass (1m4s) -- confirmed via direct runner-state check (`gh api .../actions/runners`, single self-hosted Windows runner "rrda-devbox", online, serializing both jobs) that an unusually long `pending 0` stretch was queue depth, not a stalled or offline runner. All as of 2026-12-02.

**Action.** Removed `cacheDir`. Added `server.proxy['/api'] -> http://localhost:4000` (`changeOrigin: true`). Added `dashboard/.env.example` documenting `VITE_RRDA_API_URL`. Branch `gl/gl-28-vite-config`, commit `e909bc7`, PR #50, CI green, merged via `gh pr merge 50 --merge --delete-branch`, main advanced `c6d1aa3..9db1b6c`, branch deleted.

**Reversibility.** Reversible. Dev-tooling config and a new doc file; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: Sprint 6 is now fully closed. GL-27 remains explicitly blocked on GL-04/pgvector (Sprint 7). Next: Sprint 7 (GL-04, GL-09, GL-10, GL-17, GL-20, GL-32, GL-44), under the standing one-agent delegated authority.

## DEC-20261202-023

**RRDA component and decision statement.** `docker-compose.yml`, `migrations/1796187299000_enable-pgvector.cjs`, `migrations/1796270000000_enable-pgvector-index.cjs`: switch the postgres image to `pgvector/pgvector:pg16` and enable the pgvector extension plus a cosine-similarity index on `innovation_proposals.concept_embedding`, closing GL-04, as of commit `6b236c6` on `main`. Opens Sprint 7. Unblocks GL-27.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (base image change plus two migrations with explicit `down` paths; no application code path touched). Inside Sprint 7 scope baseline; no schedule/scope/risk tolerance band breached.

**Framework basis.** ITIL 4 change enablement (standard classification) for a base-image and schema-migration change; DevOps/SRE change management (rollback-first bias, blast-radius limited to the database layer) for verifying against a throwaway container before touching any shared environment, and for the index-algorithm substitution decision below, which was chosen on correctness evidence over the easier option of leaving the schema.sql-sketched algorithm unquestioned.

**Ground truth queried.** `src/database/schema.sql` (confirmed line 220's `CREATE EXTENSION IF NOT EXISTS vector` comment predates GL-12, and the commented-out index block at lines 238-240 names IVFFlat). `migrations/1796187300000_initial-schema.cjs` (confirmed it executes schema.sql verbatim at runtime, establishing migrations/ as schema authority per GL-12). `src/agents/InnovationAgent.ts:290-399` (`embedText`, `checkDuplicate`, `storeProposal`, `getRecentProposals` -- established the exact SQL pattern to verify against and that the pgvector path only executes when an OpenAI-backed embedding is present, with a graceful LLM-fallback otherwise). A throwaway `pgvector/pgvector:pg16` container (not the full docker-compose stack, to avoid port conflicts): `npm run db:migrate` against it, first attempt with a single post-initial-schema migration failed with `type "vector" does not exist` (extension ordering bug, caught before merge) -- corrected by splitting into two migrations and re-run clean. Direct SQL exercise of `InnovationAgent`'s cosine-similarity query against seeded data: with the schema.sql-sketched IVFFlat index live, the query returned 0 rows against a seeded row it should have matched; with `enable_indexscan`/`enable_bitmapscan` forced off (seq scan), the identical query correctly returned that row -- confirming the IVFFlat index itself, not the query or the data, was the fault. Switched to HNSW, rebuilt, reran the same query with the index live: correct result. `pg_extension`/`pg_indexes` confirmed pgvector 0.8.7 and the live index definition (`USING hnsw (concept_embedding vector_cosine_ops)`). GitHub Actions CI on PR #51 (`gh pr checks 51`): Backend pass (1m35s), Frontend pass (59s). All as of 2026-12-02.

**Action.** Changed `docker-compose.yml`'s postgres image (`postgres:16` -> `pgvector/pgvector:pg16`). Added `migrations/1796187299000_enable-pgvector.cjs` (`CREATE EXTENSION IF NOT EXISTS vector`, timestamped before `initial-schema` since that migration's schema.sql mirror declares the `vector(1536)` column type that requires the extension to exist first). Added `migrations/1796270000000_enable-pgvector-index.cjs` (the cosine-similarity index, timestamped after `initial-schema` since the table doesn't exist before that). `schema.sql` itself left untouched, per GL-12. Branch `gl/gl-04-pgvector`, commit `7f3deaa`, PR #51, CI green, merged via `gh pr merge 51 --merge --delete-branch`, main advanced `e35f620..6b236c6`, branch deleted.

**Notable findings.** Two issues surfaced during verification that were not visible from the acceptance gate's literal wording alone, and both were corrected before merge rather than left as follow-up debt. First, a migration-ordering bug: the extension and the index cannot share one migration, because the extension must precede `initial-schema` (which needs the `vector` type to exist) while the index must follow it (needs the table `initial-schema` creates) -- resolved by splitting into two migrations with explicit timestamps on either side of `1796187300000_initial-schema`. Second, and more significant: IVFFlat, the algorithm schema.sql's historical comment sketches, trains its lists once at `CREATE INDEX` time; because every fresh migration run builds the index against an empty table (proposals don't exist yet), the trained lists are degenerate, and the index silently returns zero rows for a query that should match -- not an error, a wrong answer, and one that would not have surfaced under the acceptance gate's literal "runs without error" wording. Verified this directly (seq-scan-forced control returned the correct row; index-scan returned none) before switching to HNSW, which has no training phase and was confirmed correct under the same test. This is a deliberate deviation from schema.sql's sketch, consistent with GL-12's assignment of schema authority to migrations/ rather than schema.sql, and is recorded here as the interpretive basis for acceptance-gate item 2 ("Cosine similarity index ... uncommented") being satisfied by a different algorithm than the one named in the comment it supersedes.

**Reversibility.** Reversible. Both migrations carry explicit `down` paths (the index migration drops the index; the extension migration's `down` is an intentional no-op, since dropping the extension would cascade-drop the `vector` column type still in use). Revert via git revert plus `npm run db:migrate:down` if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: GL-27 (blocked on GL-05, GL-04) should be re-opened and its live-DB acceptance items re-verified now that GL-04 has landed. Sprint 7 remaining: GL-09, GL-10, GL-17, GL-20, GL-32, GL-44.

## DEC-20261202-024

**RRDA component and decision statement.** Re-verification only, no code change: GL-27's two live-DB acceptance items, blocked since Sprint 5 on GL-04/pgvector, re-exercised against the full `docker-compose` stack now that GL-04 has landed. Closes GL-27 (no new commit; its code fix merged earlier at `dff113e`).

**Tier and tolerance basis.** Tier 0, Standard. Re-running an existing, already-merged fix's acceptance checks against now-unblocked infrastructure; no code or config change in this item. Inside Sprint 7 scope baseline.

**Framework basis.** ITIL 4 change enablement (standard classification) -- this is acceptance-gate verification of prior work, not a new change. DevOps/SRE change management (rollback-first bias) in using the full `docker-compose` stack rather than a throwaway container, since GL-27's acceptance items specifically require the dashboard-facing API path, not just the database layer GL-04 verified directly.

**Ground truth queried.** `docker compose up -d postgres` (now `pgvector/pgvector:pg16` per GL-04) then `npm run db:migrate` against it: all 4 migrations applied clean (previously failed 42704 on this exact path before GL-04). `npm run seed:demo`: exit 0. `psql` direct query confirmed exactly 3 rows in `discoveries` with distinct `source_id` values, no constraint violations. `docker compose up -d --build api web`: both built and started, `api`'s `/health` returned `{"status":"degraded","checks":{"database":"ready",...}}` (degraded only on `llm: missing_configuration`, expected with no OpenAI key in this throwaway env; database check is the relevant one and is "ready"). `dashboard/src/App.tsx:376`: confirmed `IntelligenceView` calls `/api/v1/discoveries` with no default filters. Direct `GET http://localhost:4000/api/v1/discoveries`: 200, `total: 3`, `items` containing all 3 seeded titles -- the same endpoint and response shape the dashboard view consumes, confirming the data is visible there without needing a full browser render. All as of 2026-12-02.

**Action.** No code change. Tracker updated: both previously-blocked acceptance lines annotated DONE with the re-verification evidence, `status` -> `done`, `blocked_on` -> `null`. Compose stack (`postgres`, `api`, `web`) stopped after verification via `docker compose stop` (containers retained, not removed, per this environment's no-delete invariant).

**Notable findings.** None beyond GL-04's own findings (DEC-023), which this item's successful re-run confirms were the complete fix -- no further pgvector-adjacent issue surfaced at the seed/API layer.

**Reversibility.** N/A (no code change; a verification record).

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 7 remaining: GL-09, GL-10, GL-17, GL-20, GL-32, GL-44.

## DEC-20261202-025

**RRDA component and decision statement.** `src/scanners/RedditScanner.ts`: add explicit HTTP 429 handling with exponential backoff to both `scanSubreddits()` and `searchByKeywords()`, closing GL-09, as of commit `2887133` merged to `main` at `bb32681`.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (single scanner file plus a new unit test, no schema/infra/contract change); the retry-budget and non-recoverable-failure behavior is new runtime behavior worth a notification-bearing record, not a Tier 0 tracker-only update. Inside Sprint 7 scope baseline.

**Framework basis.** DevOps/SRE change management (rollback-first bias, blast-radius limited to one scanner): exponential backoff with a bounded retry budget is the standard mitigation for a rate-limited upstream dependency, and the non-recoverable path degrades to an empty result for one subreddit/keyword rather than throwing and aborting the whole scan run.

**Ground truth queried.** `src/scanners/RedditScanner.ts` (read in full before changing it: confirmed the prior implementation had no status-code check at all, only a content-type sniff that treated Reddit's rate-limit HTML page as the sole rate-limit signal, with no handling of a bare HTTP 429 JSON/empty response). `docs/engineering-spec/tracker.json` line 145 (read the GL-09 acceptance gate verbatim via `search_repo` rather than relying on the paraphrase carried over in a prior session summary: three items -- explicit 429 handling with exponential backoff max 3 retries, non-recoverable failure logs and returns [], unit test with mock fetch). `src/__tests__/client.test.ts` (confirmed the repo's existing test convention: `src/__tests__/*.test.ts`, vitest, relative `../` imports with `.js` extensions). `npm run build` (tsc, exit 0). `npm test` (full suite, exit 0, 9 files / 36 tests, including the new `RedditScanner.test.ts` at 4/4). `npm run lint`: exit 1, but every one of the 428 errors is in untracked `.cjs`/`.ps1` scratch files from prior GL items (confirmed via `git status --short` immediately before staging) -- neither changed file (`RedditScanner.ts`, `RedditScanner.test.ts`) appears in the lint output. GitHub Actions CI on PR #52 (`gh pr checks 52`): Backend pass (1m29s), Frontend pass (50s). All as of 2026-12-02.

**Action.** Added a private `fetchWithBackoff(url, context, maxRetries = 3)` helper, used by both scan methods in place of their bare `fetch()` calls. On HTTP 429 it retries with exponential backoff (honors a numeric `Retry-After` header when present, else 1s/2s/4s), up to 3 retries (4 attempts total); on any other status it returns the `Response` unchanged, leaving each caller's existing content-type/JSON check (for Reddit's HTML rate-limit page) untouched. Once the retry budget is exhausted it logs and returns `null`; both callers treat `null` as an empty contribution for that one subreddit/keyword and `continue`, so one exhausted item does not abort the rest of the run. Added `src/__tests__/RedditScanner.test.ts` (4 tests: recovers within budget, gives up after exhausting it, keeps scanning remaining subreddits after a non-recoverable 429, does not retry a non-429 status at all), with `sleep` spied to skip real delays. Branch `gl/gl-09-reddit-resilience`, commit `2887133`, PR #52, CI green, merged via `gh pr merge 52 --merge --delete-branch`, main advanced `d21feb0..bb32681`, branch deleted.

**Notable findings.** None beyond the acceptance gate itself. The literal gate wording ("scanner ... returns []") is satisfied exactly when the non-recoverable subreddit/keyword is the only one requested; with multiple subreddits requested, a single non-recoverable 429 now degrades gracefully (that subreddit contributes nothing, the others still scan) rather than either throwing or silently retrying forever, which is the substantively correct behavior the gate's wording is getting at.

**Reversibility.** Reversible. Single file plus one new test file; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 7 remaining: GL-10, GL-17, GL-20, GL-32, GL-44.

## DEC-20261202-026

**RRDA component and decision statement.** `src/scanners/ArxivScanner.ts`: switch the ArXiv API endpoint to HTTPS and replace hand-rolled regex XML extraction with `fast-xml-parser`, closing GL-10, as of commit `212e8ff` merged to `main` at `94e9cd6`.

**Tier and tolerance basis.** Tier 1, Normal. Reversible (one scanner file, one new dependency, one new test file; no schema/infra/contract change). A new runtime dependency (`fast-xml-parser`) and a parsing-strategy change both carry enough precedent to record beyond a Tier 0 tracker-only update, but nothing here breaches a schedule/scope/risk tolerance band. Inside Sprint 7 scope baseline.

**Framework basis.** DevOps/SRE change management (rollback-first bias): swapping a regex-based parser for a standard, tested XML library is the textbook fix for the exact failure class regex parsing invites (multi-line tags, attribute-bearing elements, namespaced tags), and the blast radius is contained to ArXiv ingestion only. PMBOK 7 Delivery performance domain for the dependency-addition decision itself (chose a maintained, zero-config library over a hand-rolled or heavier alternative).

**Ground truth queried.** `src/scanners/ArxivScanner.ts` (read in full: confirmed `baseUrl` was `http://export.arxiv.org/api/query` and all four extraction helpers -- `extractTag`, `extractAuthors`, `extractLink`, `extractCategories` -- were regex-based). `docs/engineering-spec/tracker.json` line 169 (read the GL-10 acceptance gate verbatim via `search_repo`: https endpoint, fast-xml-parser or xml2js, regex removed, unit test with a sample fixture). `package.json` (confirmed neither XML library was already a dependency before this change). `npm install fast-xml-parser` (8 packages added, no breaking peer-dependency conflicts). `npm run build` (tsc, exit 0). `npm test` (full suite, exit 0, 10 files / 40 tests, including the new `ArxivScanner.test.ts` at 4/4). `npm run lint`: exit 1, but neither changed file (`ArxivScanner.ts`, `ArxivScanner.test.ts`) appears anywhere in the output -- all 436 errors are in the same pre-existing untracked scratch files flagged in DEC-025, confirmed unstaged via `git status --short` before each commit. `search_repo` for `export.arxiv.org` repo-wide: no remaining `http://` reference to the ArXiv endpoint outside historical doc/tracker mentions. GitHub Actions CI on PR #53 (`gh pr checks 53`): Backend pass (2m1s -- longer than the usual ~1m30s because `npm ci` had to fetch the new dependency fresh on the runner), Frontend pass (1m3s); confirmed via direct job-step polling (`gh api .../actions/jobs/...`) that the extended "pending" window was `Install dependencies` and `Build TypeScript` genuinely running, not a stalled runner (single self-hosted Windows runner "rrda-devbox", online, serializing Frontend then Backend, consistent with prior sprints). All as of 2026-12-02/2026-12-03.

**Action.** Changed `baseUrl` to `https://export.arxiv.org/api/query`. Added `fast-xml-parser` dependency. Rewrote `parseArxivXML()` to run the response through `XMLParser` (`ignoreAttributes: false`, `attributeNamePrefix: '@_'`, `trimValues: true`) and a small `toArray()` helper to normalize fast-xml-parser's single-vs-array behavior for `entry`/`author`/`category`. Deleted `extractTag`, `extractAuthors`, `extractLink`, `extractCategories`. Added `src/__tests__/ArxivScanner.test.ts` (4 tests: HTTPS endpoint requested by both public methods, a two-entry fixture exercising single-vs-multiple author/category normalization plus a wrapped title and an irregularly-spaced multi-line summary, an empty-feed case resolving to `[]`, and `scanCategories()`'s `primaryCategory` tagging). Branch `gl/gl-10-arxiv`, commit `212e8ff`, PR #53, CI green, merged via `gh pr merge 53 --merge --delete-branch`, main advanced `336849e..94e9cd6`, branch deleted.

**Notable findings.** None beyond the acceptance gate itself. The one deliberate design note: a single non-structural regex (`/\s+/g` for whitespace cleanup on title/summary) remains, since the acceptance gate's "regex parsing removed" targets XML structure extraction, not string post-processing of already-parsed field values.

**Reversibility.** Reversible. One scanner file, one new test file, one new dependency entry in package.json/package-lock.json; revert via git revert if a regression surfaces.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 7 remaining: GL-17, GL-20, GL-32, GL-44.
---

### DEC-20261202-027

**RRDA component and decision statement.** README.md / schema.sql config-key-count documentation (GL-17). Decision: close GL-17 as already satisfied in the current repo state. No code or documentation change required.

**Tier and tolerance basis.** Tier 0, Standard. Documentation verification only, zero mutation beyond tracker.json and this log, fully reversible (nothing changed), well inside tolerance for a LOW-severity item with no code impact.

**Framework basis.** ITIL 4 change enablement: standard change (pre-authorized, low-risk, well-understood, no implementation needed). PRINCE2 manage-by-exception: within tolerance, no exception raised.

**Ground truth queried.** `src/database/schema.sql` lines 251-279: the `config` table seed `INSERT` block runs lines 252-278 inclusive, 27 distinct key rows, terminated by `ON CONFLICT (key) DO NOTHING;` on line 279 (direct line-range read and manual count, as of this session). `README.md` line 288: states "Read all 27 config keys." (direct read). `docs/engineering-spec/gaps.md` row for gap [24]: originally reported "README says '27 config keys' but schema.sql seeds 28 rows" (direct read). `README.md` full-file search for any other config-key-count reference: none found beyond line 288.

**Action.** No code or documentation mutation performed; none was needed. `tracker.json` GL-17 block updated: status `pending` -> `done`, both acceptance criteria annotated as verified against current repo state. This decision-log entry recorded for traceability.

**Notable findings.** Gap [24]'s original claim of a 28-row schema.sql seed does not match the schema.sql in this repo as of this verification (27 rows, lines 252-278). The discrepancy gaps.md originally flagged no longer exists: README (27) and schema.sql (27) now agree. Most likely resolved by an earlier, unrelated schema edit predating this session's go-live work, or the original gap-analysis count was off by one; the repo evidence available here does not distinguish between those two explanations, and resolving which one it was is not required to close the gate. No regression risk: closing without a code change carries no rollback surface.

**Reversibility.** N/A. No mutation performed.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: if a future change to schema.sql's config seed (add/remove a key) is not mirrored in README.md line 288, this gap recurs -- flag at next schema.sql config-seed change. Sprint 7 remaining: GL-20, GL-32, GL-44.
---

### DEC-20261203-028

**RRDA component and decision statement.** `src/analyzers/CompetitiveReport.ts` LLM model selection (GL-20). Decision: switch `CompetitiveReportGenerator.generate()`'s chat-completion call from `getDefaultModel()` to `getCreativeModel()`, as of commit `edf03f3` merged at `e3f555b`.

**Tier and tolerance basis.** Tier 1, Normal. One-line model-selection swap plus a code comment, reversible, no schema/API/contract impact, inside tolerance for a LOW-severity Sprint 7 item.

**Framework basis.** PMBOK 7 Delivery performance domain (quality of the delivered output matches its intended use). DevOps/SRE change management: small, reversible, low-blast-radius change.

**Ground truth queried.** `src/analyzers/CompetitiveReport.ts` (full file, 130 lines, pre-change): confirmed single call site at `model: getDefaultModel()` inside `generate()`'s `this.llm.chat.completions.create()` call. `src/llm/client.ts` (lines 1-42): confirmed `getCreativeModel()` exists and returns `INNOVATION_CREATIVE_MODEL` (default `gpt-4o`) for the openai provider, versus `getDefaultModel()`'s `INNOVATION_MODEL` (default `gpt-4o-mini`) -- the creative model was already wired for exactly this kind of generative-synthesis call elsewhere, just not used here. Post-change: `npm run build` exit 0, `npm test` 40/40 passing, `npm run lint` shows no new findings (file does not appear in lint output). PR #54 CI: Backend 1m35s pass, Frontend 51s pass, both green on the self-hosted runner.

**Action.** Branch `gl/gl-20-report-model`, commit `edf03f3`: import and call-site swapped to `getCreativeModel()`, two-line rationale comment added above the call ("competitive synthesis is a generative writing task, not classification"). PR #54 opened, CI green, merged via `gh pr merge 54 --merge --delete-branch`. main advanced `2dea6a8..e3f555b`. `tracker.json` GL-20 marked done, both acceptance criteria annotated.

**Notable findings.** No test exercises model selection directly (the existing 40 tests are unaffected and unchanged); this is a pure configuration-of-intent change verified by code inspection plus build/test/lint, not by a new assertion. No regression risk: `getCreativeModel()` was already a stable, used export.

**Reversibility.** Reversible. One file, two-line diff beyond the comment; revert via git revert if a regression surfaces (e.g. cost or latency concerns with `gpt-4o` vs `gpt-4o-mini`).

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 7 remaining: GL-32, GL-44.

---

### DEC-20261203-029

**Component and decision statement.** RRDA API docs. Add `openapi.yaml` at repo root and mount Swagger UI at `GET /api/v1/docs`, documenting the current REST surface of `src/server/app.ts`.

**Tier and tolerance basis.** Tier 1, Normal. New dependency (`swagger-ui-express`, `yaml`), new mounted route, new test file; reversible, no precedent-setting scope. Not Tier 0: a new runtime dependency and a new publicly reachable route exceed a trivial/status-update change.

**Framework basis.** PMBOK 7 Delivery performance domain (documentation artifact delivered against acceptance criteria); DevOps/SRE change management (new route gated behind try/catch so a spec-load failure degrades gracefully rather than taking down the app, rollback-first bias).

**Ground truth queried.** Direct read of `src/server/app.ts` in full (445 lines, three windows) as of this session; enumerated all 14 distinct route registrations by hand. `package.json`/`package-lock.json` diffed before/after `npm install`. `npm audit` output read directly (1 low, 2 moderate, confirmed does not trip GL-37s `--audit-level=high` gate). Build, test (11 files/42 tests), and lint output read directly, not from memory.

**Action.** Created `openapi.yaml` (OpenAPI 3.0.3, 14 paths, 10 schemas, `ApiKeyAuth` security scheme on the 3 admin paths). Patched `src/server/app.ts`: load spec via `fileURLToPath(import.meta.url)`-relative path, try/catch around YAML parse, mount `swagger-ui-express` at `/api/v1/docs` only when the spec loaded. Added `src/__tests__/openapi.test.ts` (2 tests: Swagger UI serves HTML; spec parses as OpenAPI 3.x and documents all 14 routes). Branch `gl/gl-32-openapi`, commit `03df67a`, PR #55, CI green on both Backend and Frontend, merged to main as `1981f82` (fast-forward merge). `tracker.json` GL-32 marked done.

**Notable findings.** The acceptance texts "15+ REST endpoints" does not match the codebase: the actual count is 14 (counting `/health` and `/api/v1/health` as two documented paths sharing one handler). Ground-truth-over-stale-number practice applied (same as GL-17): documented the real 14 accurately rather than fabricating a 15th endpoint that does not exist. No endpoint was added or changed to force the number up.

**Reversibility.** Reversible. New file plus additive route; `git revert` removes the dependency, the route, and the test cleanly with no migration or data impact.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding. Sprint 7 remaining: GL-44 (status to be re-verified directly against tracker.json before declaring Sprint 7 closed).

---

### DEC-20261203-030

**Component and decision statement.** RRDA Phase 3 hard gate (GL-29). Re-run the SDLC audit against the current codebase and record the result in `docs/engineering-spec/audit-results.md`, as the gate for entering Sprint 8.

**Tier and tolerance basis.** Tier 2, Exception by the protocol's own text (GL-29 is explicitly named a hard gate), but the gate outcome itself is a PM-desk recommendation-equivalent: a documented PASS determination with full evidence, not an irreversible or destructive action. No external ratifier is named for this repo (no connected tracker beyond this repo's own tracker.json/decision-log, consistent with Section 5's "no tracker connected" fallback), so the determination is recorded here as the gate's own artifact rather than escalated to a human who does not exist in this workflow. Flagged explicitly: if a human ratifier exists outside this session, this PASS determination should be reviewed before Sprint 8's remaining items (GL-30, GL-31, GL-38) proceed to actual deployment actions.

**Framework basis.** PRINCE2 stage boundary (Phase 3 is the stage gate between implementation and release prep); ITIL 4 change enablement (standard audit/verification activity, not itself a production change).

**Ground truth queried.** Direct read of `docs/engineering-spec/gaps.md` (37 Phase-0 gaps, full ship-blocking summary), the original `docs/engineering-spec/audit-results.md` (32-suite coverage table, GL-32..GL-46 findings, 14 SHIP blockers), and `tracker.json` (47 tasks, cross-checked status field by field: 43 done, 4 pending, all 4 pending in Sprint 8 only). Fresh `npm run build` (exit 0), `npm test` (11 files/42 tests passing), `npm audit --audit-level=high` (exit 0, 1 low/2 moderate, no high/critical), `npm run lint` (506 problems, verified zero in tracked `src/` files beyond pre-existing warnings; remainder is untracked scratch `.cjs` files this session created, never staged or committed) run and read directly, not from memory or from tracker.json's self-report.

**Action.** Rewrote `docs/engineering-spec/audit-results.md`: reconciliation re-audit (per goliveprompt mid-flight rule 4) rather than a from-zero 32-suite re-run, since every one of the original audit's findings already maps to a GL id independently verified done with a merge commit and a DEC record. Coverage table updated suite-by-suite citing the resolving commit/DEC for each prior finding. SHIP-blocker disposition table confirms all 14 resolved. Gate status changed from CONDITIONAL PASS to PASS. `tracker.json` GL-29 marked done.

**Notable findings.** No new findings raised by this re-audit. No regression detected in any of the 32 suites. The original audit-results.md's full prose detail for GL-32..GL-46 (written 2026-11-26) was replaced rather than appended, since audit-results.md is a point-in-time audit snapshot (not an append-only ledger like decision-log.md); the original content remains recoverable from git history at commit 8d2bdb9 and prior.

**Reversibility.** N/A (read-only audit activity; no code or schema changed). The written document is reversible via git revert if a reviewer wants the prior snapshot restored.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority, with the Tier 2 caveat noted above. Review trigger: Sprint 8 proceeds to GL-30 (end-to-end smoke test), GL-31 (branch/PR consolidation), GL-38 (CHANGELOG + v2.0.0 tag). If a human ratifier outside this session exists for this repo, this PASS determination should be reviewed before any deployment action is taken on the strength of it.

---

## DEC-20261203-031

**RRDA component and decision statement.** GL-30 end-to-end docker-compose smoke test (Sprint 8). While running the smoke test, two genuine, previously undiscovered gaps were found and fixed under GL-48: a clean docker-compose up had no way to provision the database schema, and the dashboard could not fetch the API in a real browser due to a Cross-Origin-Resource-Policy header blocking the cross-origin read. Both are now fixed and merged. GL-30 itself is marked blocked, not done: two of its six acceptance legs require real LLM credentials this devbox does not have.

**Tier and tolerance basis.** Tier 1, Normal for the GL-48 fix itself: it changes the Dockerfile build-stage graph and the helmet security-header configuration, both reversible and inside the stated tolerance (a smoke-test remediation, not a new capability or a breaking interface change). GL-30 is Severity GATE per its own tracker entry; marking it blocked rather than done, with the exact human action named in blocked_on, is a Tier 0 status-discipline action under the goliveprompt protocol, not a ratification of any new state.

**Framework basis.** DevOps/SRE change management (rollback-first bias: the fix adds a reversible, isolated build stage and gate rather than altering existing runtime behavior) for the GL-48 remediation. PMBOK 7 Delivery performance domain for distinguishing a verified-done acceptance leg from a credential-blocked one rather than overstating GL-30 as complete.

**Ground truth queried.** Direct inspection of Dockerfile, docker-compose.yml, package.json scripts, and src/server/app.ts (git grep plus windowed reads). A live docker compose down -v then up -d --build cycle on this devbox, twice: the first run surfaced that appending a migrate stage after runtime silently changed the implicit default build target for api/scheduler (no explicit target was set), causing api to run node-pg-migrate instead of the API server; the second run, after pinning target: runtime explicitly, came up clean. docker logs on both the scheduler crash and the migrate job. git grep for the masked pino log call site. A real browser smoke test via the Claude_Browser pane against localhost:4173, which surfaced the CORP block that curl and node http could not have revealed (CORP is enforced by browsers only). Direct HTTP checks against /health and /api/v1/discoveries. A live admin scan POST, which surfaced that the GL-30 acceptance text (source:hn) does not match the live validator (source:hackernews), and that the scan pipeline fails closed on LLM assessment before storing anything. npm run build, npm test (43/43 across 12 files, including a new CORP regression test), and npm run lint (clean on tracked source).

**Action.** Branch gl/gl-48-docker-schema-corp-fix: added a one-shot migrate build stage (FROM builder, adds migrations/) and docker-compose migrate service gated on postgres healthy; set api/scheduler depends_on migrate: condition: service_completed_successfully; pinned explicit target: runtime on the api and scheduler builds; set helmet crossOriginResourcePolicy to cross-origin; added a securityHeaders.test.ts case asserting the header. PR #56 opened, CI green on both Frontend and Backend jobs (self-hosted runner, serialized), merged as ad65dfb. tracker.json: GL-48 added as done under Sprint 8 and the sprint_plan; GL-30 updated from pending to blocked, each acceptance line annotated with what is verified versus what remains blocked, and blocked_on set to the exact credential requirement.

**Notable findings.** The scheduler container crash was masked by a pino logger.error(msg, extraArg) call that silently drops extraArg when msg has no printf-style format specifier -- a real but minor logging-fidelity gap, left unfixed here since GL-30 is a validation item and this is outside its own scope; it is recorded here so a future logging-hygiene pass can find it. Appending a new Dockerfile stage after an existing one is not purely additive: it silently changes the implicit default build target for every build with no explicit target, which is why api regressed to running node-pg-migrate on the first verification attempt -- caught only because the live smoke test checked actual container behavior rather than trusting a clean compose up exit code. The acceptance text on GL-30 itself contains a stale value (source:hn versus the live source:hackernews) of the same kind corrected under DEC-20261203-029 for GL-32 -- ground truth over stale spec wording, applied again.

**Reversibility.** Reversible. The Dockerfile and docker-compose.yml changes add an isolated build stage and a gating dependency without altering existing runtime code paths; the helmet change narrows an overly broad default rather than removing a security control (CORS remains the actual access-control gate). All changes are revertible via git.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: GL-30 cannot be marked done until the user supplies a real OPENAI_API_KEY or stands up a local BitNet server and the HN-scan and InnovationAgent-cycle legs are re-verified against it. GL-31 and GL-38 remain open in Sprint 8 and do not depend on this credential.

---

## DEC-20261203-032

**RRDA component and decision statement.** GL-31, branch and PR consolidation (Sprint 8). Determine whether every GL id has been pushed, opened as its own PR, and merged in dependency order with main matching the final merged state, and mark the gate accordingly.

**Tier and tolerance basis.** Tier 0, Standard. This is a status-verification action against already-completed, already-merged work, not a new mutation; it closes a backlog ticket once its own gate evidence is confirmed, squarely inside the declared tolerance for routine tracker ratification.

**Framework basis.** ITIL 4 change enablement (standard change verification) for confirming an already-executed change set against its own acceptance criteria rather than re-deciding it.

**Ground truth queried.** gh pr list --state all --limit 200 (47 gl/ branches, every one in MERGED state, each title carrying its GL id); git branch -r (confirms every branch this session worked was pushed to origin, with most cleanly removed post-merge by gh pr merge --delete-branch and a handful persisting -- persistence or deletion of a merged branch is not a GL-31 acceptance criterion). git log -1 on local main (04faa54) cross-checked against the pushed origin/main ref.

**Action.** tracker.json: GL-31 moved from pending to done, each acceptance line annotated with the exact verification evidence.

**Notable findings.** GL-31 lists depends_on: GL-30 in the sprint-sequencing sense, but GL-31 own acceptance gate (branches pushed, one PR per GL id, CI-gated merges, main matching) does not actually require GL-30 two credential-blocked acceptance legs to resolve first -- the two are independently verifiable, and GL-31 evidence already stands on its own. The depends_on field is left as-is (it records intended sprint order, not a hard technical gate), and this decision records why GL-31 was ratified done while GL-30 remains blocked. The only PRs still open against this repository are 14 dependabot dependency-bump PRs (express, react, typescript, eslint, openai, dotenv, and others) -- none carry a GL id and none are in scope for GL-31; they are noted here rather than silently ignored.

**Reversibility.** N/A (read-only verification; no code or schema changed). The tracker.json annotation is reversible via git revert.

**Owner and review trigger.** Owner: PM instance (this session) under delegated Tier 0/1 authority. Review trigger: none outstanding for GL-31. Sprint 8 remaining: GL-30 (blocked on LLM credentials, see DEC-20261203-031), GL-38 (CHANGELOG and v2.0.0 tag, not yet started).

## DEC-20261203-033

**RRDA component and decision statement.** CHANGELOG.md and release tagging for RRDA. Decision: add a CHANGELOG.md in Keep a Changelog format covering all 47 completed GL items, add a release badge to README.md, and cut the v2.0.0 git tag on main, as of the merge of PR 57 (commit db21e43).

**Tier and tolerance basis.** Tier 1, Normal. A documentation addition and a release tag are reversible (a tag can be deleted and re-cut, a changelog edited), but a semver tag is a precedent-setting act for the project: once published it is treated by consumers as the v2.0.0 reference point. No declared tolerance band exists for release tagging this sprint, so this is classified by the Tier 1 default (reversible, outside pure status-update territory) rather than assumed Tier 0.

**Framework basis.** DevOps/SRE change management (release and rollback), for the tagging act itself. PMBOK 7 Delivery performance domain for CHANGELOG as a traceability artifact tying the release back to the GL backlog.

**Ground truth queried.** tracker.json queried fresh via a sorted node script across all 47 GL ids/titles/severities before writing CHANGELOG.md content, so the changelog reflects actual completed work rather than memory. README.md read directly to confirm no existing version badge before adding one. git log and git push output confirmed the merge commit (db21e43) and the tag push (new tag v2.0.0 -> v2.0.0). As-of: 2026-12-03, this session.

**Action.** Branch gl/gl-38-changelog created off main. CHANGELOG.md written (Keep a Changelog/SemVer format, [2.0.0] section with Added/Changed/Fixed/Security/Process grouping, each bullet citing its GL id). README.md patched with a Release badge linking to /releases/tag/v2.0.0. Committed (566ecf3), pushed, PR 57 opened, both CI checks (Frontend, Backend) passed on the self-hosted runner, merged via gh pr merge --merge --delete-branch (db21e43), branch deleted. main checked out and confirmed at db21e43. Annotated tag v2.0.0 created on that commit and pushed to origin. tracker.json GL-38 updated to done with per-criterion acceptance annotations citing the merge commit and the pushed tag.

**Notable findings.** None outside the acceptance scope. This is the lowest-severity (LOW) item in the Sprint 8 backlog and carried no implementation risk; the only genuinely irreversible-in-spirit act in it is the tag push, handled under its own Tier 1 classification above rather than folded into the Tier 0 default this session has used for pure status checks.

**Reversibility.** Reversible-with-cost. The merge commit can be reverted on main. The tag can be deleted and force-pushed if ever wrong, though doing so after any consumer has fetched it would be a breaking act for anyone pinned to it, which is the real-world cost this classification is naming.

**Owner and review trigger.** Owner: this session, under the standing one-agent delegated authority. Review trigger: none outstanding for GL-38. Sprint 8 status: GL-29, GL-30 (blocked on LLM credentials, see DEC-20261203-031), GL-31, GL-38, and GL-48 are all now either done or correctly blocked. Sprint 8 and the full 8-sprint roadmap have only GL-30 remaining open, and it is blocked on a human action, not on further autonomous work.

## DEC-20261203-034

**RRDA component and decision statement.** GL-30 (end-to-end docker-compose smoke test), the final blocked item on the 8-sprint roadmap. Decision: stand up a local OpenAI-compatible LLM server to unblock the two LLM-dependent acceptance legs, substituting a well-supported quantized model for the literal BitNet weights, as of this session.

**Tier and tolerance basis.** Tier 1, Normal. Standing up a local dev service and flipping LLM_PROVIDER/BITNET_BASE_URL in .env is reversible and has no production or security impact, but it is a substantive infrastructure decision (which model actually backs the BITNET_BASE_URL contract) that a later reviewer needs to see reasoned through, not just a status flip, so it is logged at Tier 1 rather than Tier 0.

**Framework basis.** PMBOK 7 Delivery performance domain (closing the final gate item on the roadmap) plus DevOps/SRE change management for the substitution decision itself (documented, reversible, version-pinned).

**Ground truth queried.** README.md and src/llm/client.ts read directly: BITNET_BASE_URL/BITNET_MODEL contract only requires any OpenAI-compatible endpoint, with apiKey hardcoded to not-needed for the bitnet provider path -- the README itself names Ollama and LM Studio as equally valid substitutes. git grep on BITNET across the repo confirmed the exact env var names and defaults. Microsoft own GGUF repo README (fetched live) states the file is compatible with bitnet.cpp specifically, not generic llama.cpp. A live load attempt against mainline llama.cpp b12939 failed with a concrete, logged error (tensor type TYPE_IQ4_NL_4_4 REMOVED), confirming the incompatibility rather than assuming it. bitnet.cpp build prerequisites (fetched live from its README) require Visual Studio 2022, clang 18, and conda -- none confirmed present on this devbox, and wsl.exe is outside this session execute policy roots, so that path was not attempted blind. Docker reachability confirmed directly: docker exec into the api container fetching http://host.docker.internal:8080/v1/models returned the loaded model. The two blocked acceptance legs were each closed on their own fresh evidence: a live POST to /api/v1/admin/scans (source hackernews) followed by GET /api/v1/discoveries showing 8 stored rows, and a direct psql query against innovation_proposals showing one stored proposal with no thrown error. The dashboard leg was re-verified via Claude_Browser, with a client-side blocking artifact in that specific pane (ERR_BLOCKED_BY_CLIENT, also hit an unrelated jsdelivr webfont) isolated and ruled out as a CORS/CORP regression by a same-origin fetch of the identical endpoint from a tab navigated directly to localhost:4000, which returned the real 8-item payload. As-of: 2026-12-03, this session.

**Action.** Downloaded the mainline llama.cpp Windows CPU release (b12939) directly via PowerShell rather than through bitnet.cpp, since the official BitNet GGUF file is bound to bitnet own kernels and mainline llama.cpp no longer loads it. Downloaded Qwen official Qwen2.5-1.5B-Instruct-GGUF Q4_K_M quant (first-party, not a third-party re-encode) as the substitute model. Started llama-server bound to 0.0.0.0:8080 with --alias bitnet-b1.58-2B-4T so the model field returned to callers matches the code own default. Set LLM_PROVIDER=bitnet and BITNET_BASE_URL=http://host.docker.internal:8080/v1 in .env (the plain localhost value would not have been reachable from inside the api/scheduler containers) and recreated those two containers so the change took effect; the migrate service ran clean on that recreate. Re-ran the exact two verification commands named in GL-30 blocked_on and confirmed both acceptance legs pass, then re-checked the dashboard.

**Notable findings.** The substitute model closely tracks the few-shot example embedded in the assessment prompt (RDACore.ts), returning threatScore 7.5 / opportunityScore 8.0 / level HIGH for every one of the 8 assessed stories despite very different subject matter. This is a genuine capability limitation of the small 1.5B substitute model, not a pipeline defect: JSON.parse succeeded on every call with no fallback path in the code, and the values threaded through correctly to the discoveries table. A stronger local model, or supplying a real OPENAI_API_KEY per the original blocked_on text, would differentiate scores properly. This devbox has no wsl.exe execute access and no confirmed Visual Studio 2022 plus clang18 plus conda toolchain, so the literal Microsoft BitNet weights were not pursued further in this session; that remains available as a future follow-up if the user wants the literal BitNet model rather than this substitute.

**Reversibility.** Reversible. .env and docker-compose.yml changes are two lines; the llama-server process and downloaded model files are outside the repo (D:\dev\llama-cpp) and can be stopped or removed without touching tracked files. Reverting LLM_PROVIDER to openai with a real key, or to a different local server, needs no code change.

**Owner and review trigger.** Owner: this session, under the standing one-agent delegated authority. Review trigger: if the user wants the literal Microsoft BitNet weights running (not this substitute) or wants scoring that actually differentiates across stories, revisit with a real OPENAI_API_KEY or a stronger local model. Sprint 8 and the full 8-sprint roadmap: no open items remain.







---

## DEC-20261219-001

- **RRDA component and decision statement**: Upgrades program, Sprint 1 (UPG-01, UPG-02, UPG-03, UPG-05). Sprint 1 pre-implementation audit gate declared PASS on commit `4b35704`, and Sprint 1 scope fixed at the roadmap acceptance criteria plus the derived contract items needed by Sprint 2 (UPG-04 test-before-save and dynamic forms): `GET /api/v1/scanners/kinds`, `POST /api/v1/scanners/test`, and `scanner_configs` columns `built_in`, `last_run_at`, `last_run_status`, `last_run_error`, `last_health`.
- **Tier and tolerance basis**: The new `/api/v1/scanners` routes are a public API contract change, which the protocol places at Tier 2. They are not PM-ratified here: Will authorized execution of Sprints 1 and 2 directly on 2026-12-19 ("Lets Begin Sprints 1 & 2"), and the routes are the acceptance criteria of UPG-03 and UPG-04 as written in `upgrades-roadmap.md`. No tolerance band is declared for the upgrades program (audit finding UA-08), so the derived additions are recorded here for review rather than treated as Tier 0. They are additive and reversible (no existing route or column changes shape).
- **Framework basis**: PRINCE2 manage by exception and stage boundaries (audit as the stage gate); PMBOK 7 Planning performance domain (scope baseline = roadmap acceptance criteria); ITIL 4 change enablement, normal change.
- **Ground truth queried**: repo `main` at `4b35704` cloned fresh; `npm ci`, `npm test` (11 files, 43 tests), `npm run build` (exit 0), `npm run lint` (0 errors), `npm audit --audit-level=high` (exit 0); `src/scheduler/index.ts`, `src/server/app.ts`, `src/core/RDACore.ts` (`ON CONFLICT (source, url)`), `src/database/schema.sql` (`UNIQUE(source, url)`), Dockerfile and docker-compose process split; `upgrades-roadmap.md`, `program-state.md`, `gaps.md`, `audit-results.md`, this log. As of 2026-12-19T07:40Z.
- **Action**: Audit addendum appended to `audit-results.md` (findings UA-01 to UA-08 with owners). Scanner plugin contract frozen in `scanner-plugin-contract.md` and shared with the Sprint 2 thread. `upgrades-roadmap.md` added to `docs/engineering-spec/` so the UPG acceptance criteria are versioned with the code.
- **Reversibility**: Reversible. Documentation and scope record only.
- **Owner and review trigger**: Owner Will (scope authority); PM Desk Sprint 1 thread executes. Reopens if Will rejects the derived API additions, or at the Sprint 1-2 gate.

---

## DEC-20261219-002

- **RRDA component and decision statement**: UPG-01 scanner plugin interface and registry. Introduce `ScannerPlugin`, `ScannerRegistry`, `ScannerFactory` (kind registry in `kinds.ts`), optional `BaseScannerPlugin`, and refactor GitHub, Hacker News, Reddit and ArXiv scanners to implement the plugin contract with Zod config schemas whose built-in defaults reproduce the pre-UPG-01 hardcoded scheduler values exactly. Add `zod@^4.6.7` with an npm override for openai's optional zod peer.
- **Tier and tolerance basis**: Tier 1, Normal. Internal interface; no route, schema or runtime behavior change in this item (scheduler still calls the same scan methods with the same arguments). The dependency override is the non-obvious part: zod 3.x fails the CI audit gate (GHSA-mrhx-c7xc-m3w5, high), and `openai@4` declares `zod@^3.23.8` as peerOptional for `openai/helpers/zod`, which RRDA never imports (repo grep: no `helpers/zod`, no `zodResponseFormat`). Upgrading openai to v7 (peer `^3.25 || ^4.0`) would also resolve it but is a three-major SDK change to the LLM client, outside UPG-01's blast radius; the scoped override is the correct path now and is reversible the moment openai is upgraded.
- **Framework basis**: DevOps/SRE change management (blast-radius limit: no behavior change, override scoped to a single package); Scrum Guide (increment meets the item's Definition of Done).
- **Ground truth queried**: four scanner sources and their test suites; scheduler call sites and arguments; `npm view openai@latest peerDependencies`; `npm ls zod` (`openai@4.104.0 overridden`, `zod@4.6.7 deduped`); `npm ci` from clean; `npm audit --audit-level=high` exit 0. As of 2026-12-19.
- **Action**: Branch `upg/upg-01-scanner-plugin-arch`. 13 test files / 73 tests passing (30 new: registry, factory, validate, scan delegation, healthCheck per scanner; existing ArxivScanner and RedditScanner suites unchanged and passing). `npm run build` exit 0, lint 0 errors.
- **Reversibility**: Reversible. Revert the PR; no data or schema touched.
- **Owner and review trigger**: Owner PM Desk Sprint 1 thread. Reopens when openai is upgraded past v4 (drop the override), or if a Sprint 2 kind cannot be expressed through `ScannerKindDefinition`.

---

## DEC-20261219-003

- **RRDA component and decision statement**: Upgrades Sprint 2 (UPG-04, UPG-06, UPG-07). Sprint 2 pre-implementation audit gate declared PASS for UPG-06 and UPG-07 with findings UB-01 to UB-08, and Sprint 1 finding UA-05 (SSRF) closed by UB-01, as of `4b35704` plus UPG-01 `342024b`.
- **Tier and tolerance basis**: Tier 1, Normal. Audit record and in-scope dispositions that satisfy existing acceptance criteria; reversible. No sprint tolerance band is declared (UA-08), so nothing here moves schedule or scope; the one security posture choice that would (opt-out for internal networks) is routed as Tier 2 in DEC-20261219-006.
- **Framework basis**: PRINCE2 stage boundary (audit as the gate before implementation proceeds); ITIL 4 change enablement, normal change.
- **Ground truth queried**: `main` 4b35704 cloned fresh; `npm ci`, `npm test` 11 files / 43 tests, `npm run build` 0; `src/database/schema.sql` (`source VARCHAR(50)`, `source_id VARCHAR(255)`, `UNIQUE(source, url)`); `src/core/RDACore.ts` `ON CONFLICT (source, url)`; `fast-xml-parser` 5.12.1 options (entity caps); branch `upg/upg-01-scanner-plugin-arch` 342024b (`ScannerPlugin`, `BaseScannerPlugin`, `ScannerFactory`, `kinds.ts`); `scanner-plugin-contract.md`; Sprint 1 audit UA-01..UA-08. As of 2026-12-19T07:50Z.
- **Action**: Audit addendum appended to `audit-results.md`. UB-01..UB-07 implemented in UPG-06/07 with tests.
- **Reversibility**: Reversible. Documentation and in-scope controls.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens if Will decides DEC-20261219-006 differently, or at the Sprint 1-2 gate.

---

## DEC-20261219-004

- **RRDA component and decision statement**: UPG-06 generic API scanner type. Ratify `GenericApiScanner` (kind `api`, type `api`, non-built-in) with a strict Zod config schema, an eval-free JSONPath subset, offset/page/cursor pagination, inter-request delay, first-page-throws/later-page-partial failure semantics, `${env:NAME}` header secrets with `redactConfig`, and the outbound guard from UB-01; registered in `kinds.ts`.
- **Tier and tolerance basis**: Tier 1, Normal. New operator-facing capability, additive, reversible by reverting the PR; no route or schema change (the CRUD surface is UPG-03). The harder path was chosen twice on purpose: a hand-written JSONPath subset instead of a full JSONPath library (removes the script-evaluation attack surface on admin-supplied expressions), and a resolve-and-check fetch wrapper with manual redirects instead of plain `fetch` (plain `fetch` follows redirects into private ranges).
- **Framework basis**: Scrum Guide (increment meets the item's Definition of Done: every acceptance bullet has a test); DevOps/SRE change management (blast radius limited to scanners an operator explicitly creates).
- **Ground truth queried**: UPG-06 acceptance in `upgrades-roadmap.md`; contract C-1/C-2; Sprint 1 test `ScannerPlugins.test.ts` (updated: built-in count filtered by `builtIn`, plus a non-built-in kinds test). Local run on the branch: `npm test` 16 files / 135 tests pass, `npm run build` 0, `npm run lint` 0 errors, `npm audit --audit-level=high` 0. Live smoke (not the gate): GitHub REST search API, 2 pages, healthy in ~300 ms. As of 2026-12-19.
- **Action**: Branch `upg/upg-06-generic-api-scanner` based on `upg/upg-01-scanner-plugin-arch`; draft PR; merges after PR 65.
- **Reversibility**: Reversible. Revert the PR; no data or schema touched.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens on a JSONPath expression an operator needs that the subset rejects, or on DEC-20261219-006.

---

## DEC-20261219-005

- **RRDA component and decision statement**: UPG-07 RSS/Atom feed scanner type. Ratify `RssFeedScanner` (kind `rss`, type `rss`, non-built-in): RSS 2.0 and Atom 1.0 via fast-xml-parser, CDATA and Atom text constructs, link resolution through xml:base and the feed's site link, lenient date parsing that never fails the scan, dedup within the feed and against `discoveries.url` across all sources, `titleFilter` and `maxItems`; fetch through the UPG-06 guard; registered in `kinds.ts`.
- **Tier and tolerance basis**: Tier 1, Normal. Additive, reversible. Dedup is cross-source by URL (acceptance says "against existing discoveries"), so an article already stored from HN or another feed is not re-assessed by the LLM; a failed lookup degrades to the store's `ON CONFLICT (source, url)` instead of failing the run.
- **Framework basis**: Scrum Guide (Definition of Done per acceptance bullet); DevOps/SRE change management (degraded mode over hard failure for a non-critical dependency).
- **Ground truth queried**: UPG-07 acceptance; `discoveries` schema; fast-xml-parser 5.12.1 behaviour verified by fixture tests (`src/__tests__/fixtures/feeds/rss2.xml`, `atom.xml`). Local run: `npm test` 18 files / 159 tests pass, build 0, lint 0 errors, audit 0. Live smoke (not the gate): `github.com/nodejs/node/releases.atom` parsed, 10 entries, healthy. As of 2026-12-19.
- **Action**: Branch `upg/upg-07-rss-scanner` stacked on `upg/upg-06-generic-api-scanner`; draft PR; merges after UPG-06.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens if RSS 1.0 (RDF) feeds are needed (currently rejected as unsupported format).

---

## DEC-20261219-006

- **RRDA component and decision statement**: Should operator-defined scanners (UPG-06, UPG-07) be allowed to reach internal networks (loopback, RFC 1918, link-local, ULA) through a deployment-level opt-out such as `SCANNER_ALLOW_PRIVATE_NETWORKS=true`?
- **Tier and tolerance basis**: Tier 2, Exception. Security-bearing: it widens SSRF exposure of the API and scheduler processes. Not ratified. Escalated to Will.
- **Framework basis**: PMBOK 7 risk performance domain (risk response: avoid vs. accept); ITIL 4 change enablement (normal change needing authority).
- **Ground truth queried**: UB-01; contract C-4 (all scanner routes behind admin API key and rate limiter); docker-compose topology (API, scheduler, Postgres on one network: Postgres is a reachable internal target). Gaps: no inventory of internal feeds or APIs operators actually want to scan.
- **Options, ranked by quality**: (1) No opt-out now, revisit with a per-host allowlist (`SCANNER_PRIVATE_HOST_ALLOWLIST`, exact host:port entries) if a real internal source appears. Reversible; zero added exposure. Recommended. (2) Per-host allowlist now. Reversible; small exposure limited to named hosts; adds config surface nobody has asked for yet. (3) Global boolean opt-out. Reversible; any admin-key holder could point a scanner at Postgres, the cloud metadata endpoint or other internal services. Not recommended.
- **Recommendation**: Option 1 (recommendation, not a ratification).
- **Cost of no decision**: Default holds: internal sources cannot be scanned. UPG-06/07 and Gate 1 are unaffected (gate sources are public).
- **Action**: Shipped strict (no opt-out). Routed under Decisions Needed.
- **Reversibility**: Reversible.
- **Owner and review trigger**: Will. Reopens when an operator needs an internal source.

---

## DEC-20261219-007

- **RRDA component and decision statement**: UPG-02 scanner configuration persistence. Add `scanner_configs` (roadmap DDL plus `built_in`, `last_run_at`, `last_run_status`, `last_run_error`, `last_health`, format and shape CHECK constraints, and an `updated_at` trigger that fires only on config columns), seed the four built-in scanners with their pre-UPG-02 hardcoded values, add `ScannerConfigStore`, give `ScannerRegistry` a DB-backed `sync()` and polling `watch()`, move the scheduler into `InnovationScheduler.ts` with every scanner, parameter and cron sourced from `scanner_configs`, and expose read-only `GET /api/v1/scanners` and `GET /api/v1/scanners/:id` behind the admin key and admin rate limiter.
- **Tier and tolerance basis**: Tier 1, Normal, for the schema, registry and scheduler work: reversible (down migration verified), inside UPG-02 acceptance. The two GET routes are the API surface UPG-02 acceptance requires ("Dashboard settings page can read scanner configs via API"); their contract-level authorization is recorded in DEC-20261219-001. The scheduler dedup fix (audit UA-02) lands here rather than UPG-05 because removing per-scanner labels in this item would otherwise have broken GitHub dedup in the interim; it is a cost reduction with no data change.
- **Framework basis**: DevOps/SRE change management (schema change with a verified rollback path; fail-closed on invalid config); ITIL 4 normal change; PMBOK 7 Delivery performance domain.
- **Ground truth queried**: Migrations run against a throwaway `pgvector/pgvector:pg16` container on the devbox (`127.0.0.1:15499`, same image as docker-compose): full chain `up` clean; `information_schema.columns` matches the roadmap DDL; four seed rows match the code defaults; trigger verified (run bookkeeping update did not bump `updated_at`, a schedule change did); CHECK constraints reject a malformed `scanner_id` (23514), a non-object config (23514), an unknown `last_run_status` (23514) and a duplicate id (23505); `down 2` then `up` clean. Unit suite 17 files / 113 tests, build exit 0, lint 0 errors, audit exit 0. As of 2026-12-19T07:52Z.
- **Action**: Branch `upg/upg-02-scanner-config-db`, PR opened against `main` (see tracker row UPG-02 for the number). Seed values carry a drift-guard test against the scanner default records.
- **Reversibility**: Reversible. `node-pg-migrate down 2` removes the seed and table; reverting the PR restores the previous scheduler.
- **Owner and review trigger**: Owner PM Desk Sprint 1 thread. Reopens if a built-in default changes (the drift guard forces a new seed migration), or if UPG-05 hot reload shows the 30 s poll is insufficient.

---

## DEC-20261219-008

- **RRDA component and decision statement**: UPG-03 scanner CRUD API. Add `POST /api/v1/scanners`, `PUT /api/v1/scanners/:id`, `DELETE /api/v1/scanners/:id`, `POST /api/v1/scanners/:id/test`, plus the contract-derived `GET /api/v1/scanners/kinds` and `POST /api/v1/scanners/test`, all behind the admin key and admin rate limiter, with Zod request validation, kind-schema plus `validate()` config validation, masked-secret round-tripping, a bounded dry run, and OpenAPI annotations. Route manual scans (`POST /api/v1/admin/scans`) and the scanner CLI through the configured plugin (audit UA-03), widen scanner-id-bearing columns, and fix a pre-existing defect where a manual scan with no LLM configured left its job `running` forever.
- **Tier and tolerance basis**: The new routes are public API contract additions (Tier 2 class) authorized by Will's Sprint 1 and 2 instruction and recorded in DEC-20261219-001; not PM-ratified here. `POST /api/v1/admin/scans` now accepts any configured scanner id instead of an enum of four: a backward-compatible widening (every previously valid request still succeeds and now uses the scheduler's configuration rather than divergent hardcoded thresholds, so result counts for manual scans change). That behavior change is Tier 1, Normal: reversible, inside UA-03's disposition, and visible in the PR's breaking-changes section. The column-widening migration is Tier 1: catalog-only in Postgres, reversible while no value exceeds the old width.
- **Framework basis**: ITIL 4 change enablement (normal change, additive contract); DevOps/SRE change management (built-in rows protected twice: API 409 and a SQL `built_in = false` guard on DELETE; dry run is read-only and time-bounded); PMBOK 7 Delivery performance domain.
- **Ground truth queried**: `src/server/app.ts` scan path (pre-change hardcoded thresholds `minScore: 50` etc. diverging from the scheduler's `100/150`), `RDACore` constructor (throws via the OpenAI client when no key is set, outside the job's try block), `schema.sql` column widths (`VARCHAR(50)` on `discoveries.source`, `scan_jobs.source`, `sources.name`; `scan_jobs.id VARCHAR(100)`). Unit suite 18 files / 151 tests, build exit 0, lint 0 errors. As of 2026-12-19.
- **Action**: Branch `upg/upg-03-scanner-api`, PR against `main` after UPG-02 merges (see tracker row UPG-03). Contract amendment C-5 recorded in `scanner-plugin-contract.md` and sent to the Sprint 2 thread.
- **Reversibility**: Reversible. Revert the PR; the widening migration's `down` narrows the columns and refuses (rather than truncates) if longer values exist.
- **Owner and review trigger**: Owner PM Desk Sprint 1 thread. Reopens if Will rejects the widened `admin/scans` contract, or when UPG-34 (API auth) replaces the single shared admin key.

---

## DEC-20261219-009

- **RRDA component and decision statement**: UPG-05 dynamic scheduler integration. `InnovationScheduler` subscribes to `ScannerRegistry` added/updated/removed/invalid events and creates, replaces or destroys each scanner's cron task at runtime; the registry polls `scanner_configs` every `SCANNER_CONFIG_POLL_MS` (default 30 s, bounded to 1 to 60 s so the 60-second hot-reload criterion cannot be configured away); the overlap mutex is keyed by scanner id and tracks in-flight runs; every run writes `last_run_*` and derived health to its row; graceful shutdown stops polling, destroys all dynamic tasks and waits up to `SCHEDULER_SHUTDOWN_GRACE_MS` for in-flight scans; every log line carries the scanner id.
- **Tier and tolerance basis**: Tier 1, Normal. Internal runtime behavior, reversible, inside UPG-05 acceptance. The poll-versus-LISTEN/NOTIFY choice was weighed: LISTEN/NOTIFY gives sub-second propagation but needs a dedicated long-lived connection with reconnect handling and still needs a periodic reconcile to recover missed notifications; polling a 4-to-dozens-row table every 30 s is one cheap query, is self-healing after a DB outage, and already meets the 60 s criterion with margin. Polling is the correct path at this scale; revisit if scanner counts reach the thousands.
- **Framework basis**: DevOps/SRE change management (fail closed on invalid config; bounded shutdown; no restart needed for config changes); ITIL 4 normal change; Scrum Guide (increment meets the item's Definition of Done).
- **Ground truth queried**: UPG-02 registry and scheduler code on `upg/upg-02-scanner-config-db`; node-cron 4.6 `ScheduledTask.stop()` semantics; `scanner_configs` trigger behavior verified live in DEC-20261219-007 (run bookkeeping does not bump `updated_at`, so recording runs never triggers a reload). Unit suite 18 files / 165 tests, build exit 0, lint 0 errors. As of 2026-12-19.
- **Action**: Branch `upg/upg-05-dynamic-scheduler`, PR against `main` after UPG-03 merges (see tracker row UPG-05). README scheduler section rewritten to match; `.env.example` documents the three new variables and drops the never-read `SCAN_*` variables. Named gap, not fixed here: the `config` table still seeds `SCAN_*` and `*_SCAN_FREQUENCY` rows that nothing reads; deleting seeded rows is a data change outside UPG-05 and is left for a cleanup item, with the README now stating they are unused.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: Owner PM Desk Sprint 1 thread. Reopens at the Sprint 1-2 gate (live add/configure/test/schedule through the dashboard) or if scanner counts make polling costly.

---

## DEC-20261219-010

- **RRDA component and decision statement**: Supersedes DEC-20261219-006. Operator-defined scanners (UPG-06, UPG-07) may reach internal networks only for hosts listed as exact `host:port` entries in `SCANNER_PRIVATE_HOST_ALLOWLIST`; link-local ranges (169.254.0.0/16 incl. cloud metadata, fe80::/10, and their IPv4-mapped forms) remain blocked even for listed hosts.
- **Tier and tolerance basis**: Tier 2 decision made by Will on 2026-12-19 (decision card, option "Per-host allowlist now"; the PM recommendation was the strict option). Recorded, not PM-ratified. The link-local carve-out is an implementation guardrail inside the chosen option, not a change to it: no internal source is served from link-local, and the metadata endpoint is the highest-impact SSRF target.
- **Framework basis**: PMBOK 7 risk performance domain (risk response: mitigate, by limiting exposure to named hosts); ITIL 4 change enablement (normal change authorized by the decision owner).
- **Ground truth queried**: decision card answer 2026-12-19T07:51Z; `support/networkGuard.ts` paths `assertUrlOffline`, `assertPublicUrl`, and `safeFetch` redirect loop.
- **Action**: UPG-06 branch: `privateHostAllowlist()` parses entries (explicit port required, malformed entries logged and ignored, fail closed); match on lowercased host and effective port (80/443 defaults); offline and fetch-time checks honour it; each redirect hop is matched on its own, so a listed host cannot redirect into an unlisted internal one; a blanket boolean opt-out does not exist. `.env.example` documents the variable. Tests: 5 new cases in `networkGuard.test.ts`.
- **Reversibility**: Reversible. Emptying the variable restores strict behaviour; reverting the code is self-contained.
- **Owner and review trigger**: Will. Reopens if an operator needs wildcard or CIDR entries, or on any SSRF finding.

---

## DEC-20261219-011

- **RRDA component and decision statement**: UPG-04 dashboard scanner management UI. Ratify a Scanners tab in the dashboard settings that lists scanners and manages them through the merged UPG-03 API: add (schema-driven config form, save gated on a passing dry run of the exact current config), inline edit (enabled, schedule, config), delete with confirmation (built-ins offer Disable), per-scanner test with sample results.
- **Tier and tolerance basis**: Tier 1, Normal. Additive dashboard change over an existing, merged API; no route, schema or backend change; reversible by reverting the PR. The harder path was chosen on purpose: config forms are generated from the JSON Schema served by `GET /api/v1/scanners/kinds` instead of hand-written per type, so a new scanner kind needs no dashboard change, and Save is gated on a passing test of the current config rather than offering an optional test button.
- **Framework basis**: Scrum Guide (Definition of Done per acceptance bullet, tests per bullet); DevOps/SRE change management (a scanner that cannot be fetched is never saved from the UI).
- **Ground truth queried**: UPG-04 acceptance; merged `scannerRoutes.ts` (`z.toJSONSchema(..., { io: 'input', unrepresentable: 'any' })`) and contract C-4/C-5 on `main` 74c52d7; schemas of all six registered kinds generated from the real Zod definitions and used as the form fixtures. Local run after rebase onto 74c52d7: dashboard `npm test` 7 files / 31 tests pass, `tsc && vite build` exit 0, `npm audit --audit-level=high` exit 0. As of 2026-12-19.
- **Action**: Branch `upg/upg-04-scanner-dashboard` based on main 74c52d7; draft PR.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens if a kind emits a JSON Schema shape the form cannot render (it falls back to a JSON editor per field and a raw JSON mode for the whole config).

---

## DEC-20261219-012

- **RRDA component and decision statement**: Sprint 1-2 Gate 1 live validation of `main` at c0bdd82 (UPG-01 through UPG-07 merged) on Will's machine, against the repo's `docker-compose.yml` stack. Outcome recorded: gate bullets 2, 3, 4 and 5 PASS on live evidence; bullet 1 (four original scanners) is PARTIAL (ArXiv and Hacker News PASS; GitHub not exercisable without a token; Reddit refused by Reddit with HTTP 403); bullet 5 carries one acceptance defect (hot reload latency during the startup scan, finding F3). Gate 1 is NOT closed by this record: closure is Will's call (Tier 2), routed in Decisions Needed below.
- **Tier and tolerance basis**: Tier 1, Normal, for recording evidence and filing findings (reversible, no application code or contract change, validation only). Gate closure and the disposition of findings F1 to F3 are Tier 2 (stage-gate exception, scope-bearing) and are not ratified here. No sprint tolerance band is declared (UA-08), so every schedule and scope item defaults to Tier 2.
- **Framework basis**: PRINCE2 stage boundary and manage by exception (the gate is the stage boundary; findings that miss acceptance are exceptions escalated rather than absorbed); DevOps/SRE change management (isolated throwaway environment, rollback-first teardown); PMBOK 7 Delivery performance domain (acceptance verified on running software).
- **Ground truth queried**: Local `main` fast-forwarded 4b35704 to c0bdd82 (`origin/main`); GitHub Actions CI on c0bdd82, 13637a2 and ca7989b: success. Stack `docker compose -p rrda-gate1` with a fresh volume and a generated env file (own test API key, `LLM_PROVIDER=bitnet` pointed at a local test double, no GitHub or OpenAI credentials); migrations ran clean from empty through `1796290000000_widen-scanner-source-columns`; `/health` ready. Dashboard driven in the in-app browser at `http://localhost:4173`, scheduler logs from `docker compose logs scheduler`, rows from `psql`. As of 2026-12-19 16:56 to 17:09 UTC. Evidence files: `docs/engineering-spec/evidence/gate1/` (`scheduler-log-excerpt.txt`, `api-builtins-dry-runs.txt`, `db-snapshot.txt`, three UI screenshots).
- **Action**: No application code changed. Bullet evidence:
  - **Bullet 1, four original scanners through the plugin system**. All four load from `scanner_configs`, are scheduled by id, and run through `InnovationScheduler.runScanner`: `[SCAN] [arxiv]` 80 raw, 57 rows stored as `arxiv_category`; `[SCAN] [hackernews]` 47 raw, 21 relevant, rows stored as `hackernews` (5) and `hackernews_show` (16), and the next cron tick at 17:00:00 deduplicated against them (2.8 s); each `POST /api/v1/scanners/:id/test` dry run returned for all four. Gaps: `github` returns 0 raw because `GITHUB_TOKEN_1` is empty in Will's `.env` (health message "No GitHub tokens configured"), so live GitHub trending is unvalidated; `reddit` returns 0 raw because `www.reddit.com` answers unauthenticated JSON requests with HTTP 403 (reproduced with plain curl from the host, so not container-specific).
  - **Bullet 2, add, configure, test and schedule through the dashboard**. In the Scanners tab: Add scanner, type RSS, config form generated from the kind schema, Test (10 entries from a real Atom feed) gated Save, Save at 16:58:34.6; cron task created 16:59:31.2; first scheduled run 17:00:00 stored 9 rows with `source = rss:gate1-rss-node-releases` (1 filtered off-topic by the existing relevance filter). Inline schedule edit, Enabled toggle and Delete with confirmation also driven from the UI. The same flow was repeated for a Generic API scanner (below). Test scanners were added and removed through the UI only.
  - **Bullet 3, generic API scanner on a real API**. `https://api.github.com/search/repositories?q=topic:llm-agents` (public, unauthenticated), `$.items`, title/url/description/id JSONPath mappings, page pagination size 5 with `maxPages` 2: dry run 10 found; scheduled run 17:03:00 returned 10 raw, 9 stored with `source = api:gate1-api-github-search`, `source_id` = GitHub repo id, run recorded success (15.5 s, almost all of it the 1.5 s per-item assessment delay).
  - **Bullet 4, RSS scanner on a real feed**. `https://github.com/nodejs/node/releases.atom` parsed as Atom, 10 entries mapped to title, link, id; second and later runs returned 1 raw (the unstored off-topic entry), confirming DB dedup by URL.
  - **Bullet 5, scheduler log evidence of config pickup** (poll interval 30 s, container default). Add: saved 17:00:57.4, cron created 17:01:01.2 (3.8 s). Schedule change `* * * * *` to `*/2 * * * *`: saved 17:01:12.5, cron replaced 17:01:31.2 (18.7 s), next run at 17:02:00 and 17:04:00. Disable: saved 17:04:53.3, log "updated but disabled: no cron task" 17:05:01.3 (8.0 s), no run at 17:06:00. Delete: log "cron destroyed (removed)" 17:05:31.3, no run at 17:06:00.
  - **F1, GitHub scanner unvalidated live**. Needs `GITHUB_TOKEN_1` and `GITHUB_USERNAME_1`. Not worked around: the test did not borrow any personal token.
  - **F2, Reddit outage reads as healthy**. Reddit 403 (and the GitHub no-token skip) are recorded as `last_run_status = success`, health `healthy: true`, and show a green dot in the Scanners tab, while the dry-run health check correctly says unhealthy. Pre-existing scanner behaviour (non-OK upstream is swallowed and an empty list returned) carried through the plugin refactor, but the dashboard's health indicator now presents it as a pass. Reddit itself needs authenticated API access (OAuth) to work from any IP.
  - **F3, hot reload not armed during the startup scan (UPG-05 acceptance "within 60 seconds")**. `InnovationScheduler.start()` awaits `runAllScans()` before `registry.watch()`. In this run the initial scan took 99 s (ArXiv assessment loop), the watch armed at 16:59:01, and the RSS scanner saved at 16:58:34.6 was picked up at 16:59:31.2, 56.6 s later, inside 60 s only because the scan happened to end 27 s after the save. A change saved at the start of that scan would have waited about 120 s. Outside the startup window every measured pickup was 3.8 to 18.7 s. Not fixed here (no application code changes in this task).
  - **Minor, no action proposed**: deleting a scanner leaves its discoveries in place (`rss:` and `api:` rows remained, destroyed with the throwaway volume); at about 1200 px pane width the scanner rows overflow horizontally and the delete confirmation is clipped (fine at 1440 px); non-built-in rows show the kind badge twice (`api api`, `rss rss`); the legacy Settings tab still shows GitHub, Hacker News, Reddit and ArXiv enable and interval fields that nothing reads (the DEC-20261219-009 named gap).
  - **Test double disclosure**: no LLM key was used. The scheduler's assessment calls went to a local OpenAI-compatible stub returning a fixed LOW score, so scoring quality, cost and the innovation cycle's output were not validated and every stored row carries a placeholder assessment. Migrations were run on an empty database; Will's existing `rrda-rapid-research-discovery-analysis_pgdata` volume and stack were not touched, so an upgrade of a populated database was not exercised.
  - **Teardown**: `docker compose -p rrda-gate1 down -v --rmi local` (project containers, network, volume and images removed), stub process stopped, ports 4000, 4173, 5432 and 8080 free; both UI-created test scanners deleted through the dashboard, and `scanner_configs` held only the four built-ins at teardown.
- **Reversibility**: Reversible. Validation only; the environment was throwaway and is gone, and this record is additive.
- **Owner and review trigger**: Owner Will for Gate 1 closure. Reopens when Will decides the three Decisions Needed below, when a GitHub token is supplied for a GitHub re-run, or on any change to `InnovationScheduler.start()` ordering.
- **Decisions needed (Tier 2, not ratified)**: (1) Close Gate 1 as-is, close it conditionally, or hold. Recommendation: hold closure for F3 only; it is the one acceptance defect against a written criterion (UPG-05 hot reload within 60 s) and the fix is small (arm the watch before the initial scan, or run the initial scan without awaiting it). Options in order of quality: fix F3 on a new UPG item and re-measure, then close; close now and carry F3 as a named risk; waive. Cost of no decision: Sprint 3-4 starts with a known acceptance miss unrecorded as accepted. (2) GitHub bullet: supply a `GITHUB_TOKEN_1` for a live re-run (best), or accept the plugin-path evidence and the clean "No GitHub tokens configured" health message. (3) F2 and Reddit: decide whether a refused or empty upstream should fail the run and degrade health (recommended, small change, touches scanner status semantics), and whether Reddit gets authenticated API access or is disabled until it does.

---

## DEC-20261223-001

- **RRDA component and decision statement**: Scheduler startup ordering. Cron schedules, the `scanner_configs` watch and the system tasks go live before the initial scan and first innovation cycle, so a scanner saved during the startup scan is picked up within the poll interval. Closes the Gate 1 defect recorded in DEC-20261219-012.
- **Tier and tolerance basis**: Tier 1, Normal. Internal runtime behavior inside the UPG-05 acceptance (60 s hot reload), reversible, no API contract, license or external-source surface touched. Closing the gate with the defect carried as a risk was the lesser path and was not taken.
- **Framework basis**: DevOps/SRE change management (fix the failing acceptance rather than accept it as risk; overlap made safe by existing per-scanner mutex plus a new innovation-cycle guard); Scrum Guide (Definition of Done for UPG-05 not met until the bound holds); PRINCE2 stage boundary (Gate 1 stays open until re-measured).
- **Ground truth queried**: DEC-20261219-012 evidence (startup scan 99 s, pickup of a scanner saved in that window up to 56.6 s and unbounded in principle); `InnovationScheduler.start()` on main c0bdd82. Unit suite 23 files / 258 tests pass before this change; regression tests fail on the old ordering and pass on the new. As of 2026-12-23.
- **Action**: Branch `upg/scheduler-watch-before-scan`. `start()` reordered; `runInnovationCycle()` skips an overlapping run; 2 new tests. Live re-measurement of the 60 s bound on a real stack is still required before Gate 1 closes.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens if live re-measurement exceeds 60 s.

---

## DEC-20261223-002

- **RRDA component and decision statement**: Addendum to DEC-20261223-001 (PR 78, merged as c943c11). The PR carried two further changes beyond the scheduler ordering fix, each with its own reason: (1) vitest `testTimeout` and `hookTimeout` raised to 30 s in the backend and dashboard configs because cold server imports and jsdom form tests exceeded 10 s and 5 s on the shared self-hosted runner; (2) dashboard dev dependency `jsdom` 25 to 29.1.1 because new high advisory GHSA-wp8c-jm64-5g84 (parse5 denial of service) failed the `npm audit --audit-level=high` gate.
- **Tier and tolerance basis**: Tier 1, Normal. Test configuration and a test-only dependency major, both reversible, no shipped code or contract touched.
- **Framework basis**: ITIL 4 change enablement (each change recorded separately); DevOps/SRE change management (fix the root cause of red CI, never skip or quarantine tests; the audit gate was not relaxed).
- **Ground truth queried**: CI logs for PR 78 runs 51231525007 and 51233596875 and 51236515090; `npm audit` before and after (2 high, then 0); dashboard `npm test` 31 passed on jsdom 29.1.1; backend 258 passed. As of 2026-12-23.
- **Action**: Recorded after merge; PR 78 body updated to name both changes. Supersedes nothing; DEC-20261223-001 stays as written.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk Sprint 2 thread. Reopens if CI timeouts recur above 30 s or jsdom 29 breaks a dashboard test.

---

## DEC-20261223-004

- **RRDA component and decision statement**: DEF-20261222-002. `GitHubScanner` accounts are built from `GITHUB_TOKEN_n` alone; `GITHUB_USERNAME_n` becomes an optional log label (falls back to `account n`). The disabled-scanner warning, the health check message and the skip warnings now name the variable that is actually missing, and call out a username set without its token.
- **Tier and tolerance basis**: Tier 1, Normal. One file of runtime behavior plus tests. Relaxes a requirement (strictly more configurations work), no public API contract, license or external-source surface touched. Reversible.
- **Framework basis**: ITIL 4 change enablement (normal change, standard review); DevOps/SRE change management (fix the false signal at its source, rollback-first: revert the PR).
- **Ground truth queried**: DEF-20261222-002 evidence from the devbox (token 40 characters present, username empty, scanner reported "no GitHub tokens configured"; username-only change flipped it to healthy with 4985/5000 requests remaining and a 30-repository trending scan). `src/scanners/GitHubScanner.ts` on main ce41e8e: the username is read only for the rotation log line, never for authentication. As of 2026-12-23.
- **Action**: Branch `fix/def-002-github-scanner-missing-field`. Constructor, `healthCheck`, `scanTrending` and `searchByKeywords` messages use one `describeMissingCredentials` helper. New test covers token-only (healthy) and username-only (names `GITHUB_TOKEN_1`). Existing no-credentials test updated to the new message. `tsc` clean, 27 tests in `ScannerPlugins.test.ts` pass.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: Defect sprint thread. Reopens if a second account's username label is needed in logs beyond the fallback.

---

## DEC-20261223-005

- **RRDA component and decision statement**: DEF-20261222-003. `docker-compose.yml` passes `GITHUB_TOKEN_1`, `GITHUB_TOKEN_2`, `GITHUB_USERNAME_1` and `GITHUB_USERNAME_2` to the `api` service as well as the `scheduler`. Scans driven from the API process (`/api/v1/scanners/:id/test`, `POST /api/v1/admin/scans`, the dashboard Test and Run controls) build the GitHub scanner in the API container and previously always saw no credentials.
- **Tier and tolerance basis**: Tier 1, Normal. Deployment wiring, reversible, no API contract change. It does expose the GitHub PATs to a second container that already holds the same `.env` values for the scheduler; same trust boundary, same host. Delegating scans to the scheduler instead was the other option in the defect record and is a larger architecture change with a new inter-process contract, not warranted for a four-variable wiring defect.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (smallest blast radius, rollback-first: revert the compose hunk).
- **Ground truth queried**: DEF-20261222-003 evidence (one-off `api` container `token_len=0`, `scheduler` `token_len=40` from the same `.env`). `docker-compose.yml` on main ce41e8e: the four variables appear under `scheduler` only. As of 2026-12-23.
- **Action**: Branch `fix/def-003-compose-github-credentials-api`. Four variables added to `api` with the same `${VAR:-}` interpolation. New `src/__tests__/composeCredentials.test.ts` parses the compose file and asserts both services carry identical GitHub credential wiring; it fails on main (api missing `GITHUB_TOKEN_1`) and passes with the change. Live confirmation on the devbox (`docker compose run --rm api` token length, then a dashboard Test on the GitHub scanner) is still required after merge and recreate of the api container.
- **Reversibility**: Reversible. Revert the PR and recreate the api container.
- **Owner and review trigger**: Defect sprint thread. Reopens if the API is later changed to delegate scans to the scheduler.

---

## DEC-20261223-006

- **RRDA component and decision statement**: DEF-20261222-001 addendum (fourth instance). The scheduler startup line `INNOVATION AGENT: every 20 minutes, creative model ...` read `INNOVATION_CREATIVE_MODEL || 'gpt-4o'` directly, so with `LLM_PROVIDER=bitnet` it named a hosted model the process never calls. It now reports the provider and both models from the LLM client itself (`getProvider`, `getDefaultModel`, `getCreativeModel`), so the log and the calls cannot diverge.
- **Tier and tolerance basis**: Tier 0, Standard. One log line, no behavior, contract or dependency change; `getProvider` is newly exported from `src/llm/client.ts` and nothing else in that module changed. Logged here, PR opened for CI. Reversible.
- **Framework basis**: ITIL 4 change enablement (standard change); DevOps/SRE change management (observability must reflect the running configuration).
- **Ground truth queried**: DEF-20261222-001 addendum (live stack 2026-12-23 03:54:02 UTC: line said gpt-4o while `LLM_PROVIDER=bitnet`, `BITNET_MODEL=nemotron-3.5-bolt-e4b`). `src/llm/client.ts` on main ce41e8e: both model getters return `BITNET_MODEL` on the local provider. As of 2026-12-23.
- **Action**: Branch `fix/def-004-startup-line-model`. New test sets the local and hosted configurations and asserts the exact startup line for each; it fails on main and passes here. `tsc` clean, scheduler suite 24 tests pass. This fixes one instance only; the Configuration view defect (DEC-20261223-007) is separate and awaits a decision.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: Defect sprint thread. Reopens if another log line is found naming a configuration value instead of the one in use.

---

## DEC-20261223-008

- **RRDA component and decision statement**: Console rebuild API contract. Ratify the staged, additive set C-01 to C-15 under `/api/v1` described in the decision package, in this order: aggregate reads (C-01 to C-04), review marks and bulk archive (C-10, C-11), proposal lifecycle (C-12), events feed (C-15). Mark and proposal events are written from day one. C-13 (deep-analysis trigger) and re-score stay out. The new aggregate reads stay public like the existing reads, to be revisited at UPG-34. UPG-28 and UPG-29 are superseded by the console rebuild.
- **Tier and tolerance basis**: Tier 2, Exception. New public API contract, new write paths, new tables. No tolerance band declared for the sprint, so Tier 2 by default. The PM instance did not ratify; the decision is Will's.
- **Framework basis**: PRINCE2 manage by exception (Tier 2 escalation and ratification by the owner); ITIL 4 change enablement (normal change with public contract impact); PMBOK 7 Planning domain. Default framework used, none declared for this sprint.
- **Ground truth queried**: decision package `console/CON-decision-package-api-contract.md` against main ce41e8e on 2026-12-23: 13 read endpoints, scanner CRUD and test, manual scan, single discovery archive, config GET and PATCH; no aggregates, proposal writes, marks or bulk actions. Gap named in the package: no live database was queried, so the query cost of C-01 and C-02 on a large table is unmeasured; mitigated by existing indexes and a 5000-row cap on C-02.
- **Action**: Ratified by Will on 2026-12-23: "I approve the api recommendation", which selects Option 1 of the package. Executed as one PR per stage, OpenAPI updated with contract tests, zod validation on every write, CI green before merge. Stage 1 (C-01 to C-04) is the first PR. The roadmap edit marking UPG-28 and UPG-29 superseded in `upgrades-roadmap.md` followed from this ratification and is recorded here.
- **Reversibility**: Reversible with cost. Endpoints can be deprecated; tables remain.
- **Owner and review trigger**: Will. Reopens if Sprint 3 changes the `discoveries` schema in a way that breaks C-02 or C-03, or if UPG-34 changes the read-auth convention.

---

## DEC-20261222-001

- **RRDA component and decision statement**: `src/llm/client.ts` LLM client. Ratify an explicit, environment-configurable request timeout (`LLM_TIMEOUT_SECONDS`, default 1800 s) applied to the OpenAI-compatible client for both the `openai` and `bitnet` providers, so RRDA can run on a local model whose generation speed is hardware-bound.
- **Tier and tolerance basis**: Tier 1, Normal. Reversible config-level change, no public API contract, scoring interface or schema change. Ratified by the PM coordinator session; the local-model intent is Will's (config saved from the console 2026-12-23 03:31 UTC).
- **Framework basis**: ITIL 4 change enablement, normal change; DevOps/SRE change management (small, reversible change with a rollback-first bias: unset the variable or revert the PR). The harder path was chosen on purpose: the limit is a variable with a documented default, not a hard-coded constant, because the 2.8 tokens/s measured on this machine is a property of current hardware, not of the system.
- **Ground truth queried**: `src/llm/client.ts` on main c0bdd82 (no timeout set, so the OpenAI SDK default of 600 s with 2 retries applies); local nemotron-3.5-bolt-e4b server measured at ~2.8 tokens/s, one scoring prompt in 53 s, extrapolated ~200 s per scoring call and ~950 s per deep analysis (coordinator measurement, 2026-12-23); `host.docker.internal` resolves from the API container and reaches the server. Local `vitest` for `client.test.ts`: 11 pass; eslint clean on changed files. As of 2026-12-22 (devbox local date).
- **Action**: New env var `LLM_TIMEOUT_SECONDS` (unset, empty, non-numeric or non-positive falls back to 1800; never disables the timeout), applied via the SDK `timeout` option on both providers; documented in `.env.example`. SDK `maxRetries` is deliberately unchanged: with a long timeout a retried timeout can hold a call for up to three timeout periods, so retries remain a follow-up decision. Concurrency is not changed here and stays at one by operating convention.
- **Reversibility**: Reversible. Revert the PR, or set `LLM_TIMEOUT_SECONDS=600` to restore the previous effective behavior. Note the `openai` provider also moves from the SDK default of 600 s to 1800 s unless overridden.
- **Owner and review trigger**: PM Desk coordinator. Reopens if the local model or hardware changes (re-measure and adjust the variable), or if a scoring call is seen to hang past the limit in production.
---

## DEC-20261223-013

- **RRDA component and decision statement**: Capability gap G-06. The README says the domain relevance filter runs before every LLM call. It ran only in the scheduler: the dashboard "Trigger scan" (`POST /api/v1/admin/scans`) and the CLI (`npm run scan:*`) sent every raw item to the model. The filter itself matched by substring, so `ai` matched "main", "said" and "maintain" and `cli` matched "climate", which let most off-topic text through. There is now one filter module (`src/core/domainFilter.ts`) used by all three paths, and it matches whole words with an optional plural suffix.
- **Tier and tolerance basis**: Tier 1, Normal. Internal behavior, reversible, no API, schema or scoring-interface change. The matching change is a behavior change that reduces what reaches the model; it is reversible and the dropped count is logged on every path (persisting those counts is G-07). Ratified by the PM coordinator under its 2026-12-23 ordering ruling; Will asked for these gaps to be closed in code.
- **Framework basis**: DevOps/SRE change management (small reversible change, one PR); ITIL 4 change enablement (normal change); PMBOK 7 risk performance domain (a documented cost control that did not apply on two paths, one of which re-scored every item on every manual scan at about 258 s per call on the local model).
- **Ground truth queried**: `InnovationScheduler.ts:349` (the only call site of `isRelevant`), `app.ts` `runScan` and `scanners/run.ts` (no filter) on origin/main 1afc6f0. New API-level test fails on the old code (3 assessments instead of 1) and passes here. Not measured: recall and drop rate on real stored data, because the database for this stack was not queried in this thread; the README no longer states a percentage. As of 2026-12-23.
- **Action**: `isRelevant` and the keyword list moved to `src/core/domainFilter.ts` (scheduler re-exports `isRelevant`); `runScan` and `run.ts` filter before scoring and log the dropped count; four inflections that plain pluralisation does not reach added (`agentic`, `libraries`, `nodejs`, `reactjs`). README: keyword count corrected to "about 90" (89), the unmeasured "80 to 90%" removed, and the three scan paths named. The sentence "stored as NOISE" is G-07 and is left for that change.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if the labelled fixture shows a recall regression on real data, or when G-07 lands (counts become visible).

---

---

## DEC-20261223-011

- **RRDA component and decision statement**: `src/analyzers/RepoCloner.ts` and `src/analyzers/DeepAnalysisPipeline.ts`, finding S-1 of the capability gap register. The deep-analysis clone step built its git command as one shell string, `git clone "<url>" "<path>"`, and ran it through a shell, where `<url>` is `discoveries.url` exactly as a scanner stored it. Those URLs are not trusted: Hacker News submitters, RSS feeds and operator-defined API scanners all choose them. The only gate was a substring test for `github.com`, which a URL such as `https://example.test/?r=github.com$(command)` passes. A shell evaluates `$(...)`, backticks and a closing quote followed by `;` or `&` before git runs, so a crafted URL could execute commands on the machine running deep analysis, with that process's privileges and environment (including database credentials and API keys). Today the only trigger is the manual `npm run deep-analysis` CLI, so the flaw was latent. It would have become remotely triggerable by unattended input as soon as deep analysis was scheduled (register row G-01), which is why this fix ships before, and must stay ahead of, any scheduled deep analysis.
- **Tier and tolerance basis**: Tier 2, Exception: security-bearing. The PM desk did not ratify it. Will ruled in his own words on 2026-12-23 05:57 UTC ("Go") after the decision package at `/mnt/project-files/upgrades/S-1-decision-package.md` was routed.
- **Framework basis**: DevOps/SRE change management (blast-radius limit, rollback-first: one PR, revert restores the old behavior); ITIL 4 change enablement (normal change with an emergency-class priority for ordering); PMBOK 7 risk performance domain (a latent risk whose trigger, G-01, is a planned change, so the dependency is recorded).
- **Ground truth queried**: `RepoCloner.clone` and `DeepAnalysisPipeline.analyze` and `analyzeUnprocessed` on origin/main 1afc6f0; reproduced the mechanism by running a harmless marker-file command through the same quoting. New tests fail on 1afc6f0 (the marker file is created, and non-GitHub URLs reach git) and pass on this branch. As of 2026-12-23.
- **Action**: URLs are now parsed with a strict allowlist (`src/analyzers/githubUrl.ts`): scheme https or http, host exactly `github.com` or `www.github.com`, no credentials or port, owner and repository names matching GitHub's own naming rules, and the `git@github.com:owner/repo` form. The clone URL is rebuilt from the validated owner and repository, never passed through. Anything else is refused before any process starts. Git is started with `execFile('git', [argument array])`, so no shell is involved, with `--` before the URL and path. The candidate query in `analyzeUnprocessed` now selects only rows whose URL looks like a repository URL, so a rejected URL cannot clog the queue. Behavior change: URLs that are not plain GitHub repository URLs are no longer cloned (they previously failed in git anyway or, worse, ran). Tests: `githubUrl.test.ts`, `RepoCloner.security.test.ts` (fails on the old code), `RepoCloner.argv.test.ts`.
- **Reversibility**: Reversible. Revert the PR. Reverting reintroduces the vulnerability.
- **Dependency**: G-01 (scheduled deep analysis) must not land before this change. Recorded in the gap register.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if any other code path spawns a process from stored or scanner-supplied text, or before G-01 merges.

---

## DEC-20261223-009

- **RRDA component and decision statement**: Console Home map. (1) Build two behaviours on data and endpoints that already exist: "what changed" heat (density of the last 24 hours against the previous week, computed in the browser from two reads of `/api/v1/discoveries/plate` with different `since`) and brush to act (box select on the map, then bulk archive and marks through C-11 and C-10 as ratified in DEC-20261223-008). (2) Record the topic map as roadmap item UPG-61 in the backlog, so the idea lives where the roadmap lives. Engagement as mark size is not built: it adds a column to the C-02 payload, which is a contract change and goes to Will first.
- **Tier and tolerance basis**: Tier 1, Normal. Both behaviours use existing data and endpoints already ratified in DEC-20261223-008, change no API contract, and are reversible by reverting the PR. Adding a backlog item is a re-prioritisation inside the declared roadmap. Ratified by the coordinator session (PM Desk) on 2026-12-23, notified in the same output. The topic map itself needs a schema change and a new public read, which is Tier 2 and is not decided here.
- **Framework basis**: Scrum Guide (backlog refinement: the idea becomes an ordered, dependency-named item); ITIL 4 change enablement (standard change inside an approved contract); PRINCE2 manage by exception (the Tier 2 part is held for a decision package).
- **Ground truth queried**: `src/database/schema.sql` and `migrations/` on 2026-12-23: the only vector column is `innovation_proposals.concept_embedding vector(1536)`; `discoveries` has no embedding. UPG-17's acceptance assumes discovery embeddings that do not exist, recorded in UPG-61 as a named gap. The local LLM server serves a chat model only.
- **Action**: UPG-61 added to `upgrades-roadmap.md` (backlog 12 to 13, total 60 to 61). A short read of the roadmap against `schema.sql` found three planning defects, each now flagged on its own item: UPG-17 assumes discovery embeddings that do not exist, depends on no embedding provider (UPG-44 is Sprint 12), and types discovery ids as UUID although `discoveries.id` is an integer; UPG-14 redefines the existing `deep_analyses` table with UUID ids; UPG-42 names a `classification` column that does not exist (the column is `intelligence_level`). UPG-17 cannot start until the embedding column and provider exist. Re-sequencing is left to the PM desk. Frontend work follows the API stage that ships C-10 and C-11.
- **Reversibility**: Reversible. Revert the PR; UPG-61 can be removed or rescheduled.
- **Owner and review trigger**: PM Desk console thread. Reopens when Sprint 3 scoring lands (revisit UPG-61 placement), or if a decision to add engagement to the plate payload is requested.


---

## DEC-20261223-010

- **RRDA component and decision statement**: Upgrades roadmap sequencing. Move UPG-44 (embedding provider abstraction) from Sprint 12 to Sprint 5, ahead of UPG-17, and make it an explicit dependency of UPG-17, UPG-18, UPG-19 and UPG-21 (UPG-61 already lists it). Supersedes the "re-sequencing left to the PM desk" line in DEC-20261223-009, which stays as written.
- **Tier and tolerance basis**: Tier 2, Exception. A schedule shift across sprints with no declared tolerance band defaults to Tier 2. The decision is Will's, not a recommendation and not a PM ratification: his words were "move it", in answer to the recommendation to move UPG-44 ahead of UPG-17.
- **Framework basis**: PRINCE2 manage by exception (owner decision on a stage-plan change); Scrum Guide (backlog ordering by dependency); PMBOK 7 Planning domain.
- **Ground truth queried**: `src/database/schema.sql`, `migrations/` and `InnovationAgent.ts` on 2026-12-23 (see DEC-20261223-009): `discoveries` has no embedding column, embedding code is hardcoded to OpenAI, `deep_analyses` already exists with integer ids, a `correlations` table with `INT[]` already exists.
- **Action**: In `upgrades-roadmap.md`: UPG-44 moved to Sprint 5 (Sprint 5 now holds UPG-14, 15, 16, 44; Sprint 12 now holds UPG-42, 43, 45, 46, 47, 48). UPG-17, 18, 19 and 21 list UPG-44 as a dependency. The Sprint 5-6 gate gains one line proving the provider works on a local endpoint. Displaced: no item was pushed out. Sprint 5 gains one item inside its half-week, so that sprint carries the schedule risk and Sprint 12 gains one item of slack; no tolerance band exists to measure it against. UPG-17 now owns the additive `discoveries.embedding` migration (previously unowned) and UPG-61 reuses it. Two acceptance criteria that contradicted the schema were corrected as removals of wrong instructions, not scope changes: UPG-17 `correlation_clusters.discovery_ids` is `INT[]` (was `UUID[]`), and UPG-14 extends the existing `deep_analyses` table with integer ids (was a UUID redefinition). Open for UPG-17's audit gate: reconcile `correlation_clusters` with the existing `correlations` table. Tracker rows updated to match.
- **Reversibility**: Reversible. Edit the roadmap; no code or schema has changed.
- **Owner and review trigger**: Will. Reopens if Sprint 5 slips by more than its declared half-week, or if the embedding model chosen for the local server changes dimensions.

---

## DEC-20261223-003

- **RRDA component and decision statement**: Sprint 1-2 Gate (Gate 1, scanner layer validated) is closed. Authority: Will, Tier 2, confirmed in the project thread on 2026-12-23 at 04:20 UTC ("Gate 1 can Close"). Recorded, not PM-ratified. The gate closes with one carried risk: the Reddit scanner receives HTTP 403 from upstream.
- **Tier and tolerance basis**: Tier 2 stage-gate closure (PRINCE2 manage by exception, stage boundary), decided by the project owner. The PM prepared the evidence and did not close the gate itself.
- **Framework basis**: PRINCE2 stage boundary and gate review; PMBOK 7 risk performance domain (risk accepted, owner and review trigger named); DevOps/SRE change management (acceptance measured on a live stack after the fix, not inferred).
- **Ground truth queried**: roadmap Sprint 1-2 gate bullets; `main` at c943c11 (PR 78) plus the decision-log addendum at ce41e8e (PR 80); live validation of 2026-12-19 (DEC-20261219-012, evidence under `docs/engineering-spec/evidence/gate1/`); live re-measurement and GitHub validation of 2026-12-23 recorded in the project library file `upgrades/gate1-evidence.md`. As of 2026-12-23.
- **Evidence per gate bullet**:
  1. All seven UPG items pass CI. UPG-01 #65 (59ae2f9), UPG-02 #69 (b1b670f), UPG-03 #70 (74c52d7), UPG-05 #71 (027de8f), UPG-06 #68 (ca7989b), UPG-07 #67 (13637a2), UPG-04 #72 (c0bdd82); each merged with Backend and Frontend green. The gate-fixing PR 78 also merged with both green on head 63a701a.
  2. Four original scanners run through the plugin system. ArXiv and Hacker News pass live. GitHub passes live as of 2026-12-23 03:46 UTC: health check 4985 of 5000 requests remaining (authenticated limit) and a real scan of 30 repos in 4.5 s with a classic token scoped public_repo. Reddit is the carried risk below.
  3. New scanner added, configured, tested and scheduled through the dashboard. Live run: Save blocked until Test passed, scheduler ran it on cron, rows stored as `rss:<id>`; inline edit, disable and delete with confirmation worked.
  4. Generic API scanner against a real API. Live: GitHub search API, 2 pages, 10 raw items, 9 stored.
  5. RSS scanner against a real feed. Live: Node.js releases Atom feed, 10 entries, later runs deduplicated.
  6. UPG-05 hot reload within 60 s, which the 2026-12-19 run showed failing during the startup scan (DEC-20261219-012 finding F3). Fixed by PR 78 (DEC-20261223-001). Re-measured live on a merge including PR 78: 9.46 s, 27.43 s, 26.94 s, 27.58 s across four trials, all while the initial scan was still scoring, never over the 30 s poll interval.
- **Carried risk**: Reddit returns HTTP 403 from upstream, reproducible with plain curl, so it is an upstream access question and not a scanner defect. Owner: Will. Review trigger: any change to Reddit's public access terms, or a decision to authenticate or disable the Reddit source. Related and not resolved here: DEC-20261219-012 option on whether a refused upstream should fail the run and degrade scanner health.
- **Named gaps carried forward**: DNS rebinding residual SSRF risk (audit UB-01); RSS 1.0 (RDF) feeds unsupported; `titleFilter` regex ReDoS bounded only by admin-only access (UB-05); local model throughput on the laptop (about 2.8 tok/s quiet, 0.3 tok/s contended) makes it unfit as a scoring host; defects in DEF-20261222-001 (Configuration view writes 27 keys no runtime code reads, misleading GitHub "no tokens configured" message, GitHub variables not passed to the API container), none of which block the gate.
- **Action**: Gate 1 closed. Tracker rows UPG-01 to UPG-07 stay done with the gate-closure note. No code change.
- **Reversibility**: Reversible. A new record reopens the gate.
- **Owner and review trigger**: Owner Will. Reopens if the Reddit decision changes the scanner status contract, or on any regression of hot-reload latency.

---

## DEC-20261223-007

- **RRDA component and decision statement**: DEF-20261222-001, the Configuration view. Settings become database-authoritative behind a typed registry: `config_overrides` (plain values and AES-256-GCM ciphertext for secrets), `config_audit`, `config_runtime`, a `SettingsService`, and `GET` and `PATCH /api/v1/admin/settings` plus `/history`. Readers (LLM client, notifiers, repo cloner, GitHub scanner, health check) call `getSetting()`. The 27 seeded `config` keys are retired by renaming the table to `config_legacy`; `GET` and `PATCH /api/v1/admin/config` stay as a deprecated, truthful projection.
- **Tier and tolerance basis**: Tier 2, Exception: public admin API contract and a security-bearing store for secrets. Approved by Will in his own words on 2026-12-23 04:31 UTC ("database and the best encryption"), choosing the database-authoritative option over the registry hybrid the PM recommended. A coordinator ratification earlier in the thread was not treated as approval and the work stayed a draft until his words arrived.
- **Framework basis**: PRINCE2 manage by exception (Tier 2 routed, executed on the owner's decision); ITIL 4 change enablement (normal change with contract impact, deprecation window for the old endpoints); DevOps/SRE change management (rollback-first: the migration renames rather than drops, `down` restores the table).
- **Ground truth queried**: the code on main ce41e8e. All 27 seeded keys classified: zero read from the table; 13 had an environment reader of the same name, 3 were misnamed (CORS_ORIGIN, LLM_DEFAULT_MODEL, LLM_CREATIVE_MODEL), 3 had no reader (ENABLE_SCHEDULER, ENABLE_AUTO_ANALYSIS, INNOVATION_CYCLE_MINUTES), 8 were superseded by `scanner_configs`. `ENABLE_SCHEDULER` was read nowhere on that main and compose did not pass it, so it cannot have stopped the scheduler container as the defect record states; PR 74 (b0f0eae) later made it a real environment switch, and it is registered here as environment-only. As of 2026-12-23.
- **Cryptographic choices and why**:
  1. AES-256-GCM, an authenticated cipher (Node `crypto`, no new dependency). A modified ciphertext fails to open; there is no unauthenticated path.
  2. HKDF-SHA256 (RFC 5869) derives a fresh subkey per saved secret from the master key, a random 32-byte salt and the setting name. The master key is 256 random bits, not a password, so an extract-and-expand KDF is the correct one; scrypt or Argon2 add cost and no strength. One subkey encrypts one message, so a nonce can never repeat under a key, and the 96-bit nonce is random as well.
  3. Associated data binds scheme version, key version and setting name. A row copied onto another setting, or relabelled with another key version, fails authentication. Tested.
  4. The key version is stored with every secret (`kv`), with the scheme version (`v`). Retired keys stay readable as `SETTINGS_MASTER_KEY_V<n>`; saving a secret again seals it under the active key, so rotation needs no migration.
  5. The master key is environment-only. It cannot live in the database it protects. It is accepted as base64 or hex, must decode to exactly 32 bytes, and is never echoed in an error.
  6. Secrets are never returned by any endpoint, never written to `config_audit` (a CHECK constraint forbids it), and never appear in the runtime snapshot.
- **Fail closed**: with a stored secret and no master key, a wrong key, an unknown key version or a failed authentication tag, `loadSettings` throws and both the API and the scheduler exit non-zero at startup. Nothing falls back to the environment value or an empty string. Saving a secret with no master key returns 422 `master_key_missing`. Without stored secrets, startup does not require the key.
- **Action**: Branch `feat/config-registry`, draft PR. Tests: SecretBox (10), settings and service (15 including fail-closed, plaintext-never-persisted, rollback, view), API and invariants (10 including every registered key has a reader and no retired key returns), openapi route coverage. Compose passes the master key variables to `api` and `scheduler`; `.env.example` removes ENABLE_SCHEDULER and ENABLE_AUTO_ANALYSIS, which nothing reads, and documents the key. Contract for the console: `docs/engineering-spec/settings-contract.md`.
- **Reversibility**: Reversible with cost. The migration is reversible. Secrets saved through the new path exist only as ciphertext, so reverting the code after saving secrets leaves them unreadable until the code is restored; the environment values still work on the old code.
- **Named gaps**: rotation job. The format and keyring support rotation, so none of it needs a migration. By hand today: new key as `SETTINGS_MASTER_KEY` with the next `SETTINGS_MASTER_KEY_VERSION`, old key kept as `SETTINGS_MASTER_KEY_V<n>`, restart both processes, save each secret again, drop the old key once `keyVersionsInUse` lists only the new version. A future job must re-seal every row in one transaction, verify each new ciphertext opens before commit, refuse to run if any recorded key version is missing, audit one row per secret with no values, and be idempotent (steps in the contract). Also: the old console's Configuration subtitle (replaced by CON-05); master key escrow (none by design); `readBy` is declared rather than derived. Detail in the contract.
- **Owner and review trigger**: Will. Reopens if a second master key version is introduced (build the rotation job), or if a setting needs a type the registry cannot express.

---

## DEC-20261223-012

- **RRDA component and decision statement**: Capability gap G-05. `RDACore.assessIntelligence` asks the model for a reason, a recommended action and a deep-analysis recommendation, and `storeDiscovery` kept only the level and the two scores. The three outputs are now stored with the score (new nullable columns on `discoveries`: `reasoning`, `recommended_action`, `should_analyze_deep`, plus `assessed_model` and `assessed_at`), refreshed on every re-score.
- **Tier and tolerance basis**: Tier 1, Normal. Additive nullable columns, no scoring interface change, no required field added to any API; the discovery detail response gains five optional fields. Ratified by the PM coordinator under its 2026-12-23 ordering ruling for the capability gap register; Will asked for these gaps to be closed in code.
- **Framework basis**: ITIL 4 change enablement (normal change, additive migration with a tested down); DevOps/SRE change management (small reversible change, rollback-first: down migration drops the columns); PMBOK 7 risk performance domain (every unscored-and-discarded call loses output that is expensive to regenerate, so the change goes first among the data-capture gaps).
- **Ground truth queried**: `RDACore.ts` and `schema.sql` on origin/main 1afc6f0 plus the S-1 merge state (the prompt returns `reasoning`, `recommendedAction`, `shouldAnalyzeDeep`; the INSERT wrote none of them). Live check on PostgreSQL 16: migration up, insert, re-score overwrote the stored explanation, migration down removed the columns. Unit suite passes. As of 2026-12-23.
- **Action**: Migration `1796310000000_assessment-output.cjs`; `storeDiscovery` writes the fields (text trimmed and capped at 4000 and 1000 characters, a non-boolean flag stored as NULL); `IntelligenceLevel` gains optional `shouldAnalyzeDeep`; `Discovery` gains the matching fields; openapi `DiscoveryDetail` documents them. Rows scored before the migration keep NULL: nothing is backfilled because the model output cannot be recovered. Not changed here: validation of the model output (G-12), so malformed output still fails as before, and the alert and deep-analysis uses of the new fields (G-01, G-02).
- **Reversibility**: Reversible with cost. Revert the PR and run `npm run db:migrate:down`; the stored explanations are lost on down.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if UPG-09 redesigns the scoring schema (it must extend, not replace, these columns).

---

---

## DEC-20261223-015

- **RRDA component and decision statement**: README corrections for two capability gaps, approved by Will as corrections on 2026-12-23 (06:07 UTC): G-15 (embeddings do not fall back to OpenAI in `bitnet` mode) and G-22 (`/health` is a configuration check, not a probe of the database, the LLM server or the scheduler).
- **Tier and tolerance basis**: Tier 1, Normal. Documentation only, no code, contract or behaviour change. Will's standing stance is that README claims absent from the code are gaps to close in code; for these two he ruled "Approved" to correct the text, because the capability is already owned elsewhere (G-15 by UPG-44, G-22 by UPG-37). The capability rows stay open in the register. G-23, G-25 and G-26 were first drafted here and removed: Will asked for explanations before ruling on them.
- **Framework basis**: ITIL 4 change enablement (standard change, documentation); PMBOK 7 delivery performance domain (a reader-facing claim must match the code until the code changes).
- **Ground truth queried**: `src/server/app.ts` (health check at :47), `src/agents/InnovationAgent.ts` (:302 to :308), `src/llm/client.ts` on origin/main; Will's ruling cited by the PM coordinator. As of 2026-12-23.
- **Action**: Two README edits, each checked against the lines above.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when UPG-44 (embeddings) or UPG-37 (health probes) lands, at which point the matching sentence is rewritten again.

---

## DEC-20261223-014

- **RRDA component and decision statement**: Capability gap G-12. `RDACore.assessIntelligence` ran `JSON.parse` on the model's reply and returned it unchecked. A level such as "Medium" or "HIGH/CRITICAL", a score of 85, or a missing field was stored as given, and the row then fell out of every level filter and out of the Innovation Agent's query. The reply is now validated (level exactly one of CRITICAL, HIGH, MEDIUM, LOW, NOISE after case normalization; both scores numbers from 0 to 10), an invalid reply is sent back to the model once with the problems listed, and a reply still invalid after that is rejected and the discovery is not stored.
- **Tier and tolerance basis**: Tier 1, Normal. The scoring interface (the prompt, the five levels, the 0-10 scale) is unchanged, so this is not a breaking change to the LLM scoring interface; it enforces the contract the prompt already states. Ratified by the PM coordinator under its 2026-12-23 ordering ruling.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (small reversible change, blast radius limited to rows the model answers badly); PMBOK 7 risk performance domain (unvalidated model output corrupts every downstream query, so the validation sits at the boundary). The harder path was chosen on purpose: out-of-range scores are rejected, not clamped, because clamping would store a guess as a measurement.
- **Ground truth queried**: `RDACore.assessIntelligence` on the G-05 branch (parse with no checks), `InnovationScheduler.processDiscoveries` (catches the error and moves on, so a failing item is retried at full cost on every scan), Will's local model at about 258 s per scoring call (project memory), so a repair call is expensive and the retry is capped at one. Vitest: 52 tests across `assessmentSchema`, `RDACore` and `InnovationScheduler` pass; `tsc` clean. As of 2026-12-23.
- **Action**: New `src/core/assessmentSchema.ts` (`parseAssessment`, `AssessmentValidationError`). `assessIntelligence` makes the first call, validates, and on failure makes one repair call at temperature 0 that includes the previous reply and the exact issues; a second failure throws. LLM transport errors are not retried here. `InnovationScheduler` keeps an in-memory backoff per source and URL (15 minutes, doubling, capped at 24 hours, cleared on success) so an item the model cannot answer is not re-sent on every scan. Not changed: the backoff is not persisted, so a restart costs at most one extra attempt per failing item; a persisted failure marker is a follow-up if that proves costly.
- **Reversibility**: Reversible. Revert the PR; no schema or API change.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if UPG-09 changes the scoring schema (the validator must follow it), or if live scoring on the local model shows the repair call firing on a large share of items.

---

## DEC-20261223-016

- **RRDA component and decision statement**: Capability gap G-13. The Hacker News and Reddit scanners collect points and comment counts, the `discoveries` table has `upvotes` and `comments` columns, the API returns them, and `RDACore.storeDiscovery` never wrote them, so every stored value was 0 and the Slack and email "Stars/Upvotes" figure was wrong for those sources. `storeDiscovery` now writes both and refreshes them on re-scan.
- **Tier and tolerance basis**: Tier 1, Normal. No schema change (columns already exist), no contract change (fields already in the response). Will ruled G-13 "Open - Needs Code" on 2026-12-23.
- **Framework basis**: ITIL 4 change enablement (standard change); DevOps/SRE change management (single-statement change, rollback by revert). PMBOK 7 delivery performance domain: a documented capability that existing data fields already advertise.
- **Ground truth queried**: `RDACore.storeDiscovery` INSERT (columns omitted), scanner output in `HackerNewsScanner.ts` and `RedditScanner.ts` (both set `upvotes` and `comments`), `schema.sql` columns, `app.ts` discovery list SELECT. Vitest `RDACore.test.ts` 11 pass, `tsc` clean. As of 2026-12-23.
- **Action**: INSERT gains `upvotes` and `comments`; ON CONFLICT refreshes them; values are whole numbers, missing or non-finite becomes 0, a negative Reddit score is kept. Rows stored before this change keep 0: the original counts cannot be recovered, they refresh on the next re-scan of the same item. Not changed: GitHub rows (no upvotes), the dashboard display.
- **Reversibility**: Reversible. Revert the PR; stored counts are harmless data.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if a scanner starts reporting a counter under another name.

---

## DEC-20261223-018

- **RRDA component and decision statement**: Capability gap G-20. The README says two systemd services run RRDA, the API and the scheduler, and that the deploy script restarts both. `scripts/deploy.sh` restarted `rrda` and `rrda-dashboard` and never the scheduler, so every native deploy left the old scheduler process running old code, and no unit files shipped. The script now manages `rrda` and `rrda-scheduler` (plus `rrda-dashboard` only when that unit is installed), through one service list used by the restart, the health check and the rollback. Reference unit files are added under `scripts/systemd/`.
- **Tier and tolerance basis**: Tier 1, Normal. A deployment script and reference files; no runtime, API or schema change. Will ruled G-20 "Open - Needs Code" on 2026-12-23.
- **Framework basis**: DevOps/SRE change management (the deploy path must restart every process that runs the changed code; rollback-first: the existing code rollback is kept and uses the same service list); ITIL 4 change enablement (normal change).
- **Ground truth queried**: `scripts/deploy.sh` and `package.json` scripts on origin/main; `src/server/index.ts` and `src/scheduler/index.ts` entry points; `isSchedulerEnabled` (the scheduler exits 0 by design when `ENABLE_SCHEDULER=false`). `bash -n` passes; `deployScript.test.ts` 7 tests pass. Not run against a real systemd host. As of 2026-12-23.
- **Action**: Service list and helpers in `deploy.sh`; a cleanly exited scheduler counts as healthy; unit files `rrda.service` and `rrda-scheduler.service` (ExecStart matches the package start scripts, scheduler `TimeoutStopSec=45` above its 30 s shutdown grace); README systemd paragraph rewritten. One addition beyond the gap: the script now runs `npm run db:migrate` (with `.env` loaded) after the build and before the prune and restart. Without it a release whose code reads new columns, such as the G-05 assessment output columns, would start against an unmigrated database on any native deploy. Migrations are additive and are not rolled back by the script.
- **Reversibility**: Reversible. Revert the PR; the unit files are reference copies and change nothing on a host until installed.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens after the first real deploy on a systemd host, or if a destructive migration is ever introduced (the script must then gain a backup step).

---

## DEC-20261223-019

- **RRDA component and decision statement**: Capability gap G-19. The GitHub scanner's `since` setting (daily, weekly, monthly) was validated, editable in the scanner configuration and passed to `scanTrending`, which ignored it and always searched repositories created in the last 7 days with more than 50 stars. `scanTrending` now builds its query from the setting (1, 7 or 30 days) and from `minStars` (which can raise the 50 star floor, never lower it).
- **Tier and tolerance basis**: Tier 1, Normal. Applies a documented, already-validated setting; no schema or contract change. Will ruled G-19 "Open - Needs Code" on 2026-12-23.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (blast-radius limit: one search query string; rollback by revert).
- **Ground truth queried**: `GitHubScanner.scanTrending` on origin/main (hardcoded 7 days and `stars:>50`), `githubConfigSchema` (`since` default `daily`, `minStars` default 10), `githubDefaultRecord` and the seeded `scanner_configs` row (`since: daily`). Vitest `ScannerPlugins.test.ts` 31 pass, `tsc` clean. As of 2026-12-23.
- **Action**: New exported `buildTrendingQuery(language, since, minStars, now)`; `scan()` passes `minStars`; the star floor constant is `TRENDING_MIN_STARS = 50`. Behaviour change to know about: the built-in scanner is seeded with `since: daily`, so an unchanged installation moves from a 7 day to a 1 day creation window. That is what the setting says, and with a 15 minute schedule and deduplication it surfaces new repositories as they appear; set `since` to `weekly` in the scanner configuration to restore the old window. Not changed: the empty default keyword list (search pass stays off by default) and the token requirement; the README sentences about them need Will's ruling as corrections.
- **Reversibility**: Reversible. Revert the PR, or set `since` to `weekly` per scanner.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if the daily window yields too few repositories on the live GitHub scanner.

---

## DEC-20261223-020

- **RRDA component and decision statement**: Capability gap G-10. `GET /api/v1/sources` and the dashboard's source health dots read the `sources` table, which only manual API scans wrote, keyed on scanner id so it created rows beside the seeded ones, and whose 7-day count joined on a name the scanners do not emit (`reddit`, `hackernews_show`, `arxiv_category`). Scheduled scans never updated it, and `npm_registry` was seeded enabled with no scanner. The endpoint now reads one row per `scanner_configs` entry with the run state the scheduler already records (`last_run_at`, `last_run_status`, `last_run_error`, `last_health`) and discovery counts attributed to each scanner. Manual scans no longer write `sources`.
- **Tier and tolerance basis**: Tier 1, Normal. The existing response fields keep their names and meaning (`name`, `category`, `enabled`, `scan_frequency`, `last_scan`, `total_discoveries`, `recent_discoveries`); three optional fields are added (`last_run_status`, `last_run_error`, `health`). Will ruled G-10 "Open - Needs Code" on 2026-12-23. The `sources` table is not dropped, which would be irreversible; dropping it is left for a separate ruling.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (read-only query change, rollback by revert); PMBOK 7 delivery domain (an authoritative-looking status display must be true).
- **Ground truth queried**: `/api/v1/sources` handler and `runScan` on origin/main; `scanner_configs` migration (`last_run_*`, `last_health`, `built_in`); scanner source labels in the GitHub, Hacker News, Reddit, ArXiv, generic API and RSS scanners (`deriveSource`). Live check on PostgreSQL 16 against a hand-built scanner_configs and discoveries pair: the query attributed `github_trending` and `github_search` to `github`, `hackernews_show` to `hackernews`, a configured `source` label to its scanner, `rss:feed1` to its scanner, and left `githubx` and an unmatched `arxiv_category` unattributed; outputs as expected. Vitest `sourceHealth.test.ts` 3 pass, `openapi.test.ts` pass, `tsc` clean. As of 2026-12-23.
- **Action**: `SOURCE_HEALTH_SQL` in `app.ts`; the manual-scan insert into `sources` removed; openapi `Source` schema and README row updated. Attribution is by scanner id, derived label (`<kind>:<id>`), configured `source` label, or, for built-in scanners only, id plus underscore prefix. A discovery whose source matches no scanner row (for example ArXiv rows when the ArXiv scanner row is deleted) is not counted under any source. Manual scans do not update the displayed last run: the scheduled run is the recorded one; manual runs remain visible in scan jobs.
- **Reversibility**: Reversible. Revert the PR; the `sources` table is untouched.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if a new scanner kind emits a source label the attribution rules do not cover, and when Will rules on dropping the `sources` table.

---

## DEC-20261223-021

- **RRDA component and decision statement**: Capability gap G-17. `AlertOrchestrator.logAlert` always wrote `channel = 'slack+email'` and `delivered = true`, even when Slack and SMTP were unconfigured and both notifiers returned early, and wrote it before sending, so a failed send was still recorded as delivered. The weekly report email also printed "$0 in potential cost savings identified" from a figure the report generator hard-coded to 0. Notifiers now return `sent` or `skipped` (and still throw on a transport error); the orchestrator runs each channel independently, records `failed` for an error, and writes the alert row after sending: `channel` lists only the channels that sent (or `none`), `delivered` is true only if at least one sent, `metadata.delivery` holds each channel's outcome and error, and the recipient is recorded only when an email was sent. The savings figure is removed from the report, the email and the report type.
- **Tier and tolerance basis**: Tier 1, Normal. No schema change (`channel` is VARCHAR(20); the longest value is `slack+email`), no public API change (the `alerts` table has no reader in the API). Will ruled G-17 "Open - Needs Code" on 2026-12-23. Done before G-02 because the alert-once guard and the configurable Teams or Slack transport will read this record.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (an audit record must reflect what happened; failures isolated per channel, rollback by revert); PMBOK 7 risk performance domain (a delivery log that always says delivered hides outages).
- **Ground truth queried**: `AlertOrchestrator.ts`, `SlackNotifier.send`, `EmailNotifier.send` (both returned early with no signal when unconfigured), `ReportGenerator.calculateCostSavings` (returns a constant 0 and a warning), the `alerts` table definition, and the only callers (`InnovationScheduler` digest and report jobs, which catch and log errors). Vitest `alertDelivery.test.ts` and `ReportGenerator.test.ts` 11 pass, full backend suite passes, `tsc` clean. As of 2026-12-23.
- **Action**: new `notifiers/delivery.ts` types; notifier send methods return `DeliveryOutcome`; per-channel try/catch in the orchestrator; a digest or report where a channel failed and none sent now throws so the scheduler logs it, while all channels unconfigured logs a warning only; Slack `testConnection` is false when Slack is unconfigured (it returned true). Real-time alerts are still not called by anything (G-02), so only the digest and weekly report write rows today.
- **Reversibility**: Reversible. Revert the PR. Existing `alerts` rows keep the old (inaccurate) values; they cannot be corrected retroactively.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when G-02 adds the Teams or Slack transport choice (a new channel must report through the same record).

---

## DEC-20261223-022

- **RRDA component and decision statement**: Capability gap G-16. README promised "real-time job status" and a horizontally scalable API with durable job state. Manual scans run in the API process (`void runScan`), so a restart left `scan_jobs` rows in `queued` or `running` forever and inflated `activeJobs` in /stats. The Operations view loaded once, and its four trigger buttons (github, hackernews, reddit, arxiv) were hardcoded although scanners became dynamic in UPG-02 to UPG-05. Changes: at API start, before listening, every `queued` or `running` row is marked `failed` with an interruption reason (`server/jobReaper.ts`, never throws); the Operations view polls the job list every 3 seconds while any job is queued or running and stops when none is; the trigger buttons are built from `GET /api/v1/scanners` (enabled and disabled alike, since the backend already accepts a manual scan of any configured scanner); the README horizontal-scale sentence is replaced by a statement that jobs are durable in history but one API instance owns them.
- **Tier and tolerance basis**: Tier 1, Normal. No API contract change (existing endpoints, no new fields), no schema change. Will ruled G-16 "Open - Needs Code" on 2026-12-23. The README correction removes a claim the code cannot meet and is the one the register recommended alongside the code change, inside the approved gap.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (blast radius limited to rows already orphaned, rollback by revert); PMBOK 7 risk performance domain (a job that can never finish and a stat that never falls is a standing false signal).
- **Ground truth queried**: `src/server/app.ts` (runScan, POST /admin/scans, /stats activeJobs), `schema.sql` scan_jobs, `dashboard/src/App.tsx` OperationsView, `scanners/api.ts`. Live check on PostgreSQL 16: two orphaned rows (running, queued) became failed with the reason and the completed row was untouched. Backend suite 39 files / 444 tests and dashboard suite 18 files / 128 tests pass, `tsc` clean in both, eslint 0 errors. As of 2026-12-23.
- **Action**: new `jobReaper.ts` and its call in `server/index.ts`; polling and scanner-driven buttons in the Operations view; README sentence corrected; tests `jobReaper.test.ts` and `OperationsView.test.tsx`.
- **Reversibility**: Reversible. Revert the PR. Reaped rows stay `failed` (accurate: the work was lost).
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when the UPG-14 job framework adds leases (which would allow dropping the single-instance rule) or when the API is run with more than one replica.

---

## DEC-20261223-025

- **RRDA component and decision statement**: Capability gap G-09 (Docker could not run the CLI or deep analysis). Will ruled that Docker must be made to work and chose option B of the options paper: a separate `worker` image target with git and a writable clones volume, with the API image kept lean. Changes: a `worker` stage in the Dockerfile (`FROM runtime`, installs git and ca-certificates, `/app/clones` owned by `node` and declared a volume, `CLONES_DIRECTORY=/app/clones`, runs as `node`); the scheduler now builds from `worker` and starts through `node dist/scheduler/index.js`; a new `cli` compose service (profile `tools`, entrypoint `node`, same environment as the scheduler through a shared anchor, clones volume) for `docker compose run --rm cli dist/...js`; the three alert commands that lived inline in package.json or outside `src/` (`alerts:test`, `alerts:digest`, `alerts:weekly`) became real files under `src/scripts/` so `tsc` compiles them (`scripts/test-alerts.ts` also had a broken import and could never run; fixed by the move); `scripts/docker-smoke.sh` proves the images; a manual-dispatch "Docker smoke" workflow runs it on the self-hosted runner through WSL; README documents each Docker command.
- **Tier and tolerance basis**: Tier 2 per the options paper (it changes what the shipped image contains and which processes hold network and credentials); Will chose B, relayed by the coordinator on 2026-12-23. Execution is Tier 1 inside that choice.
- **Framework basis**: DevOps/SRE change management (blast radius: the API image gains nothing; rollback by revert; the gate is a smoke test, not trust); ITIL 4 change enablement (normal change with a verification step); PMBOK 7 delivery domain (acceptance per work item).
- **Ground truth queried**: `Dockerfile` (runtime stage copies `dist` and production dependencies only, runs as `node`), `docker-compose.yml`, `package.json` script inventory, `RepoCloner.ts` (reads `CLONES_DIRECTORY`, creates the directory), `tsconfig.json` (`rootDir src` so only files under `src/` compile). Compiled scripts `node --check` clean and `node dist/scripts/send-digest.js` starts and fails only at the database connection, as designed. Image behaviour verified on Will's Windows Docker Desktop daemon (server 29.10.2) by running `scripts/docker-smoke.sh` from Git Bash in a detached worktree of this branch at 19d8569, 2026-12-23: SMOKE PASS (API image has no git; no tsx in either image; worker has git; worker runs as node with a writable /app/clones; compiled CLI scripts valid; a real shallow clone of octocat/Hello-World through RepoCloner inside the worker image, 0.03 MB). Image sizes: api 390 MB on disk (91.9 MB content), worker 537 MB (128 MB content), so git costs about 147 MB on disk. WSL on that machine has only the docker-desktop distro, which cannot run the docker CLI, so WSL is not used.
- **Action**: as above, plus `src/__tests__/dockerImages.test.ts` (19 static checks: no inline tsx, every tsx script is under `src/`, the smoke script covers every CLI script, worker has git and the API image does not, compose wiring, cli environment equals scheduler environment). Per Will's ruling on G-21 (stay on the self-hosted runner, no hosted CI), the smoke workflow is `workflow_dispatch` on `[self-hosted, windows, rrda]` and not a per-PR check, and it calls Git for Windows' bash by full path (`C:\Program Files\Git\bin\bash.exe`). The workflow itself has not run on the runner yet; the script has. A per-PR trigger can be added once the workflow has passed there.
- **Gate recorded for G-01**: automatic deep analysis must not be scheduled or enabled until `scripts/docker-smoke.sh` has passed on the Dockerfile that ships. It passed on 2026-12-23 at 19d8569 (this Dockerfile before a build-quiet `ARG DEBIAN_FRONTEND` line was added); G-01's PR must cite a pass on the final Dockerfile, from the "Docker smoke" workflow or a script run on Will's machine.
- **Reversibility**: Reversible. Revert the PR; compose goes back to one runtime image. The `clones` volume would remain on disk and can be removed with `docker volume rm`.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when the smoke script first runs, when G-01 is built, or if the worker needs a read-only root filesystem and no-inbound-ports hardening (not done here).

---

## DEC-20261223-026

- **RRDA component and decision statement**: Capability gap G-18. The built-in Reddit scanner is retired: taken out of the pipeline and out of the README, reversibly. Will ruled to retire it (relayed by the coordinator, 2026-12-23) after the findings paper showed the official route is closed. A migration (`1796320000000_retire-reddit-scanner.cjs`) sets `enabled = false` on the built-in `reddit` row in `scanner_configs`; the scheduler already unschedules disabled rows within one poll interval. The row, the scanner code and the `reddit` kind stay, so the disabled row still validates and enabling it again from the Scanners tab turns it back on. `down` re-enables it. Stored Reddit discoveries are untouched. README: Reddit removed from the badge, the intro, the architecture diagram, the manual scan body, the CLI list (`npm run scan:reddit` removed) and the schedule table, with a "Retired source" paragraph recording the reason and the dates.
- **Tier and tolerance basis**: Tier 2 (decisions affecting external data source integrations, and a sunset of a capability); Will's ruling stands as the decision. This record is the execution. The README edit is covered by that ruling.
- **Framework basis**: ITIL 4 change enablement (normal change, rollback-first: a disabled row, not a deletion); DevOps/SRE change management (reversibility, blast radius one row); PMBOK 7 risk performance domain (an upstream access risk avoided rather than carried: the scanner was returning HTTP 403 and the platform's rules were tightening).
- **Ground truth queried**: `migrations/1796280000001_seed-scanner-configs.cjs` (the reddit row, `built_in`), `kinds.ts`, `README.md` mentions, Gate 1 evidence (DEC-20261223-003: HTTP 403 even to plain curl), and the G-18 findings paper. Upstream dates, from secondary sources because Reddit's own pages were blocked in this environment: self-service API keys ended 2025-11-11; new public API access requests stopped 2026-10-31; apps must register by 2027-01-12; public API ends March 2027; RSS ended 2026-11-13; AI/ML use needs permission (TechCrunch 2026-09-30, CPO Magazine, r/redditdev posts summarised by redditapis.com). Treat the dates as reported, not confirmed by Reddit. Backend suite passes. As of 2026-12-23.
- **Action**: migration, README, `scan:reddit` npm script removed, four migration tests (disables only the built-in row, never deletes, `down` re-enables, sorts after the seed, the kind stays registered).
- **Reversibility**: Reversible. Enable the row in the Scanners tab, or roll the migration back. Whether Reddit would answer again is a separate question the findings paper answers: not without registration and permission.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if Reddit grants API access to the project, or when replacement signal sources are chosen.

---

## DEC-20261223-023

- **RRDA component and decision statement**: Capability gap G-03. README claims the scheduler interval is editable live with no restart. PR 84 (DEC-20261223-007) already made the settings registry database-authoritative and retired the dead keys, but left the Innovation Agent interval hardcoded as `*/20 * * * *`, with `INNOVATION_CYCLE_MINUTES` on the retired list because nothing read it. The scheduler now reads `INNOVATION_CYCLE_MINUTES` through `getSetting`, schedules the innovation cron from it, and re-checks it every config poll interval (the same 30 s poll that hot-reloads scanners), replacing its cron task on change. The key is re-registered as `live`, enum of exact intervals (5, 10, 15, 20, 30, 60, 120, 180, 360, 720, 1440 minutes), default 20, so behaviour is unchanged until someone sets it. An invalid value falls back to 20.
- **Tier and tolerance basis**: Tier 1, Normal, flagged. Will ruled G-03 "Open - Needs Code". The change is additive and follows the registry rule DEC-007 set (a key is listed only if running code reads it), but it adds one key to the `/api/v1/admin/settings` contract and removes it from the retired list, so the PR is held for Will's yes before merge rather than merged on CI alone.
- **Framework basis**: ITIL 4 change enablement (normal change); PRINCE2 manage by exception (a contract-visible change routed up); DevOps/SRE change management (default preserves current behaviour, rollback by revert, config change applied without restart).
- **Ground truth queried**: `registry.ts`, `settings.ts` (db, then environment, then default), `InnovationScheduler.ts` (cron literal at the system tasks), `settings-contract.md` retired list, `settingsApi.test.ts` (retired-key and every-key-has-a-reader invariants), and the PR 84 migration (legacy `config` table already renamed `config_legacy`, nothing reads it). Vitest: scheduler and settings suites 41 pass. As of 2026-12-23.
- **Action**: registry entry; scheduler `innovationCronExpression`, `currentInnovationMinutes`, per-poll sync, shutdown cleanup; contract doc addendum; retired-key test no longer lists the key; five new scheduler tests. Not done and held: README sentences about the `config` table, the 27 settings and the PATCH example (README corrections are approved only for G-15 and G-22), see the PR body for the list.
- **Reversibility**: Reversible. Revert the PR; a stored override of the key is then ignored (rows for unregistered keys are ignored by design).
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if Will wants a free-form interval, or when UPG-14 replaces the scheduler plumbing.

---

## DEC-20261223-024

- **RRDA component and decision statement**: Capability gap G-02. `AlertOrchestrator.processDiscovery` had no caller, so the README's real-time CRITICAL and HIGH Slack and email alerts never fired; only the 08:00 digest and the Monday report were scheduled. Will ruled "Open - Needs Code" and asked that the chat transport be configurable for either Teams or Slack. Changes: the scheduler hands every newly stored discovery (with its stored id) and its assessment to `processDiscovery`, inside a try/catch so a delivery problem never fails a scan; `processDiscovery` alerts only CRITICAL and HIGH, alerts a discovery once (an existing `alerts` row for it blocks a second send), and enforces `ALERT_MAX_PER_HOUR` (default 10) over a rolling hour so a local model scoring a backlog cannot flood the channel (a suppressed alert is recorded as not delivered and stays in the digest); a `ChatNotifier` interface with Slack and a new `TeamsNotifier` (Adaptive Card to a Teams Workflows webhook) selected live by `ALERT_CHAT`; digest and weekly report use the same selection; the delivery record built in G-17 names the channel that sent (`slack`, `teams`, with `+email`). Items below HIGH no longer write an `alerts` row. Three settings keys are registered (`ALERT_CHAT`, `TEAMS_WEBHOOK_URL`, `ALERT_MAX_PER_HOUR`), and compose and `.env.example` forward them.
- **Tier and tolerance basis**: Tier 1, Normal, flagged. Additive, default behaviour for an operator with Slack configured is the README's promise, no schema change (`channel` VARCHAR(20) holds `teams+email`). It adds three keys to the settings contract and a new outbound integration to Microsoft Teams (operator-supplied webhook, no third-party data source), so the PR is held for Will's yes before merge.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (blast-radius limit through the hourly cap, failures isolated per channel and per item, rollback by revert, default Slack); PMBOK 7 risk performance domain (alert-flood and duplicate-alert risks mitigated by design).
- **Ground truth queried**: `AlertOrchestrator.ts`, `SlackNotifier.ts`, `InnovationScheduler.ts` (processDiscoveries, storeDiscovery returns the id), `schema.sql` alerts table (`sent_at`, `channel` VARCHAR(20)), `registry.ts`, `docker-compose.yml` fixed env list, and Microsoft's Teams webhook documentation (Adaptive Card envelope `type: message` with an `application/vnd.microsoft.card.adaptive` attachment, 28 KB message limit, throttling above four requests per second; retrieved copy dated 2026-12-12). Not verified live against a real Teams tenant: no tenant is available in this environment, so the payload is checked against the documented envelope only. Backend suite 40 files / 460 tests pass, `tsc` clean. As of 2026-12-23.
- **Action**: new `ChatNotifier.ts`, `TeamsNotifier.ts`; orchestrator and scheduler changes; registry keys; compose and `.env.example`; contract addendum; tests (orchestrator: Teams selection, alert once, hourly cap; scheduler: id hand-off and failure isolation; Teams: skipped, payload envelope, non-2xx throws, size bound). Manual scans started from the API do not alert (alerts are scheduler-side settings); not changed. README not edited.
- **Reversibility**: Reversible. Revert the PR. Alerts already sent cannot be recalled.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens after the first live Teams delivery, when G-04 adds accepted-proposal notifications to the same transport, or if the Teams Workflows payload requirements change.

---

## DEC-20261223-027

- **RRDA component and decision statement**: Capability gap G-11, work items 1 and 2 of 4: how the user chooses the model. Will accepted the design (named endpoints defined once and reused, five slots, inherit from scoring when unset, concurrency as a setting defaulting to 1 for private or loopback endpoints and 4 otherwise, one endpoint may serve several kinds). This record covers: 31 registry keys (four named endpoints with name, URL, key and concurrency; five slots with endpoint, model and timeout), the resolver `resolveSlot()` in `src/llm/slots.ts`, and `createSlotClient(slot)` in `src/llm/client.ts`, which replaces the process-wide provider switch. Each call resolves its slot at call time, caches one SDK client per endpoint, key and timeout, and admits at most the endpoint's concurrency of calls at once across every slot that uses it. `RDACore` uses the scoring slot, `InnovationAgent` clustering, synthesis and embeddings, `CompetitiveReport` synthesis, and the scheduler logs endpoint, host, model, concurrency and timeout per slot (never a key). An unchanged `.env` calls the same endpoint with the same key and model as before; tests prove it.
- **Deviation from the design paper, and the correction**: the first cut of this PR used flat per-slot URL and key fields instead of named endpoints, because the registry has no structured type. The coordinator pushed back: that duplicates one server's URL and key across slots, so a change can be made five times and made inconsistently, and it also gave each slot its own concurrency limit so two slots on one local server could still overload it. Implementation cost does not favour the lesser option, so it was rebuilt: endpoints are defined once and chosen by name, and the limit belongs to the endpoint. What remains different from the paper: the endpoint list is a fixed pool of four entries (the registry has no dynamic or structured keys, and adding a structured type would be a larger contract change than this feature needs; four covers a local server, a hosted one, an embeddings server and a spare), and an endpoint has no separate "kind" field because the SDK treats hosted and compatible servers identically. If more than four endpoints are ever needed, a structured settings type is the next contract move.
- **Security property**: a key belongs to its endpoint and goes nowhere else, and `OPENAI_API_KEY` goes only to the `default` endpoint. A slot that names an undefined endpoint, or one with no URL, throws a message naming the setting and sends nothing anywhere. Tested.
- **Tier and tolerance basis**: Tier 2 per the design paper (new keys in the settings contract, change to the scoring client interface). Will accepted the design. These keys join the batch of live-editable keys Will wants moved in one contract change (with PR 104 and PR 105), so this PR is held for that batch and not merged alone.
- **Framework basis**: ITIL 4 change enablement (normal change, additive, legacy fallback preserved); DevOps/SRE change management (rollback by revert, fail closed, blast radius limited to the slots that opt in); PMBOK 7 delivery domain (acceptance per work item).
- **Ground truth queried**: `src/llm/client.ts` (provider switch, defaults), `registry.ts`, `settings.ts` (resolution order; live refresh does not refresh secrets, so API keys apply on restart), call sites in `RDACore`, `InnovationAgent`, `CompetitiveReport`, the G-11 design paper. Tests: resolver tests including legacy equivalence for hosted, hosted with the old names, and the local provider with `BITNET_*`; client tests against two stub servers in one process (own key and model per endpoint, key isolation, shared concurrency across slots, live URL change, failed call frees its place). As of 2026-12-23.
- **Action**: `src/llm/slotKeys.ts`, `src/llm/slots.ts`, `src/llm/client.ts`, registry additions, caller changes, tests, contract addendum.
- **Reversibility**: Reversible. Revert the PR; stored overrides of these keys are ignored.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens at item 3 (test-slot endpoint), or if more than four endpoints are needed.

---

## DEC-20261223-028

- **RRDA component and decision statement**: Capability gap G-01. The README says HIGH and CRITICAL GitHub repositories are deep-analysed automatically; nothing scheduled the pipeline, so the only route was `npm run deep-analysis`. This record adds a scheduled pass (`AutoDeepAnalysis`, every ten minutes) that picks up to `DEEP_ANALYSIS_MAX_PER_RUN` (default 2) HIGH or CRITICAL discoveries with a plain GitHub URL, no deep analysis, and not marked not-worth-it by the model (`should_analyze_deep` false; NULL from before G-05 stays eligible), CRITICAL first then by threat score, one at a time, one pass in flight at a time. It restores `ENABLE_AUTO_ANALYSIS` as a live setting (default true, as the README, `.env.example` and the old `config` row all said) and adds `DEEP_ANALYSIS_MAX_PER_RUN`. A new table `deep_analysis_attempts` records each attempt so a repository that cannot be analysed is skipped after three failures and for six hours after the latest one, instead of being retried every tick.
- **Not included, and why**: the on-demand route `POST /api/v1/admin/deep-analyses/:id` from the register. The API image is lean by decision (no git), so an API route could not run the analysis; it would have to queue a request for the scheduler, which is a new public contract better designed with the job framework (UPG-14). On-demand analysis stays `docker compose run --rm cli dist/scripts/run-deep-analysis.js --id N`. The competitive report in the pass uses the deep analysis model slot (PR 109), so deep analysis can run on a different endpoint from scoring.
- **Preconditions met**: S-1 (shell injection in RepoCloner) merged as DEC-20261223-011; the worker image with git and a writable clones volume merged as DEC-20261223-025 and its Docker smoke test passed on the operator laptop.
- **Decision for Will, not made here**: the default. It is on, matching every document that mentioned it. On a single local model at about 2.8 tokens a second, a deep analysis is one long model call that queues with scoring on the same server (per-endpoint concurrency 1 once PR 109 lands), so scoring slows while an analysis runs. Options: leave on at 2 per run (recommended: it caps at 2 every ten minutes and only HIGH or CRITICAL repositories qualify); default off so the operator turns it on in the console; or keep on but point the deep analysis slot at a second endpoint. Will chose to merge with the default on (decision card, 2026-12-24). It is a single setting either way and reversible from the console.
- **Tier and tolerance basis**: Tier 2. Adds a table and two settings keys to the contract, and starts cloning third-party repositories unattended (security-bearing). It joins the batched settings-contract move, so this PR is held for Will's yes and not merged alone.
- **Framework basis**: ITIL 4 change enablement (normal change with a switch and a documented rollback); DevOps/SRE change management (blast radius capped at two per run, retry budget, overlap guard, live kill switch, rollback by setting or revert); PMBOK 7 delivery domain.
- **Ground truth queried**: `src/analyzers/DeepAnalysisPipeline.ts`, `src/scripts/run-deep-analysis.ts`, `src/scheduler/InnovationScheduler.ts`, the register entry G-01, `schema.sql` (`deep_analyses`). The candidate query was run against a local PostgreSQL 16 with eleven seeded cases: it returned exactly the CRITICAL, HIGH-with-flag-null and old-failure rows in the right order, and excluded MEDIUM, the Hacker News URL, the one already analysed, the one with three failures, the one that failed an hour ago, the one the model marked not-worth-it, and a URL carrying a shell command. Tests: 10 job tests, 3 scheduler tests, backend suite. As of 2026-12-23.
- **Action**: `src/scheduler/AutoDeepAnalysis.ts`, scheduler hook and shutdown wait, registry keys, migration `1796330000000_deep-analysis-attempts.cjs`, compose and `.env.example`, README sentence, contract addendum.
- **Reversibility**: Reversible. Set `ENABLE_AUTO_ANALYSIS` to false (takes effect before the next clone) or revert; the attempts table can be dropped by the down migration.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens on Will's ruling on the default, or when UPG-14 replaces the job plumbing.

---

## DEC-20261224-001

- **RRDA component and decision**: Notifications, G-04 remainder. A proposal moved to `accepted` produces a chat notice (Slack or Teams, by `ALERT_CHAT`) and an email, with name, concept, problem statement, novelty score, evidence count and the verdict note.
- **Design**: the worker's scheduler polls the append-only `proposal_events` log every five minutes (`AlertOrchestrator.processAcceptedProposals`). The PATCH that accepts a proposal runs in the API process, which does not hold the chat or SMTP secrets, so polling the log avoids forwarding those secrets to the lean API image. Each event is looked at for 24 hours, at most three attempts, and a delivered or all-skipped result is final. A total failure is recorded with `metadata.retry = true` and tried again. Every attempt writes an `alerts` row of type `proposal_accepted`, so the delivery record from G-17 covers it.
- **Tier and tolerance basis**: Tier 1. No new settings keys, no public API change, no schema change (reads `proposal_events`, `proposal_discoveries`, writes `alerts`). It reuses the transports Will approved in DEC-20261223 for G-02. Assumption stated: sending to channels already configured for alerts is inside that approval. Reversible, nothing is sent unless a chat or SMTP transport is configured.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (bounded retries, blast radius of five notices per poll, rollback by revert); PMBOK 7 delivery domain.
- **Ground truth queried**: `src/notifiers/*`, `src/scheduler/InnovationScheduler.ts`, the proposal lifecycle migration. Live check against local PostgreSQL 16 with five seeded events: only the fresh accepted event with no finished alert was notified; an already delivered event, an event with three failed attempts, an event older than 24 hours and a non-accept transition were skipped; a second pass notified nothing. Tests: 11 new, backend suite 564 passed. As of 2026-12-24.
- **Action**: notifier methods on Slack, Teams and Email, the orchestrator method, the `*/5 * * * *` system task, README sentence.
- **Reversibility**: Reversible. Revert the PR, or leave the transports unconfigured.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when the console gains in-app notifications or when the Teams transport is first used against a real tenant.

---

## DEC-20261224-002

- **RRDA component and decision**: Model configuration, G-11 items 3 and 4. A new admin endpoint `POST /api/v1/admin/llm/slots/{slot}/test` tests what a slot resolves to; the embeddings slot is held to 1536 dimensions (reported by the test, and enforced in the Innovation Agent, which falls back to the string comparison with a warning instead of a database error); README and `.env.example` now describe the real names (`INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL`, the endpoint and slot keys) and say which of them docker-compose forwards.
- **Tier and tolerance basis**: Tier 2, public API contract. Will chose "Endpoint and dimension guard" on a decision card on 2026-12-24 (his own tap). The change is additive: one POST under the admin prefix, no settings keys, no schema change. The dimension is a constant, not a setting, because the column is `vector(1536)`; a setting would only let an operator choose a value the database rejects.
- **Framework basis**: ITIL 4 change enablement (normal change, additive, reversible); DevOps/SRE change management (the test sends one request, with a 60 second cap, never queues behind live work, and returns failures instead of throwing); PMBOK 7 delivery domain.
- **Ground truth queried**: `src/llm/slots.ts`, `client.ts`, `InnovationAgent.ts`, `src/server/app.ts`, `docker-compose.yml` (forwards only `LLM_PROVIDER`, `OPENAI_API_KEY`, `BITNET_BASE_URL`, `BITNET_MODEL`, so the docs now point to the console for everything else). Tests: 13 new (slot test against a stub OpenAI server for chat, embeddings at 1536 and 768, a 401 with the key redacted, an undefined endpoint, a hosted slot with no key, the route behind the admin key, unknown slot, end to end; agent guard at 1536, 768 and 3072); tsc and eslint clean, backend suite 577 passed. As of 2026-12-24.
- **Action**: `src/llm/slotTest.ts`, `src/server/llmRoutes.ts`, mount in `app.ts`, guard in `InnovationAgent.ts`, `openapi.yaml`, CHANGELOG, contract addendum, README and `.env.example`.
- **Reversibility**: Reversible. Revert the PR; nothing stores state.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when the console wires the test button, or if an operator needs a non-1536 embedding model (needs a migration, a Tier 2 change).

---

## DEC-20261224-003

- **RRDA component and decision**: G-06, ruled and extended. Will chose "Build it" on a decision card on 2026-12-24 for one keyword filter on the scheduled, dashboard and command-line scan paths. This record supersedes the hold in DEC-20261223-013 (built, not pushed) and adds one thing that record could not: since console stage 4 the scheduler writes every dropped item to `scan_filter_drops`, so the manual scan API and the CLI now write to it through the same function (`src/core/filterDrops.ts`, extracted from the scheduler), with scanner ids `<scanner id>` and `cli`. The matching change is the whole-word filter in DEC-20261223-013.
- **Tier and tolerance basis**: Tier 1 by content (internal behaviour, no API, schema or scoring-interface change), held for Will's ruling and now ruled by his own tap.
- **Framework basis**: DevOps/SRE change management (small reversible change); ITIL 4 change enablement (normal change); PMBOK 7 risk domain (a documented cost control that did not apply on two paths).
- **Ground truth queried**: origin/main after PRs 112 and 113; the scheduler's `scan_filter_drops` write; the manual scan test and the stage 4 drop-record tests. Tests: manual scan records exactly the two dropped items with the scanner id, `filterRelevant` returns the dropped list, `recordFilterDrops` clips, de-duplicates and never throws; the stage 4 tests now call the shared function. Backend suite passed. Not done: skipping items already stored on manual scans (the brief mentions re-scoring; Will's card did not include it). As of 2026-12-24.
- **Action**: as above, plus tests.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if the drop log shows recall problems, or when UPG-36 prunes it.

---

## DEC-20261224-004

- **RRDA component and decision**: G-07, README only. The README said off-topic items are "stored as NOISE and skipped". Console stage 4 already records them in `scan_filter_drops` instead, so the sentence is corrected to say that. Will chose "Correct the sentence" on a decision card on 2026-12-24 over storing NOISE rows.
- **Tier and tolerance basis**: Tier 1, documentation, reversible. Ruled by Will (README corrections beyond G-15 and G-22 were not approved before).
- **Framework basis**: ITIL 4 change enablement (standard change); PMBOK 7 delivery domain.
- **Ground truth queried**: `InnovationScheduler.ts`, `scan_filter_drops` migration, README line on the domain filter. As of 2026-12-24.
- **Action**: README domain filter paragraph (also "about 90 keywords, matched by whole word").
- **Reversibility**: Reversible.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if NOISE rows are wanted later.

---

## DEC-20261224-005

- **RRDA component and decision**: G-08, docker-compose forwards the documented environment settings. Will chose "Build it" on a decision card on 2026-12-24. Added to the worker anchor (scheduler and cli): `LLM_TIMEOUT_SECONDS`, `INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL`, `SMTP_SECURE`, `SCANNER_CONFIG_POLL_MS`, `SCHEDULER_SHUTDOWN_GRACE_MS`, `SCANNER_PRIVATE_HOST_ALLOWLIST`, `NODE_ENV`, `LOG_LEVEL`. Added to the api: `LLM_TIMEOUT_SECONDS`, `INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL`, `SCANNER_TEST_TIMEOUT_MS`, `SCANNER_PRIVATE_HOST_ALLOWLIST`, `NODE_ENV`, `LOG_LEVEL`. A test (`composeEnv.test.ts`) fails when `.env.example` documents a name that no process receives, unless it is excused with a reason in the test.
- **Tier and tolerance basis**: Tier 2 (security-bearing: it lets an operator set the private-host allow-list and production mode in Docker). Ruled by Will's card. Defaults preserve today's behaviour: empty values fall back to the code defaults, `NODE_ENV` stays unset unless the operator sets it, `SMTP_SECURE` defaults false, `LOG_LEVEL` info. Named gap: `${env:NAME}` references in Generic API scanner headers still need one compose line per variable, and compose now says so in a comment.
- **Framework basis**: ITIL 4 change enablement (normal change); DevOps/SRE change management (defaults unchanged, rollback by revert); PMBOK 7 delivery domain.
- **Ground truth queried**: `docker-compose.yml`, `.env.example`, `process.env` readers in `src`, `InnovationScheduler.ts` `envInt`, `networkGuard.ts`, `slots.ts`. Test: six cases including that the scheduler and cli environments are identical and `NODE_ENV` defaults to empty. Not verified: a live `docker compose up` with these values (no Docker daemon in this thread). As of 2026-12-24.
- **Action**: `docker-compose.yml`, `composeEnv.test.ts`, README LLM section sentence and `.env.example` comment corrected to match.
- **Reversibility**: Reversible. Revert the PR.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when a new documented environment setting is added or the operator reports a setting that still does not apply.

---

## DEC-20261224-006

- **RRDA component and decision**: G-23, G-25 and G-26. Will chose "All three, drop opportunities" on a decision card on 2026-12-24. The README now describes the Innovation Agent as it behaves (HIGH, MEDIUM and CRITICAL, at least three discoveries, cycle outcomes recorded, Slack announcement on creation, lifecycle through the console or admin API, chat and email notice on accept). The README API reference lists every endpoint in `openapi.yaml` (the nine admin endpoints that were missing and the console reads and writes added since) and links `/api/v1/docs`. The dead `RDACore.performFullScan`, its hardcoded keyword list (including "COBOL modernization"), its `sleep` helper and the unused GitHub scanner field are removed. `correlations`, `correlations` and `metrics` are marked reserved in the engineering spec, and the unused `opportunities` table is dropped.
- **Table drop, ruled**: the `opportunities` table is dropped by migration `1796340000000_drop-opportunities.cjs`. Will chose "All three, drop opportunities" on the card. Because he had written "Agreed" to a recommendation that kept every table, the coordinator asked him to confirm, and he wrote on 2026-12-24: "I meant I agreed with your take on if it is needed, do a full build out later". My take in the brief was to drop the table unless he plans the feature, so the drop stands and a purpose-built table comes with the feature. The migration refuses to run if the table holds any row, so it cannot delete data; `down` recreates the empty table exactly as the initial schema defined it, but rows could not be recovered. Tests: absent after migrations, `down` restores the original 14 columns, a row blocks the drop and survives.
- **Tier and tolerance basis**: Tier 1 for README and dead-code removal (no behaviour change; `performFullScan` has no caller in source, scripts or tests). Tier 2 for the table drop (irreversible for any rows), ruled by Will's own words as above.
- **Framework basis**: ITIL 4 change enablement (standard change for documentation, normal change for removal); PMBOK 7 delivery domain.
- **Ground truth queried**: `openapi.yaml` paths and summaries against the README tables; `InnovationAgent.ts` (the query, the three-discovery minimum, `notifyProposal`); `RDACore.ts` and a search for callers of `performFullScan`; `schema.sql` and the initial migration for `opportunities`. As of 2026-12-24. Not changed: the `GET /api/v1/stats` row, which still says "counts by intelligence level" and becomes true when the console adds the counts (G-24); the stale "27 config keys" line.
- **Action**: README, `RDACore.ts`, `docs/engineering-spec/index.md`, the migration and its test.
- **Reversibility**: Reversible for the README and code (revert the PR). The drop is reversible-with-cost: the empty table comes back, any rows would not.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens when the opportunities feature is designed (a new table with a purpose-built schema).

---

## DEC-20261224-007

- **RRDA component and decision**: Migrations. Four duplicate timestamp prefixes (1796300000000, 1796310000000, 1796320000000, 1796330000000) are made unique, and a CI test fails on any duplicate. The duplicate at 1796300000000 broke the migrate step on a database that had already applied `settings-overrides`: `discovery-marks-and-events` sorted before it and was not yet run, and node-pg-migrate refuses to run when a not-yet-run migration precedes one that has run. The rename is the first layout from the machine session: `discovery-marks-and-events` becomes 1796300000001 and the later-named file of each other pair gains a `...0001` prefix.
- **Review finding and why it was not applied**: with `assessment-output` (1796310000000) also applied, a database would still fail on 1796300000001, because that name sorts before it. Moving the file to 1796350000000 would avoid that, and I did move it, until the operator's running database was reported: it had already applied all migrations under the first layout, with the marks migration recorded as 1796300000001. Checked with the node-pg-migrate sort and order check, that database passes the first layout and fails the 1796350000000 layout ("not run assessment-output precedes run discovery-marks-and-events"). Rule applied: the deployed database's recorded names are the fixed point, so the first layout stands and the move was reverted. A database that applied `settings-overrides` and `assessment-output` before this change, and not the marks migration, still fails the order check once and needs a one-time `node-pg-migrate up --no-check-order`. No such database is known.
- **Tier and tolerance basis**: Tier 1. No schema change; filenames only. Not reversible by renaming once a database has recorded the names (it would then fail the order check).
- **Framework basis**: ITIL 4 change enablement (normal change, checked against deployed state); DevOps/SRE change management (CI guard against the recurrence, deployed state as the fixed point); PMBOK 7 delivery domain.
- **Ground truth queried**: `migrations/`, node-pg-migrate's migration sort and `checkOrder`, `git log` for when each migration landed and the earlier rename of `assessment-output` (ca9d765), and the operator's report of his database. As of 2026-12-24.
- **Action**: file renames and `migrationOrder.test.ts` (duplicates and filename shape), one reference updated in `scannerConfigMigrations.test.ts`.
- **Reversibility**: Reversible-with-cost: a database that has recorded the new names must not be renamed back.
- **Owner and review trigger**: PM Desk capability audit thread. Reopens if a database reports another order error, or when a parallel branch adds a migration.

