# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- The classic dashboard is removed (CON-10). The console is the only dashboard, and every classic view has a screen: Overview is the Briefing, Intelligence is Search, Deep reports and Proposals have their own screens, Operations is Operations, and Configuration is Settings plus Scanners. The classic hashes (`#overview`, `#intelligence`, `#reports`, `#proposals`, `#operations`, `#config`) still open the screen that replaced them. The deprecated `GET` and `PATCH /api/v1/admin/config` endpoints stay for existing callers; removing them is a public API change and is not part of this.
- Operations shows what is stored from each scanner (`GET /api/v1/sources`).
- README corrected against the code: the dashboard screens, settings storage and precedence, the scanner set, the deprecated config endpoints, and the project layout.

### Added

- Console Proposals screen (CON-08) at `#/proposals`: every proposal by status (waiting, kept for review, accepted, rejected, all) with the same evidence and verdict controls as the briefing, and an on-demand verdict history with notes from `GET /api/v1/proposals/{id}`. Reads the newest 100 per status; paging is a named gap. No API change.
- Console Scanners screen (CON-02) at `#/scanners`: every configured scanner with its health, last run and schedule in words; enable or disable, change the schedule (presets or cron), test now (a dry run that stores nothing), edit configuration with the schema-driven form, delete custom scanners after a second step (built-ins disable instead), and add a scanner with a passing test of the exact configuration required before it can be saved. Uses the existing `/api/v1/scanners` API; no API change.
- Console Operations screen (CON-04) at `#/operations`: start a scan of any configured scanner by hand (`POST /api/v1/admin/scans`), the recent scan jobs in words with found and stored counts and the error of a failed run (`GET /api/v1/jobs`, polled every 3 s while a job is queued or running), and the ledger, the append-only record of marks, archives, verdicts, setting changes and Innovation Agent cycles (`GET /api/v1/admin/events`, filter by group, older entries by cursor). Secret values never appear. No API change.
- `GET /api/v1/stats` now also returns `mediumDiscoveries`, `lowDiscoveries`, `noiseDiscoveries` and `unscoredDiscoveries` (G-24), additive; an unclassified row is counted as unscored and never given a level. Existing fields are unchanged.
- Console Deep reports screen (CON-06) at `#/reports`: the repositories the scheduler has analysed in depth, with the architecture pattern, the model's competitive read (expandable), size and frameworks, from `GET /api/v1/reports/deep-analyses` (newest 20). A field the row does not have is said to be missing, never filled in. No API change.
- Console Search screen at `#/search`: find any stored discovery by words in the title or description, level and source family (the family list comes from `GET /api/v1/discoveries/sources`), ordered newest, highest threat or highest opportunity, 25 a page. Opening a result shows the model's reason and recommended action and, with the admin key, the mark and archive controls. No API change.
- Console Deep reports screen (CON-06) at `#/reports`: the repositories the scheduler has analysed in depth, with the architecture pattern, the model's competitive read (expandable), size and frameworks, from `GET /api/v1/reports/deep-analyses` (newest 20). A field the row does not have is said to be missing, never filled in. No API change.
- Console Search screen at `#/search`: find any stored discovery by words in the title or description, level and source family (the family list comes from `GET /api/v1/discoveries/sources`), ordered newest, highest threat or highest opportunity, 25 a page. Opening a result shows the model's reason and recommended action and, with the admin key, the mark and archive controls. No API change.
- `GET /api/v1/discoveries/sources` (G-14) lists the stored source names with counts, grouped by scanner family. The `source` filter on `/discoveries` and `/discoveries/plate` now matches the exact stored name or a family (`github` finds `github_trending` and `github_search`). The classic Intelligence view fills its source dropdown from this list instead of a fixed one, which also drops Reddit unless Reddit rows exist.
- Console Settings screen (CON-05) at `#/settings`: every registry setting grouped, with its value, where it came from (console, environment or default), when it applies and which process reads it; edit, replace and remove-saved-value through `PATCH /api/v1/admin/settings`; secrets are write-only and only ever shown as set or not set; a pending restart is reported per process from the runtime snapshot; per-setting history; a Test button on each model slot using `POST /api/v1/admin/llm/slots/{slot}/test`. Environment-only values are shown read only with their reason.
- Console read API (DEC-20261223-008, stage 1): `GET /api/v1/overview`, `GET /api/v1/discoveries/plate` and `GET /api/v1/jobs/{id}`. Aggregates are computed from live rows; unclassified rows are counted as unscored and never given a level.
- `GET /api/v1/discoveries` accepts `status`, `sort` (`discovered_at`, `threat`, `opportunity`) and `dir`, with a deterministic `id` tiebreak. Unknown values are a 400. Default order is unchanged.
- `GET /api/v1/jobs` accepts `source`, `status`, `limit` (1 to 100) and `before`. Default response is unchanged.
- Console write API (DEC-20261223-008, stage 2): `PUT /api/v1/admin/discoveries/{id}/mark` (C-10) and `POST /api/v1/admin/discoveries/archive` (C-11, up to 200 ids, one transaction). Every mark change and archive appends to the new append-only `discovery_events` table (migration `1796300000000`); a trigger refuses UPDATE and DELETE. `GET /api/v1/discoveries` gains `mark=review` and a `mark` field, detail gains `mark` and `mark_note`, and the overview gains `totals.markedForReview`.
- Console Home: a "What changed" view (last 24 hours against the previous 7 days, per day, computed in the browser from one plate read), drag-to-select on the plate with bulk archive through C-11, review marks with notes through C-10, and a marked-for-review list. Needs the stage 2 API.
- Proposal lifecycle (DEC-20261223-008, stage 3, C-12): `PATCH /api/v1/admin/proposals/{id}` moves a proposal through proposed, in_review, accepted and archived; any move outside the state machine is a 409 naming the allowed statuses. `GET /api/v1/proposals/{id}` returns the proposal, its allowed transitions and its history; `GET /api/v1/proposals` gains `status`, `order` and `limit`. Every change appends to the new append-only `proposal_events` table in the same transaction.
- Console Briefing (now the default screen): the system health in words, proposals waiting for a verdict with the agent reasoning and its free-text sources, critical and high discoveries since you last said you were caught up (kept in this browser), what needs you, and the last 24 hours. Verdicts use C-12; every part the system does not record yet is named on the page instead of shown as a number. The map, what-changed view and bulk archive move to a Discoveries screen.
- Proposal evidence (G-04): the Innovation Agent now records which discoveries it was shown, with the cluster theme, in `proposal_discoveries`, in the same statement as the proposal. `GET /api/v1/proposals` and `/{id}` return `evidence` and `evidence_count`; the console shows the recorded signals first and the free text as the agent's own words. `GET /api/v1/discoveries` rows now carry the stored assessment (`reasoning`, `recommended_action`, `should_analyze_deep`, `assessed_model`, `assessed_at`) and the briefing shows the model's reason.
- Console stage 4 (DEC-20261223-008, C-15): every Innovation Agent cycle is now recorded in the append-only `agent_cycles` table with its outcome and reason (proposed, too few signals, no concept, duplicate, failed), and every item the keyword relevance filter drops is recorded in `scan_filter_drops`. `GET /api/v1/admin/events` is one feed over marks, archives, proposal changes, setting changes and agent cycles; `GET /api/v1/admin/filter-drops` lists dropped items; `GET /api/v1/overview` gains `agent` and `filter` figures. The briefing now shows what the agent did and how many items the filter dropped instead of a named gap.
- Model slots (G-11, DEC-20261224-002): `POST /api/v1/admin/llm/slots/{slot}/test` sends one tiny request to what a slot resolves to and reports ok, latency and the error, never the key. The embeddings slot must return 1536 dimensions; the Innovation Agent now falls back to the string comparison, with a warning, when a model returns another size instead of failing in the database.
- Scanning (G-06, DEC-20261224-003): the dashboard scan and the command-line scan apply the same whole-word domain filter as the scheduler before any model call, and every path records what it dropped in the filter-drop log.
- Docker (G-08, DEC-20261224-005): docker-compose now passes the documented `LLM_TIMEOUT_SECONDS`, `SMTP_SECURE`, `NODE_ENV`, `LOG_LEVEL`, `INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL`, scanner timing and `SCANNER_PRIVATE_HOST_ALLOWLIST` settings into the containers, and a test fails if `.env.example` documents a name that no container receives.
- README (G-23, G-25, G-26, DEC-20261224-006): the Innovation Agent paragraph and the API reference now match the code and `openapi.yaml`. Removed the unused `RDACore.performFullScan`. The unused `opportunities` table is dropped by migration `1796340000000`, which refuses to run if the table holds rows.
- Contract tests run against a real in-process Postgres (PGlite) with the repository's migrations applied.

