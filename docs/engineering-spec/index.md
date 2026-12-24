# RRDA Engineering Spec

**Project:** RRDA (Rapid Research Discovery Analysis)  
**Repo:** https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis  
**Branch:** main  
**HEAD at spec time:** a680687  
**Remote ahead by:** local is ahead of origin/main (660f855); unpushed commits exist  
**Spec date:** 2026-11-26  
**Sprints:** 8  
**Timeline:** 3-4 days continuous  

## Spec directory

| File | Contents |
|---|---|
| index.md | This file. Overview, variable registry, file map. |
| gaps.md | Full gap inventory (37 items), severity, assigned GL id. |
| roadmap.md | GL-01..GL-nn backlog with acceptance gates, dependencies, sprint assignment. |
| tracker.json | Machine-readable tracker per tracker-contract schema. |

## Variable registry

| Variable | Value |
|---|---|
| PROJECT | RRDA |
| REPO | D:\projects\RRDA-Rapid-Research-Discovery-Analysis |
| GITHUB_REMOTE | https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis |
| SPRINTS | 8 |
| TIMELINE | 3-4 days continuous |
| SPEC_DIR | docs/engineering-spec |
| TRACKER | RRDA-golive-tracker |

## Phase 0 git state

- Branch: main (tracking origin/main)
- Working tree: clean, zero uncommitted changes
- Local commits not yet pushed: a680687, bad5650, 27654ab, 522669a, c8cdada, 660f855, 1b51dea, 259b655, 38fed6d, 61f0fd7 (all 10 known commits; origin/main is at 660f855, local is ahead)
- Open PRs: none
- Action required before new branches: push main to origin first (GL-01)

## Architecture summary (from recon)

TypeScript/Node.js ESM monorepo, v2.0.0.

**Backend (src/):** Express v5 REST API + pg singleton pool + OpenAI SDK + node-cron scheduler. Four scanners (GitHub, HN, Reddit, ArXiv). InnovationAgent with pgvector clustering. DeepAnalysis pipeline (clone, LOC, arch extract, AI report). Slack + Email notifiers via AlertOrchestrator. LLM client factory (OpenAI/BitNet).

**Frontend (dashboard/):** React 19 / Vite 8 SPA. Hash router. sessionStorage auth. 6 views. Separate build target.

**Infra:** docker-compose (3 services), Dockerfile (single-stage, root user), deploy.sh (systemd, bare-metal).

**DB:** PostgreSQL + pgvector. 10 tables at the initial schema (9 after the `opportunities` drop; later migrations added more). 28 config seeds. No migration tooling.

**Reserved tables (G-26, DEC-20261224-006):** `correlations` and `metrics` exist in the schema but no code reads or writes them. `correlations` is reserved for UPG-17. `metrics` was a candidate home for G-07 counters, which went to `scan_filter_drops` instead, so it stays reserved. `opportunities` was dropped by migration `1796340000000` (it had no reader or writer); a future opportunities feature gets a purpose-built table. Do not build on a reserved table without a record that gives it a reader and a writer.

## SDLC audit gate (Phase 3)

Phase 3 must complete with zero ship-blocking failures before any GL task may merge to main. The audit runs against sdlc-command-desk covering all 18 core suites + 14 web suites (32 total). Results are recorded in docs/engineering-spec/audit-results.md.

## Discovery status state machine (GL-33)

`discoveries.status` previously had no enforced state machine: the column defaulted to `'discovered'` and no code path ever wrote to it (see decision log DEC-20261202-016). GL-33 made the states real:

```text
  (row inserted)
        |
        v
   [ discovered ]  -- transient only; never observed in a stored row today,
        |             because RDACore.storeDiscovery() always runs after
        |             assessIntelligence() and writes the next state directly
        v
    [ analyzed ]  <--- written by RDACore.storeDiscovery()
        |              re-scans (ON CONFLICT) keep writing 'analyzed' here
        v
   [ archived ]   <--- written by PATCH /api/v1/admin/discoveries/:id/archive
                       terminal and one-way: a re-scan of an archived
                       discovery (ON CONFLICT) does NOT revive it to
                       'analyzed' -- see RDACore.storeDiscovery()'s CASE.
```

- Enforced at the database level by `migrations/1796260000000_discovery-status-constraint.cjs` (`CHECK (status IN ('discovered', 'analyzed', 'archived'))`).
- Typed in code as `DiscoveryStatus` / `DISCOVERY_STATUSES` in `src/types/index.ts`.
- `ReportGenerator.getCriticalDiscoveries()` filters `status != 'archived'` so an archived critical discovery stops reappearing in the daily critical-alert sweep. This supersedes GL-22's removal of the (at-the-time dead) status filter -- see decision log DEC-20261202-018, which supersedes DEC-20261202-016.
- The separate `discoveries.archived` boolean column predates this state machine and is not read or written anywhere in the codebase. It is left in place (dropping a column is a destructive migration outside GL-33's scope) but is dead; `status` is the single source of truth for discovery lifecycle state going forward.
