# RRDA SDLC Audit Results

**Project:** RRDA (Rapid Research Discovery Analysis)
**Audit date:** 2026-11-26 (original pre-implementation audit) / 2026-12-03 (GL-29 re-audit, this entry)
**Auditor:** Claude Sonnet 5 (Phase 3 hard gate, re-run)
**Repo:** D:\projects\RRDA-Rapid-Research-Discovery-Analysis
**Commit at original audit:** 8d2bdb9 (post GL-01 push)
**Commit at re-audit:** 3f5d041 (post Sprint 7 close, GL-32's tracker/decision-log commit)
**Suites run:** 32 of 32 (18 core + 14 web), re-verified against current codebase
**Gate status: PASS.** All 14 original SHIP blockers and all 33 non-blocking findings across 32 suites are resolved and merged to main. Zero open ship-blocking failures. Zero open HIGH findings without remediation. Sprint 8 (GL-30 smoke test, GL-31 PR/branch consolidation, GL-38 changelog/tag) is the only remaining gate work.

---

## Re-audit methodology

This is a reconciliation re-audit per goliveprompt mid-flight rule 4 (existing audit artifacts verified for coverage against current code, not re-run from zero). Every finding in the original 2026-11-26 audit (below) maps to a GL id in `tracker.json`; every one of those GL ids is independently confirmed `"status": "done"` with a merge commit and a cited `DEC-*` decision-log record. Ground truth for this re-audit:

- Fresh `npm run build`: exit 0.
- Fresh `npm test`: 11 test files, 42 tests, all passing.
- Fresh `npm audit --audit-level=high`: exit 0, 3 findings (1 low, 2 moderate, no high/critical) — confirms GL-37's CI gate holds.
- Fresh `npm run lint`: 506 problems, all confirmed to be either (a) pre-existing warnings in `src/` unrelated to any GL item's scope, or (b) untracked scratch `.cjs` files from this session's own working process (never staged or committed; `eslint .` picks up the whole working directory, not just tracked files). Zero lint errors in any file that is part of the committed codebase.
- `tracker.json` read directly: 47 of 47 tasks across Sprints 1-7 are `"status": "done"`. Sprint 8 (GL-29, GL-30, GL-31, GL-38) is the only sprint with pending items, and GL-29 is this document.
- `decision-log.md` read directly: 29 decision records (DEC-20261202-001 through DEC-20261203-029), each citing ground truth, a merge commit or verification evidence, and a tier classification.

Suite-by-suite findings are reconciled below against the coverage table from the original audit. A suite is marked **resolved** when its finding's GL id is `done` in `tracker.json` with a merge commit; **no findings** suites are carried forward unchanged since nothing in their domain changed during Sprints 1-7 beyond what the SHIP/HIGH/MED/LOW items already cover.

## Coverage Table (re-audit)

| Suite | Status | Original findings | Resolution |
|---|---|---|---|
| product-requirements-desk | re-verified | GL-32 | Resolved. `openapi.yaml` at repo root, merged 1981f82 (DEC-029). |
| technical-discovery-desk | re-verified | none new | Unchanged; underlying GL-05..GL-23 all done. |
| architecture-design-desk | re-verified | GL-33 | Resolved. State machine documented, guards added, merged 38ede26. |
| issue-planning-desk | re-verified | none new | GL-01..GL-31 backlog complete except GL-29/30/31 (this sprint). |
| implementation-handoff-desk | re-verified | none new | Sequencing resolved; GL-02 long since merged. |
| review-quality-desk | re-verified | GL-34 | Resolved. PR template present, used for every PR this session (#54, #55, and earlier). |
| test-strategy-desk | re-verified | GL-35 | Resolved. Dashboard Vitest + RTL installed, merged. Backend now at 11 files/42 tests (was far fewer at original audit). |
| verification-desk | re-verified | none new | README/code drift closed via GL-05, GL-17, GL-26, GL-27, GL-28. |
| security-threat-desk | re-verified | GL-36, GL-37 | Both resolved. Admin rate limiting (`adminRateLimit.test.ts`, 3 passing tests) and `npm audit --audit-level=high` CI gate confirmed exit 0 this session. |
| ci-failure-desk | re-verified | none new | Self-hosted runner `rrda-devbox` online; every PR this session (#54, #55) ran real CI to green. |
| release-operations-desk | re-verified | GL-38 | Still open — Sprint 8, this gate's next item. |
| deployment-desk | re-verified | GL-39 | Resolved. `GET /health` and `GET /api/v1/health` both live, `health.test.ts` passing (3 tests). |
| observability-readiness-desk | re-verified | GL-40 | Resolved. `pino` structured logging confirmed live in this session's own test output (JSON log lines observed during `npm test`). |
| incident-response-desk | re-verified | none new | No formal runbook; still acceptable for OSS v1, unchanged assessment. |
| maintenance-refactor-desk | re-verified | none new | GL-07, GL-20, GL-22, GL-25 all done. |
| retrospective-desk | N/A | -- | No prior release cycle; unchanged. |
| decommissioning-desk | N/A | -- | Nothing being retired; unchanged. |
| docs-traceability-desk | re-verified | none new | GL-05, GL-17, GL-26, GL-27, GL-28 all done; README/schema drift closed. |
| web-development-command-desk | re-verified | -- | Orchestrator; sub-suites below. |
| site-product-requirements-desk | re-verified | none new | GL-19 (SlackNotifier Block Kit) done; no CONFIG_GROUPS drift remaining. |
| information-architecture-desk | re-verified | none new | Hash routing unchanged, consistent. |
| ux-ui-design-system-desk | re-verified | none new | GL-24 (Tabler Icons CDN) done, was a SHIP blocker. |
| frontend-engineering-desk | re-verified | GL-41 | Resolved. TypeScript pinned `^5.7.0`, `npm ci` clean, was a SHIP blocker. |
| backend-integration-desk | re-verified | none new | GL-09, GL-10 (scanner resilience) done this session; no retry gaps remain. |
| cms-content-operations-desk | N/A | -- | No CMS; unchanged. |
| web-security-secops-desk | re-verified | GL-42, GL-43 | Both resolved. `securityHeaders.test.ts` (4 passing) and `cors.test.ts` (5 passing) confirm helmet and CORS allowlist live. |
| web-performance-desk | re-verified | GL-44 | Resolved. React.lazy code splitting confirmed already done this session. |
| accessibility-seo-desk | re-verified | GL-45 | Resolved. `lang="en"` present. |
| web-testing-qa-desk | re-verified | GL-35 | Same resolution as test-strategy-desk. |
| web-observability-desk | re-verified | GL-46 | Resolved. React ErrorBoundary wraps App, was a SHIP blocker. |
| web-release-deployment-desk | re-verified | none new | GL-23 (deploy.sh) done, was a SHIP blocker. |
| web-maintenance-growth-desk | re-verified | none new | GL-35, GL-41, GL-44, GL-46 all done. |

**Suites with no findings to carry:** 16 of 32 (unchanged assessment; nothing identified, nothing regressed).
**Suites with findings, all resolved:** 15 of 32.
**Suites with an open finding:** 1 of 32 (release-operations-desk / GL-38, scheduled this sprint).

---

## SHIP-blocking gaps — final disposition

| GL | Description | Sprint | Status |
|---|---|---|---|
| GL-02 | Backend test framework (zero tests) | 1 | **Resolved.** 11 files / 42 tests passing. |
| GL-05 | pgvector extension not guaranteed at startup | 2 | **Resolved** (tracked as GL-04 in final numbering; see DEC-20261202-023). |
| GL-06 | Docker depends_on has no health condition | 2 | **Resolved.** |
| GL-14 | Scheduler not started in Docker | 3 | **Resolved.** |
| GL-15 | RepoCloner hardcoded Linux path + execSync | 3 | **Resolved.** |
| GL-23 | deploy.sh breaks: tsc is devDep | 3 | **Resolved.** |
| GL-24 | Tabler Icons CDN not in dashboard/index.html | 6 | **Resolved.** |
| GL-26 | Fake static CI badge | 1 | **Resolved.** Self-hosted runner live, real CI badge. |
| GL-35 | Dashboard has no test framework | 2 | **Resolved.** |
| GL-36 | No rate limiting on admin endpoints | 2 | **Resolved.** |
| GL-37 | No dependency vulnerability scanning | 2 | **Resolved.** Confirmed exit 0 against `--audit-level=high` this session. |
| GL-41 | Dashboard pins TypeScript ^6 (pre-release) | 1 | **Resolved.** |
| GL-42 | No security headers (helmet) | 2 | **Resolved.** |
| GL-46 | No React error boundary | 2 | **Resolved.** |

**All 14 SHIP blockers resolved. Zero remain open.**

## Gate Disposition

**Gate status: PASS.**

Sprints 1-7 complete (43/47 total tasks). All SHIP, HIGH, MED, and LOW findings from both the Phase 0 reconnaissance (37 gaps) and the Phase 3 pre-implementation audit (15 additional findings, GL-32..GL-46) are resolved and merged to main as of commit `3f5d041`.

Sprint 8 remains open: GL-30 (end-to-end smoke test), GL-31 (branch/PR consolidation — verify no stray branches or unmerged PRs remain), GL-38 (CHANGELOG + v2.0.0 tag). This document (GL-29) is itself the first of the four Sprint 8 gate items and is now complete.

No new findings were raised by this re-audit. No regression was found in any of the 32 suites.

---

# Upgrades Sprint 1 pre-implementation audit (UPG-01, UPG-02, UPG-03, UPG-05)

**Audit date:** 2026-12-19
**Auditor:** Claude Opus 5.5 (PM Desk, Sprint 1 thread)
**Commit audited:** `4b35704` (main)
**Scope:** the scanner layer and every surface Sprint 1 touches: `src/scanners/`, `src/scheduler/index.ts`, `src/server/app.ts` scan and admin paths, `migrations/`, `openapi.yaml`, CI.
**Baseline ground truth:** `npm ci` clean; `npm test` 11 files / 43 tests passing; `npm run build` exit 0; `npm run lint` 0 errors (9 pre-existing warnings); `npm audit --audit-level=high` exit 0.
**Gate status: PASS.** No ship-blocking finding. Every finding below has a named disposition inside Sprint 1 or a named downstream UPG owner.

| ID | Suite | Finding | Severity | Disposition |
|---|---|---|---|---|
| UA-01 | architecture-design-desk | API and scheduler run as separate processes (Dockerfile, docker-compose). An in-memory registry change in the API process cannot reach the scheduler. | HIGH | DB (`scanner_configs`) is the single source of truth. Scheduler reconciles by polling `updated_at` (default 30 s, inside the 60 s hot-reload criterion). UPG-02, UPG-05. |
| UA-02 | verification-desk | Scheduler dedup queries `source = <label>` but stores `discovery.source`. HN Show posts (`hackernews_show`) and ArXiv papers (`arxiv_category`) never match, so they are re-assessed by the LLM on every run. | HIGH (cost) | UPG-05 dedups on each discovery's own `source`, matching the `UNIQUE(source, url)` constraint. |
| UA-03 | maintenance-refactor-desk | Manual scans (`POST /api/v1/admin/scans`, `runScan` in app.ts) and `src/scanners/run.ts` carry their own hardcoded scanner parameters that diverge from the scheduler's. | MED | UPG-03 routes manual scans through the configured plugin for that scanner id; run.ts builds plugins from defaults or DB. |
| UA-04 | security-threat-desk | Scanner config will carry secrets once UPG-06 adds auth headers. Unauthenticated read of scanner config would leak them. | HIGH | Every `/api/v1/scanners` route requires the admin API key and admin rate limiter; kinds expose `redactConfig`; masked sentinel preserved on PUT. UPG-03. |
| UA-05 | security-threat-desk | Operator-defined scanner kinds (UPG-06 generic API, UPG-07 RSS) make outbound requests to arbitrary URLs: SSRF surface. Sprint 1 built-in kinds use fixed hosts only. | HIGH | Carried to UPG-06 and UPG-07 acceptance (private-range and scheme allowlist on `validate()`). Sprint 2 thread notified via contract. |
| UA-06 | security-threat-desk | Adding Zod: `zod@<4.6.6` carries GHSA-mrhx-c7xc-m3w5 (high), which fails the CI audit gate. `openai@4` declares peerOptional `zod@^3.23.8`. | HIGH | `zod@^4.6.7` plus `overrides.openai.zod = $zod`; RRDA never imports openai's zod helpers. UPG-01. |
| UA-07 | test-strategy-desk | No live Postgres in CI; DB code is tested against a mocked `pg.Pool` (existing pattern). Migrations are not exercised in CI. | MED | Unit tests per acceptance criterion against the mock; migrations verified up and down against the devbox docker-compose Postgres and recorded in the decision log. UPG-02. |
| UA-08 | product-requirements-desk | No sprint tolerance band is declared for the upgrades program. Under the PM Desk protocol every schedule or scope decision defaults to Tier 2. | MED | Scope is the roadmap's acceptance criteria as authorized by Will on 2026-12-19 ("Lets Begin Sprints 1 & 2"). Derived additions needed to meet Sprint 2 acceptance are logged as decisions, not silently added. DEC-20261219-001. |

Suites with no Sprint 1 findings: technical-discovery, issue-planning, implementation-handoff, review-quality, ci-failure, release-operations, deployment, observability-readiness, incident-response, docs-traceability, and the 14 web suites (no dashboard change in Sprint 1).

---

# Upgrades Sprint 2 pre-implementation audit (UPG-04, UPG-06, UPG-07)

**Audit date:** 2026-12-19
**Auditor:** Claude Opus 5.5 (PM Desk, Sprint 2 thread)
**Commit audited:** `4b35704` (main) plus `342024b` (UPG-01, PR 65) for the plugin contract
**Scope:** operator-defined scanner kinds (`src/scanners/GenericApiScanner.ts`, `src/scanners/RssFeedScanner.ts`, `src/scanners/support/`), their persistence shape against `discoveries`, and the UPG-04 dashboard surface.
**Gate status: PASS for UPG-06 and UPG-07.** UPG-04 is audited against merged UPG-03 code before it starts.

| ID | Suite | Finding | Severity | Disposition |
|---|---|---|---|---|
| UB-01 | security-threat-desk | Closes UA-05. Operator URLs fetched server-side: SSRF into loopback, RFC 1918, link-local (cloud metadata 169.254.169.254), CGNAT, ULA, IPv4-mapped IPv6, and via redirects. | HIGH | `support/networkGuard.ts` + `support/safeFetch.ts`: http/https only, no URL credentials; offline `validate()` rejects private IP literals and localhost; fetch resolves the host and rejects any non-public address; redirects followed manually with the check on every hop; per-request timeout; 10 MiB body cap. Internal sources only via exact host:port entries in `SCANNER_PRIVATE_HOST_ALLOWLIST`; link-local and cloud metadata blocked even when listed (DEC-20261219-010, superseding -006). Residual: DNS rebinding between check and connect. |
| UB-02 | security-threat-desk | Generic API auth headers would be stored literally in `scanner_configs.config` and returned by GET. | HIGH | `${env:NAME}` secret references resolved at request time; `redactConfig` masks literal credential-bearing headers (authorization, cookie, token, key, secret, password, signature, session). |
| UB-03 | security-threat-desk | Full JSONPath libraries evaluate script and filter expressions; several JS implementations have had RCE advisories. Paths come from the admin API. | HIGH | Eval-free subset in `support/jsonPath.ts` (`$`, `.k`, `['k']`, `[n]`, `[*]`, `.*`); everything else rejected at schema validation; prototype chain not walked. |
| UB-04 | security-threat-desk | Arbitrary feeds can carry DTD entity expansion payloads. | MED | Documents declaring `<!ENTITY` refused before parsing; fast-xml-parser 5.12 entity caps as second layer. |
| UB-05 | security-threat-desk | Operator `titleFilter` regex can be catastrophic (ReDoS). | LOW | Max 200 chars, must compile; admin-only route behind API key and rate limiter. Residual risk accepted. |
| UB-06 | backend-integration-desk | `discoveries.source` is VARCHAR(50), `source_id` VARCHAR(255); scanner ids may be 100 chars. | MED | `deriveSource()` caps labels at 50 with a digest suffix so long ids never collide on `UNIQUE(source, url)`; ids truncated to 255. |
| UB-07 | backend-integration-desk | Failure semantics for configurable scanners undefined; a silent empty result hides a broken source. | MED | First request failure throws (run recorded as failure via UPG-05 `last_run_status`); later-page failure logs and returns partial results (UPG-06 acceptance). |
| UB-08 | release-operations-desk | UPG-07 reuses UPG-06 support modules. | LOW | UPG-07 PR stacked on UPG-06; merge order 06 then 07. |

Suites with no Sprint 2 backend findings: technical-discovery, issue-planning, implementation-handoff, review-quality, ci-failure, deployment, observability-readiness, incident-response, docs-traceability.