## [2.0.0] - 2026-12-03

First tagged release following a full go-live hardening pass (47 tracked
work items, GL-01 through GL-48) covering testing, security, data
integrity, deployment, and documentation. GL ids reference
`docs/engineering-spec/tracker.json` and `docs/engineering-spec/decision-log.md`
for full acceptance criteria and decision records.

### Added

- Vitest unit test harness and baseline test suite, wired into CI (GL-02)
- ESLint 9 and Prettier baseline (GL-03)
- pgvector extension and cosine-similarity index for repository embeddings (GL-04)
- Database migration tooling via `node-pg-migrate`, with `migrations/` as schema authority (GL-12)
- Rate limiting on admin API endpoints and general traffic (GL-11, GL-36)
- OpenAPI specification and Swagger UI at `/api/v1/docs` (GL-32)
- `GET /health` endpoint with database and LLM-provider checks (GL-39)
- Structured logging with pino across the API, scheduler, and scanners (GL-40)
- Security headers via helmet, including a restrictive Content-Security-Policy (GL-42)
- CORS origin allowlist for the API (GL-43)
- Dependency vulnerability scanning (`npm audit`) in CI (GL-37)
- Dashboard test framework (GL-35) and a React error boundary (GL-46)
- PR template with GL-id and verification checklist (GL-34)
- Self-hosted GitHub Actions runner, repointed CI off hosted-runner billing (GL-47)
- One-shot `migrate` service in `docker-compose.yml` so a clean deploy provisions its own schema (GL-48)

