<div align="center">

![](.github/rrda-banner-2.png)

</div>

<div align="center">

[![CI](https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/actions/workflows/ci.yml/badge.svg)](https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-20%2B-brightgreen.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg)](https://www.typescriptlang.org)
[![Docker](https://img.shields.io/badge/docker-compose-2496ed.svg)](docker-compose.yml)
[![LLM](https://img.shields.io/badge/LLM-OpenAI%20%7C%20BitNet-orange.svg)](#llm-configuration)
[![Sources](https://img.shields.io/badge/sources-GitHub%20%7C%20HN%20%7C%20ArXiv-red.svg)](#scanners)
[![Release](https://img.shields.io/github/v/tag/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis?label=release)](https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis/releases/tag/v2.0.0)

**Rapid Research Discovery Analysis** — autonomous competitive intelligence for engineering teams.

*Scan. Score. Synthesize. Ship.*

</div>

---

RRDA is a self-running intelligence pipeline that continuously collects public engineering signals from GitHub, Hacker News, and ArXiv, scores each signal with an LLM, deep-analyzes high-value repositories, and synthesizes emerging trends into novel product proposals every 20 minutes — all without human intervention.

It is not a news aggregator. It is an autonomous product manager that reads the internet so your team doesn't have to.

---

## Table of contents

- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Quickstart](#quickstart)
- [Dashboard](#dashboard)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [CLI reference](#cli-reference)
- [Scheduler internals](#scheduler-internals)
- [Security model](#security-model)
- [Project layout](#project-layout)
- [Deployment](#deployment)
- [Contributing](#contributing)
- [License](#license)

---

## How it works

RRDA runs three concurrent loops:

**1. Scan loop** — every configured scanner runs on its own cron schedule (GitHub, Hacker News and ArXiv are seeded, and you can add your own on the Scanners screen) and pull raw signals from public sources. Each signal passes through a domain relevance filter (whole-word match against about 90 keywords covering AI, devtools, infrastructure, enterprise) before any LLM call is made, whether the scan comes from the scheduler, the dashboard or the CLI. This keeps token costs near zero for off-topic noise.

**2. Assessment loop** — signals that pass the domain filter are sent to the LLM for scoring. Each discovery receives a threat score (0–10), an opportunity score (0–10), and an intelligence classification: `CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, or `NOISE`. HIGH and CRITICAL GitHub repositories are queued for deep analysis — the system clones the repo, counts lines of code by language, identifies architecture patterns and framework dependencies, and generates a competitive summary. The scheduler does this by itself every ten minutes, up to `DEEP_ANALYSIS_MAX_PER_RUN` repositories at a time (default 2) while `ENABLE_AUTO_ANALYSIS` is on (the default). A repository that fails three times, or failed in the last six hours, is skipped. It needs the worker image, which has git and a writable clones volume.

**3. Innovation loop** — every 20 minutes by default (`INNOVATION_CYCLE_MINUTES`, live) the Innovation Agent pulls recent HIGH, MEDIUM and CRITICAL discoveries and skips the cycle when fewer than three qualify. It clusters them by theme using a cheap model, then runs a high-temperature creative synthesis pass using a more capable model. The agent is explicitly instructed to find **gaps** — things that don't exist yet but should — rather than copying what it sees. Proposals are deduplicated using pgvector cosine similarity before storage, and every cycle is recorded with its outcome (proposed, too few signals, no concept, duplicate or failed). A new proposal is saved as `proposed` with the discoveries it was shown, and a Slack message announces it when a Slack webhook is configured. A person moves it through `in_review`, `accepted` and `archived` in the console or with `PATCH /api/v1/admin/proposals/:id`. When a proposal is accepted, the worker posts a notice to the configured chat channel and email within about five minutes.

---

## Architecture

```
┌────────────────────────────────────────────────────────┐
│                    InnovationScheduler                 │
│                                                        │
│  ┌──────────┐  ┌──────────┐  ┌────────┐               │
│  │  GitHub  │  │    HN    │  │ ArXiv  │               │
│  │  15 min  │  │   1 hr   │  │ daily  │               │
│  └────┬─────┘  └────┬─────┘  └───┬────┘               │
│       │             │            │                    │
│       └─────────────┴────────────┘                    │
│                         │                              │
│              Domain keyword filter                     │
│                         │                              │
│                  RDACore.assess()                      │
│          (threat score · opportunity score             │
│          intelligence level classification)            │
│                         │                              │
│              ┌──────────┴──────────┐                   │
│              │                     │                   │
│    discoveries table     DeepAnalysisPipeline          │
│                       (clone → LOC → arch → AI)        │
│                                    │                   │
│                          deep_analyses table           │
│                                                        │
│  ┌──────────────────────────────────────────────┐      │
│  │  InnovationAgent  (every 20 min)             │      │
│  │  1. Pull HIGH/CRITICAL discoveries           │      │
│  │  2. Cluster by theme (cheap model)           │      │
│  │  3. Synthesize novel proposal (high-temp)    │      │
│  │  4. Deduplicate via pgvector cosine sim      │      │
│  │  5. Store → Slack/email alert                │      │
│  └──────────────────────────────────────────────┘      │
└────────────────────────────────────────────────────────┘
                          │
              ┌───────────┴──────────┐
              │                      │
         REST API (4000)   React Dashboard (4173)
         Express + PG        Vite + React SPA
                            6-view sidebar nav
                            DB-backed config UI
```

**Key design decisions:**

- The domain filter runs before every LLM call. GitHub trending alone can surface hundreds of repositories per scan; without filtering, the LLM cost scales linearly with source volume. With filtering, off-topic results are dropped before any model call and cost nothing.
- The LLM abstraction layer supports both OpenAI and any local OpenAI-compatible server (BitNet, Ollama, etc.). High-volume clustering tasks can run on a free local model; creative synthesis uses a paid, more capable model. The mix is set per model slot on the console Settings screen.
- Job state is persisted in Postgres (`scan_jobs` table), not in memory, so job history survives restarts. Manual scans run inside the API process, so run one API instance: on startup any job still `queued` or `running` is marked `failed` as interrupted.
- The Innovation Agent's duplicate check uses pgvector cosine similarity on `text-embedding-3-small` embeddings. This replaces an earlier approach that appended all recent proposals into a context string — a pattern that would eventually blow the context window and cost significant tokens at scale.
- Runtime configuration is stored in Postgres (`config_overrides`, with every change appended to `config_audit`) and is edited on the console Settings screen. A saved value beats the environment, which beats the default. Secrets are encrypted at rest and never shown again. Most settings apply live; the screen says which ones need a restart. Scanner changes need no restart either.

---

## Quickstart

### Docker (recommended)

```bash
git clone https://github.com/MadewellRD/RRDA-Rapid-Research-Discovery-Analysis.git
cd RRDA-Rapid-Research-Discovery-Analysis

cp .env.example .env
# Edit .env — minimum required: OPENAI_API_KEY, GITHUB_TOKEN_1, API_KEY
docker compose up --build
```

| Service | URL |
|---|---|
| REST API | http://localhost:4000 |
| Dashboard | http://localhost:4173 |
| PostgreSQL | localhost:5432 |

The compose file defaults to `LLM_PROVIDER=bitnet` pointing at `host.docker.internal:8080`. Change it to `openai` in `docker-compose.yml` or override in `.env` if you're not running a local inference server.

### Native

Requires **Node 20+** and **PostgreSQL 16**.

```bash
cp .env.example .env
# Edit .env

npm ci
cd dashboard && npm ci && cd ..
npm run build

# Apply database migrations (authoritative schema source; see Schema migrations below)
npm run db:migrate
```

Start each process in a separate terminal (or use a process manager):

```bash
npm run dev:api         # REST API — http://localhost:4000
npm run dev:scheduler   # Background scanner + innovation agent
cd dashboard && npm run dev  # Vite dev server — http://localhost:4173
```

### Seed demo data

Populate the database with synthetic discoveries, proposals, and analyses without running live scans:

```bash
npm run seed:demo
```

---

## Dashboard

The dashboard is the RRDA console, a React single-page app served from port 4173. It reads the REST API directly. Reading needs no key; changing anything needs the admin key, which the console keeps in the tab's `sessionStorage` and sends only as the `x-api-key` header on admin calls.

### Screens

| Screen | Route | What it does |
|---|---|---|
| **Briefing** | `#/` | The home. System health in words, proposals waiting for a verdict with the evidence behind them, new CRITICAL and HIGH discoveries with the model's reasoning, what needs you, and the last 24 hours. Every part the system does not record yet is named on the page rather than shown as a number. |
| **Discoveries** | `#/discoveries` | The scored map, a what-changed view, and bulk archive by selecting an area. Mark a discovery for review or archive it. |
| **Search** | `#/search` | Find any stored discovery by words, level and source family, ordered by newest, threat or opportunity. |
| **Proposals** | `#/proposals` | Every Innovation Agent proposal by status, with its evidence. Keep for review, accept or reject, with a note, and read the verdict history. |
| **Deep reports** | `#/reports` | Repositories analysed in depth: architecture pattern, the model's competitive read, size and frameworks. |
| **Scanners** | `#/scanners` | Add, edit, enable, disable, schedule, test and delete scanners. A new scanner must pass a test of its exact configuration before it can be saved. |
| **Operations** | `#/operations` | Start a scan by hand, read recent scan jobs, and read the ledger of every mark, archive, verdict, setting change and agent cycle. |
| **Settings** | `#/settings` | Every setting in the registry, with where its value comes from. Edit it, clear it back to the environment value, read its history, and test each model slot. |

The old hashes (`#overview`, `#intelligence`, `#reports`, `#proposals`, `#operations`, `#config`) still open the screen that replaced them.

### Authenticating

Admin features need the `API_KEY` you set in `.env`. Without it the console still reads, and each control that needs the key is shown as unavailable with a line saying why. Set the key at the top right; it lasts for the browser tab.

### Settings screen

Settings are grouped by what they do. Model settings collapse to a one-line summary per slot, with a Test button that sends one tiny request to the model and reports whether it answered. A change is saved per key with `PATCH /api/v1/admin/settings`. Secrets are write-only: the screen shows whether one is set, never its value. A value controlled by the environment (`API_KEY`, `CORS_ORIGINS`, `SETTINGS_MASTER_KEY`, `ENABLE_SCHEDULER`) is shown read-only with the reason. The contract is in `docs/engineering-spec/settings-contract.md`.

---

## Configuration

### Environment variables

Copy `.env.example` to `.env`. The minimum viable set to get running:

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | **yes**\* | PostgreSQL connection string |
| `API_KEY` | **yes** | Secret key for all `/api/v1/admin/*` endpoints. Without this, admin routes return 503. |
| `OPENAI_API_KEY` | yes* | Used for discovery scoring, synthesis, and embeddings |
| `GITHUB_TOKEN_1` | recommended | GitHub PAT — unauthenticated API rate limits are extremely low (60 req/hr) |
| `GITHUB_TOKEN_2` | optional | Second token for round-robin rotation |
| `CORS_ORIGINS` | optional | Comma-separated allowlist of origins for the dashboard (default: `http://localhost:4173`). See the CORS section below. |
| `LLM_PROVIDER` | optional | `openai` (default) or `bitnet` |
| `BITNET_BASE_URL` | if bitnet | Base URL for a local OpenAI-compatible inference server |
| `SLACK_WEBHOOK_URL` | optional | Incoming webhook for CRITICAL alerts and proposal notifications |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASSWORD` | optional | Email alert delivery. See [SMTP configuration](#smtp-configuration) below for `SMTP_SECURE` and TLS behavior. |
| `ALERT_EMAIL` | optional | Recipient for email digests |

\* DATABASE_URL can be omitted if discrete PGHOST / PGPORT / PGUSER / PGPASSWORD / PGDATABASE vars are set instead -- pool.ts falls back to them when DATABASE_URL is unset. A single connection string is preferred; the discrete vars exist for environments (some managed-Postgres providers, some CI secret stores) that inject connection details piecemeal rather than as one URL.

Full variable reference with defaults is in [`.env.example`](.env.example).

### SMTP configuration

Email alerts (`EmailNotifier`) are only enabled when `SMTP_USER` and `SMTP_PASSWORD` are both set; otherwise the notifier logs a warning and every send is a no-op.

| Variable | Default | Description |
|---|---|---|
| `SMTP_HOST` | `smtp.example.com` | SMTP server hostname |
| `SMTP_PORT` | `587` | SMTP server port |
| `SMTP_USER` | — | SMTP auth username; also used as the envelope `from` address |
| `SMTP_PASSWORD` | — | SMTP auth password (use an app password for Gmail/Google Workspace, not the account password) |
| `SMTP_SECURE` | `false` | `true` for implicit TLS (typically port 465, connects over TLS immediately). `false` for STARTTLS (typically port 587, connects in plaintext then upgrades). |
| `EMAIL_FROM_NAME` | `RRDA Intelligence` | Display name on outbound alert emails |
| `ALERT_EMAIL` | `alerts@example.com` | Recipient for daily digest, weekly report, and critical alert emails |

When `SMTP_SECURE=false` and `SMTP_PORT=587`, the transporter forces `requireTLS: true`. This means the STARTTLS upgrade is mandatory: if the server doesn't support it, the connection fails closed rather than silently falling back to a plaintext channel with your SMTP credentials on it. If you're using a provider that only offers implicit TLS, set `SMTP_SECURE=true` and `SMTP_PORT=465` instead.

### LLM configuration

RRDA calls a model for five tasks, called slots: `scoring`, `clustering`, `synthesis` (the Innovation Agent's creative pass), `deep_analysis` and `embeddings`. With nothing set beyond the provider, every slot uses one endpoint, and the models are the ones below. In the Docker stack, `docker-compose.yml` forwards `LLM_PROVIDER`, `OPENAI_API_KEY`, `BITNET_BASE_URL`, `BITNET_MODEL`, `INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL` and `LLM_TIMEOUT_SECONDS` from `.env`; the named endpoints and slots below are set in the console settings screen, which stores them in the database.

- **Scoring and clustering**: `INNOVATION_MODEL` (default `gpt-4o-mini`; `BITNET_MODEL` when `LLM_PROVIDER=bitnet`). High-volume, cost-sensitive.
- **Synthesis and deep analysis**: `INNOVATION_CREATIVE_MODEL` (default `gpt-4o`; `BITNET_MODEL` in `bitnet` mode). Low-volume, quality-sensitive.
- **Embeddings**: `text-embedding-3-small`, 1536 dimensions.

To send different slots to different servers or models, define up to four named endpoints and point each slot at one by name. Everything below is edited in the console and is live, except the endpoint API keys, which are encrypted and apply on restart.

| Setting | Meaning |
|---|---|
| `LLM_ENDPOINT_n_NAME`, `_BASE_URL`, `_API_KEY`, `_CONCURRENCY` (n = 1 to 4) | One named server. The key is encrypted at rest and is sent to that server only. Concurrency is the most simultaneous calls to it across all slots; unset means 1 for a private or loopback address, 4 otherwise. The name `default` is reserved for the provider settings below. |
| `LLM_<SLOT>_ENDPOINT` | Endpoint name for that slot (`SCORING`, `CLUSTERING`, `SYNTHESIS`, `DEEP_ANALYSIS`, `EMBEDDINGS`). Unset inherits the scoring slot's endpoint. |
| `LLM_<SLOT>_MODEL` | Model name for that slot. |
| `LLM_<SLOT>_TIMEOUT_SECONDS` | Per-request timeout. Unset inherits the scoring slot, then `LLM_TIMEOUT_SECONDS`, then 1800. |

`POST /api/v1/admin/llm/slots/<slot>/test` sends one tiny request to what a slot is set to and tells you whether it answered, how long it took and, for embeddings, whether the model returns the 1536 dimensions proposals are stored with. A slot that names an endpoint that is not defined, or has no URL, fails with a message naming the setting; it never falls back to another server. `OPENAI_API_KEY` is used by the `default` endpoint only. A single local model serves one request at a time at concurrency 1, so deep analysis and scoring queue against each other; give deep analysis its own endpoint if you have a second server.

To use a local inference server instead of OpenAI, set `LLM_PROVIDER=bitnet` and point `BITNET_BASE_URL` at any OpenAI-compatible endpoint (BitNet, Ollama, LM Studio, etc.). Embeddings (`text-embedding-3-small`, 1536 dimensions) are requested from the same endpoint as chat. In `bitnet` mode that is your local server, and there is no fallback to OpenAI. If it does not serve that embedding model, the Innovation Agent degrades to a capped LLM string comparison against the 10 most recent proposals.

### DB-backed runtime config

Settings are edited on the console Settings screen or with `PATCH /api/v1/admin/settings`. A value saved there beats the environment, which beats the registry default, so an unchanged `.env` behaves as it always did until you save something. The old `config` table was renamed `config_legacy` and nothing reads it. Most settings apply live; each setting says whether it applies live or on restart.

---

## API reference

All endpoints return JSON. Admin endpoints require `x-api-key: <API_KEY>` or `Authorization: Bearer <API_KEY>`.

### Public endpoints

The full, machine-readable contract is `openapi.yaml` at the repository root. A running API serves it as Swagger UI at `/api/v1/docs`.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Configuration check: the database answers `SELECT 1`, and the LLM is reported `ready` when `LLM_PROVIDER=bitnet` or `OPENAI_API_KEY` is set. It does not contact the LLM server and says nothing about the scheduler process. |
| `GET` | `/api/v1/stats` | Counts by intelligence level, active jobs, last discovery timestamp |
| `GET` | `/api/v1/overview` | Console home aggregates: totals, window counts by level, status and source, a daily series, and the latest scan job per source. Query param: `days` |
| `GET` | `/api/v1/discoveries` | Paginated discovery list. Query params: `page`, `limit` (max 100), `level`, `source`, `query` (title/description search), `status`, `mark`, `sort` (`discovered_at`, `threat`, `opportunity`), `dir` |
| `GET` | `/api/v1/discoveries/plate` | Every scored discovery as one compact array per point, for the console map. Query params: `source`, `since`, `limit`, `includeArchived` |
| `GET` | `/api/v1/discoveries/:id` | Single discovery with attached deep analysis if available |
| `GET` | `/api/v1/reports/deep-analyses` | Most recent 20 deep analysis reports |
| `GET` | `/api/v1/proposals` | Innovation Agent proposals, newest first, with the discoveries each was based on. Query params: `status`, `order`, `limit` (1 to 100, default 20) |
| `GET` | `/api/v1/proposals/:id` | One proposal, the statuses it may move to now, and its recorded status history |
| `GET` | `/api/v1/sources` | Scanner health: one entry per configured scanner with its schedule, last run time and outcome, and total and recent (7-day) discovery counts |
| `GET` | `/api/v1/jobs` | Most recent 20 manual scan jobs. Query params: `source`, `status`, `limit`, `before` |
| `GET` | `/api/v1/jobs/:id` | One scan job |

### Admin endpoints

Require `x-api-key` header. Return `401` if the key is wrong, `503` if `API_KEY` env var is not set. Admin endpoints share a limit of 20 requests per minute per address.

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/v1/admin/scans` | Trigger a manual scan. Body: `{ "source": "<scanner id>" }`. Returns a job ID immediately; scan runs asynchronously. |
| `PATCH` | `/api/v1/admin/discoveries/:id/archive` | Archive one discovery. One-way and idempotent. |
| `POST` | `/api/v1/admin/discoveries/archive` | Archive up to 200 discoveries in one transaction. Body: `{ "ids": [...] }`. Ids already archived or missing are reported, not errors. |
| `PUT` | `/api/v1/admin/discoveries/:id/mark` | Mark a discovery for review, with a note, or clear the mark. Every change is recorded. |
| `PATCH` | `/api/v1/admin/proposals/:id` | Move a proposal through `proposed`, `in_review`, `accepted` and `archived`. A move outside that order is a `409` naming the allowed statuses. |
| `GET` | `/api/v1/admin/events` | One feed of marks, archives, proposal changes, setting changes and agent cycles, newest first. Query params: `type`, `before`, `limit` |
| `GET` | `/api/v1/admin/filter-drops` | Items the keyword filter dropped, one row per item with first and last dropped time and a count. Query params: `source`, `before`, `limit` |
| `GET` | `/api/v1/admin/settings` | Every setting with its effective value and where it came from. Secrets are never returned. |
| `PATCH` | `/api/v1/admin/settings` | Change settings. Body: flat `{ "KEY": value \| null }` object; `null` clears the saved value so the key falls back to the environment, then the default. Unknown or invalid keys reject the whole request with `422`. |
| `GET` | `/api/v1/admin/settings/history` | Append-only record of setting changes. Query params: `key`, `limit` |
| `POST` | `/api/v1/admin/llm/slots/:slot/test` | Send one tiny request to a model slot and report whether it answered. |
| `GET` | `/api/v1/admin/config` | Deprecated, use `/api/v1/admin/settings`. A read-only projection of the registry keys as the API process is running them, secrets masked as `••••••••`. Sends a `Deprecation` header. |
| `PATCH` | `/api/v1/admin/config` | Deprecated, use `PATCH /api/v1/admin/settings`. Same validation as settings: an unknown or invalid key rejects the whole request with `422`. Values equal to `••••••••` are skipped. Returns `{ ok, updated[], skipped[] }`. |

### Scanner management endpoints

Admin key required, same limit as the admin endpoints. Scanners are rows in `scanner_configs`; a change takes effect within the scheduler's config poll interval, with no restart.

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/v1/scanners` | List scanner configurations with schedule, enabled flag, last run and last health check |
| `GET` | `/api/v1/scanners/kinds` | The scanner kinds this build can run, each with a JSON Schema for its config |
| `POST` | `/api/v1/scanners` | Create a scanner. The config is validated against its kind and defaults are applied. |
| `GET` | `/api/v1/scanners/:id` | One scanner configuration |
| `PUT` | `/api/v1/scanners/:id` | Update a scanner (config, schedule, `enabled`) |
| `DELETE` | `/api/v1/scanners/:id` | Delete an operator-defined scanner. Built-in scanners cannot be deleted (`409`); disable them instead. |
| `POST` | `/api/v1/scanners/test` | Dry-run an unsaved config: health check and one scan pass, up to 5 raw results, nothing stored |
| `POST` | `/api/v1/scanners/:id/test` | Dry-run a saved scanner the same way |

### Example: trigger a GitHub scan

```bash
curl -X POST http://localhost:4000/api/v1/admin/scans \
  -H "Content-Type: application/json" \
  -H "x-api-key: your-api-key" \
  -d '{"source": "github"}'
```

### Example: update scanner settings

```bash
curl -X PATCH http://localhost:4000/api/v1/admin/config \
  -H "Content-Type: application/json" \
  -H "x-api-key: your-api-key" \
  -d '{
    "SCAN_REDDIT": "false",
    "GITHUB_SCAN_FREQUENCY": "30min",
    "INNOVATION_CYCLE_MINUTES": "30"
  }'
```

---

## CLI reference

All commands require `.env` to be present and `DATABASE_URL` to be set.

### Scanners

```bash
npm run scan:github    # GitHub trending + search
npm run scan:hn        # Hacker News front page + Show HN
npm run scan:arxiv     # cs.AI, cs.LG, cs.SE, cs.CL
npm run scan:all       # Every enabled scanner sequentially
```

### Deep analysis

```bash
npm run deep-analysis           # Analyze up to 10 unprocessed HIGH+ discoveries
npm run deep-analysis 25        # Analyze up to 25
npm run deep-analysis:id -- 42  # Analyze a specific discovery by database ID
```

Clones are written to `CLONES_DIRECTORY` (default `./clones`) and deleted after `CLONE_RETENTION_HOURS` (default 4).

### Alerts

```bash
npm run alerts:test      # Verify Slack and SMTP connectivity
npm run alerts:digest    # Send the daily digest immediately
npm run alerts:weekly    # Send the weekly report immediately
```

### Demo data

```bash
npm run seed:demo    # Seed the database with synthetic data for UI exploration
```

### In Docker

The stack has two images built from one Dockerfile. The API image is lean: no git, no clones directory. The scheduler and the `cli` service use the `worker` image, which adds git and a writable clones volume (`/app/clones`) and runs as the unprivileged `node` user. The CLI commands run compiled, as plain `node dist/...`, so nothing needs `tsx`. The `cli` service sits in the `tools` profile, so `docker compose up` does not start it. It gets the scheduler's environment.

```bash
docker compose run --rm cli dist/scanners/run.js all                  # scan:all
docker compose run --rm cli dist/scanners/run.js github               # scan:github (any scanner id)
docker compose run --rm cli dist/scripts/run-deep-analysis.js 10      # deep-analysis, up to 10
docker compose run --rm cli dist/scripts/run-deep-analysis.js --id 42 # deep-analysis:id
docker compose run --rm cli dist/scripts/test-alerts.js               # alerts:test
docker compose run --rm cli dist/scripts/send-digest.js               # alerts:digest
docker compose run --rm cli dist/scripts/send-weekly-report.js        # alerts:weekly
docker compose run --rm cli dist/scripts/seed-demo.js                 # seed:demo
```

`scripts/docker-smoke.sh` builds both images and checks the above: no git in the API image, git and a writable clones directory in the worker image, the compiled scripts start under `node`, and a real shallow clone works. Run it with the "Docker smoke" workflow or directly. A clone is never executed: deep analysis only reads files and counts lines.

---

## Scheduler internals

The `InnovationScheduler` (`src/scheduler/InnovationScheduler.ts`, started by `src/scheduler/index.ts`) owns all background cron jobs. It runs as a separate process from the API.

**Scanners are configuration, not code.** The scanner set, each scanner's parameters, its cron schedule and its enabled flag live in the `scanner_configs` table (seeded with GitHub, Hacker News, ArXiv and a retired Reddit row, see below) and are managed through `/api/v1/scanners` (admin key required). The scheduler polls `scanner_configs` every `SCANNER_CONFIG_POLL_MS` (default 30 s, max 60 s) and creates, replaces or destroys each scanner's cron task as rows are added, changed, disabled or deleted, with no restart. A row whose config no longer validates is unscheduled and logged rather than run on stale settings.

Each scanner has its own overlap guard keyed by its id: if a scan is still in progress when its next cron fires, the new run is skipped rather than queued. Every run records `last_run_at`, `last_run_status`, `last_run_error` and a derived health status on its row, which `GET /api/v1/scanners` reports. On SIGINT/SIGTERM the scheduler stops polling, destroys every cron task and waits up to `SCHEDULER_SHUTDOWN_GRACE_MS` (default 30 s) for in-flight scans before closing the database pool.

| Job | Default schedule | Timezone | Source |
|---|---|---|---|
| GitHub scan | Every 15 minutes | PT | `scanner_configs` row `github` |
| HackerNews scan | Every hour | PT | `scanner_configs` row `hackernews` |
| ArXiv scan | Daily at midnight | PT | `scanner_configs` row `arxiv` |
| Innovation Agent | Every 20 minutes | PT | fixed |
| Daily digest | 8 AM daily | PT | fixed |
| Weekly report | 9 AM every Monday | PT | fixed |

**Retired source: Reddit.** The Reddit scanner is disabled and no longer part of the pipeline. Reddit ended self-service API keys on 11 November 2025, stopped accepting new public API access requests on 31 October 2026, requires apps to register by 12 January 2027 and ends the public API in March 2027, with AI/ML use needing explicit permission. The unauthenticated JSON endpoint the scanner used returns HTTP 403. The `reddit` row stays in `scanner_configs` with `enabled = false`, the scanner code is kept, and discoveries already collected from Reddit are untouched, so the retirement is reversible: enabling the row from the Scanners tab turns it back on, and rolling back migration `1796320000000_retire-reddit-scanner` does the same. Sources for the dates are in the project's G-18 findings and are secondary reports of Reddit's announcements.

The older `SCAN_*` and `*_SCAN_FREQUENCY` keys in the `config` table are not read by the scheduler; `scanner_configs` is the only source of scanner configuration.

**Domain filter** — before any LLM call, each discovery's title and description are checked, by whole word, against about 90 domain keywords across five categories: AI/ML, devtools, cloud infrastructure, enterprise software, and the development ecosystem. Discoveries that don't match any keyword are skipped and recorded in the filter-drop log (`scan_filter_drops`, one row per distinct item with a repeat count), which the console briefing summarises, so you can audit what the filter ignored. This is the primary cost control mechanism.

---

## Security model

### Admin API key

All `/api/v1/admin/*` endpoints require an `x-api-key` header matching the `API_KEY` environment variable. If `API_KEY` is not set, these endpoints return `503 Service Unavailable` rather than open access. Set a strong random value — 32+ hex characters is recommended.

```bash
# Generate a key
openssl rand -hex 32
```

### CORS

The API's CORS policy is an explicit allowlist read from the comma-separated `CORS_ORIGINS` environment variable (default: `http://localhost:4173` outside production; in production, an unset `CORS_ORIGINS` leaves the allowlist empty, rejecting all cross-origin requests rather than falling back to anything permissive). Each request's `Origin` header is checked against this list — the server will reject cross-origin requests from unlisted origins.

### SQL injection

All database queries use parameterized `$1, $2, ...` placeholders throughout. No string interpolation is used in query construction.

### Secret masking

Config values marked `secret: true` in the `config` table (API keys, tokens, SMTP passwords, webhooks) are returned as `••••••••` by `GET /api/v1/admin/config`. The plain value is only returned when `?reveal=1` is explicitly passed — still behind the admin auth gate.

### pgvector duplicate detection

The Innovation Agent generates an embedding for each proposal before storing it and checks cosine similarity against all previous proposals. This prevents the earlier approach of appending an unbounded list of proposals into the LLM context — a pattern that would eventually expose all past proposal data to the model in a single call.

### Session key handling

The dashboard stores the admin API key in `sessionStorage` — not `localStorage`. It is cleared when the browser tab is closed and is never written to any server-side storage or included in URLs.

---

## Project layout

```
src/
  agents/
    InnovationAgent.ts       Trend clustering, creative synthesis, pgvector dedup
  analyzers/
    DeepAnalysisPipeline.ts  Clone → LOC count → architecture extract → AI summary
    ArchitectureExtractor.ts File-tree pattern recognition
    CodeAnalyzer.ts          Language and dependency analysis
    CompetitiveReport.ts     AI-generated competitive summary
    RepoCloner.ts            Git clone with size guard and retention cleanup
  config/
    registry.ts              The closed list of settings: key, default, secret, how it applies, who reads it
  core/
    RDACore.ts               LLM assessment, scoring, discovery persistence
  database/
    pool.ts                  Shared PG connection pool
    schema.sql               Historical schema reference (superseded by migrations/ -- GL-12)
  llm/
    client.ts                LLM client factory — OpenAI or local BitNet
  notifiers/
    AlertOrchestrator.ts     CRITICAL alert routing, digest and weekly report logic
    SlackNotifier.ts         Slack incoming webhook
    EmailNotifier.ts         Nodemailer SMTP
    ReportGenerator.ts       Markdown report builder
  scanners/
    GitHubScanner.ts         Trending repos + keyword search via Octokit
    HackerNewsScanner.ts     Front page + Show HN via Algolia API
    RedditScanner.ts         Retired source, kept so the disabled row still validates
    ArxivScanner.ts          Category feeds via ArXiv Atom API
    run.ts                   CLI runner for manual scans
  scheduler/
    index.ts                 InnovationScheduler — all cron jobs and domain filter
  scripts/
    seed-demo.ts             Demo data seeder
    run-deep-analysis.ts     CLI for on-demand deep analysis
    test-alerts.ts           Slack or Teams + email connectivity tester
    send-digest.ts           Send the daily digest now
    send-weekly-report.ts    Send the weekly report now
  server/
    app.ts                   Express app — all routes, admin middleware, deprecated config endpoints
    index.ts                 HTTP server entrypoint
  types/
    index.ts                 Shared TypeScript interfaces

migrations/
  *.cjs                      node-pg-migrate migration files -- authoritative schema source

dashboard/
  src/
    console/                 The console: screens/, app/ (shell, hash routes), api/ (typed client), plate/, settings/, scanners/, ops/, search/, reports/, tokens.css, console.css
    scanners/                Scanner API client and the schema-driven config form
    main.tsx                 React entrypoint
  index.html
  vite.config.ts
  package.json

scripts/
  deploy.sh                  Reference systemd deploy script
  docker-smoke.sh            Builds the api and worker images and checks them (G-09)

.env.example                 All environment variables with defaults and descriptions
docker-compose.yml           Three-service stack: postgres, api, web
Dockerfile                   Multi-stage build for the API
```

---

## Deployment

### Docker

The compose stack is self-contained. For production:

1. Set all required environment variables in `.env` or your secrets manager.
2. Set `CORS_ORIGINS` to your actual dashboard domain(s), comma-separated if more than one.
3. Set `NODE_ENV=production`.
4. Replace the default Postgres credentials in `docker-compose.yml` with strong values.
5. Mount a volume for `CLONES_DIRECTORY` if you want clone storage to survive container restarts.

```bash
docker compose up -d
```

### Systemd (native)

A reference deploy script is at [`scripts/deploy.sh`](scripts/deploy.sh). It expects a Node 20 system install and a running PostgreSQL instance. Set `DEPLOY_DIR` to your checkout path before running.

Two systemd services run RRDA: `rrda` (the API) and `rrda-scheduler` (scans, the innovation agent and alerts). Reference unit files are in [`scripts/systemd/`](scripts/systemd/); copy them to `/etc/systemd/system/` and set `User` and `WorkingDirectory` to your checkout. The deploy script pulls, installs, builds, applies pending database migrations (reading `DATABASE_URL` from `.env`), restarts `rrda` and `rrda-scheduler` (and `rrda-dashboard` if that unit is installed), health-checks them, and rolls the code back if a service does not come up. A scheduler started with `ENABLE_SCHEDULER=false` exits cleanly by design and counts as healthy. Migrations are not rolled back.

### Schema migrations

Schema changes are managed with [node-pg-migrate](https://github.com/salsita/node-pg-migrate). Migration files in `migrations/` are the authority over schema state; `src/database/schema.sql` is kept only as a historical reference for the pre-migration schema and is not updated going forward.

```bash
npm run db:migrate         # apply all pending migrations
npm run db:migrate:down    # roll back the most recent migration
npm run db:migrate:create <name>  # scaffold a new migration file
```

`db:migrate` reads the connection string from `DATABASE_URL` (or the discrete `PG*` vars, same as the app itself). The initial migration mirrors the historical `schema.sql` verbatim, so an existing installation migrating onto this tooling for the first time can mark that migration as already applied rather than re-running it — see node-pg-migrate's docs on seeding the `pgmigrations` table manually if you are migrating an already-provisioned database.

New schema changes from this point forward go in a new migration file (`npm run db:migrate:create <name>`), never as an edit to `schema.sql`.

### pgvector

Vector-based duplicate detection in the Innovation Agent is set up automatically by the migrations, no manual steps required. `1796187299000_enable-pgvector.cjs` enables the pgvector extension before `concept_embedding vector(1536)` is created, and `1796270000000_enable-pgvector-index.cjs` builds an HNSW index on that column afterward (GL-04).

HNSW, not IVFFlat. IVFFlat trains its cluster lists once, at `CREATE INDEX` time; building it against an empty table, which is what a fresh migration run always does, produces degenerate lists that silently return zero rows for queries that should match, even once real proposals exist, until the index is manually rebuilt. HNSW has no training phase, so it carries no such empty-table failure mode. This was verified directly against a seeded row before HNSW replaced IVFFlat here: the IVFFlat index returned zero matches where a forced sequential scan returned the correct one.

If the embeddings API is unavailable for any reason (for example, running in `bitnet` mode with no OpenAI key and no local embeddings endpoint), the system falls back to an LLM-based duplicate check against the 10 most recent proposals. The behavior is functionally equivalent at low proposal volumes.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Bug reports and pull requests are welcome.

Before opening a PR, run:

```bash
npm run build        # TypeScript compile check
npx tsc --noEmit     # Type check without output
cd dashboard && npm run build  # Dashboard build check
```

CI runs both checks on every push to `main` and `develop`.

---

## License

Apache-2.0 — see [LICENSE](LICENSE).