### Changed

- `DATABASE_URL` and the connection pool fixed to use the configured database instead of defaulting elsewhere (GL-05)
- `docker-compose.yml` `depends_on` now gates on container health, not just start order (GL-06)
- Hardcoded compose environment overrides removed in favor of `.env` (GL-07)
- Dockerfile hardened (non-root user, multi-stage build, explicit build targets) (GL-14, GL-48)
- `RepoCloner` fixed for path handling, event-loop blocking, and cross-platform disk-usage checks (GL-15)
- `EmailNotifier` SMTP security (`SMTP_SECURE` / `requireTLS`) and environment documentation (GL-16)
- `Discovery` interface camelCase/snake_case inconsistency resolved end to end (GL-18)
- `SlackNotifier` migrated to Block Kit (GL-19)
- `AlertOrchestrator` assessment parameter properly typed (GL-21)
- `ReportGenerator` logic corrected (GL-22)
- `deploy.sh` build step fixed (GL-23)
- `tsconfig` `moduleResolution` corrected (GL-25)
- README CI badge replaced with a real Shields.io endpoint against the live workflow (GL-26)
- `seed-demo` `source_id` bug fixed (GL-27)
- `vite.config` `cacheDir` and dev-server proxy fixed (GL-28)
- Discovery status state machine documented and enforced (GL-33)
- Dashboard TypeScript pinned to a supported `^5.7.0` release (GL-41)
- Dashboard code splitting added (GL-44) and `lang` attribute added to dashboard HTML (GL-45)
- Cross-Origin-Resource-Policy set to `cross-origin` so the CORS allowlist remains the sole cross-origin access gate for the dashboard (GL-48)

### Fixed

- GitHub scanner degrades gracefully with no configured tokens instead of failing (GL-08)
- Reddit scanner resilience: exponential backoff on HTTP 429 (GL-09)
- ArXiv scanner moved to HTTPS with proper XML parsing (GL-10)
- Duplicated `InnovationAgent` DDL removed (GL-13)
- README configuration key count corrected (GL-17)
- CompetitiveReport model selection fixed (GL-20)
- Tabler Icons webfont loading confirmed and fixed (GL-24)
- Clean `docker compose up` on a fresh volume previously had no schema-provisioning step, crashing the scheduler container; fixed with a gated `migrate` service and explicit build targets (GL-48)

### Security

- Admin API endpoints rate-limited separately from general traffic (GL-11, GL-36)
- SMTP connections enforce TLS where configured (GL-16)
- Security headers via helmet, CSP, and `X-Frame-Options: DENY` (GL-42)
- CORS restricted to a configured origin allowlist (GL-43)
- Dependency vulnerability scanning in CI (GL-37)

### Process

- Phase 3 SDLC audit (hard gate) run against the full repository: all 14 SHIP-blocking gaps from the original audit resolved, gate status PASS (GL-29)
- All 47 GL-id branches pushed, opened as individual PRs, and merged in dependency order with CI passing on each; `main` verified to match the final merged state (GL-31)
- End-to-end docker-compose smoke test (GL-30): container startup, `/health`, and `/api/v1/discoveries` verified; the HackerNews-scan storage and InnovationAgent-cycle acceptance legs remain blocked pending a real `OPENAI_API_KEY` or a running BitNet server
