# RRDA Upgrades Roadmap

**Sprints:** 12 | **Timeline:** 8-12 weeks continuous  
**Branch convention:** `upg/{id}-{slug}` (e.g. `upg/upg-01-scanner-plugin-arch`)  
**PR rule:** one PR per UPG id; no direct commits to main  
**Prerequisite:** Go-live roadmap (GL-01 through GL-31) must be complete before any UPG work begins  
**Gate:** Each sprint pair has a validation gate before the next pair starts  

---

## Sprint 1 -- Scanner plugin foundation (week 1, first half)

### UPG-01: Scanner plugin interface and registry

**Gaps:** hardcoded scanner imports in scheduler/index.ts; no plugin contract; no dynamic registration  
**Acceptance:**
- `src/scanners/ScannerPlugin.ts` defines the `ScannerPlugin` interface: `id`, `name`, `type` (`'rss' | 'api' | 'scraper' | 'webhook' | 'custom'`), `enabled`, `schedule` (cron), `config` (Record<string, unknown>), `scan(): Promise<Discovery[]>`, `validate(): Promise<boolean>`, `healthCheck(): Promise<HealthStatus>`
- `src/scanners/ScannerRegistry.ts` implements registry: `register()`, `unregister()`, `get()`, `list()`, `listEnabled()`
- Existing four scanners (GitHub, HN, Reddit, ArXiv) refactored to implement `ScannerPlugin`
- All four pass their existing test suites after refactor
- `npm run build` exits 0

**Dependencies:** GL-31 (go-live complete)  
**Branch:** `upg/upg-01-scanner-plugin-arch`  
**Sprint:** 1

---

### UPG-02: Scanner configuration persistence (DB-backed)

**Gaps:** scanner configs hardcoded in scheduler/index.ts; no runtime configurability  
**Acceptance:**
- New migration adds `scanner_configs` table: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `scanner_id VARCHAR(100) UNIQUE NOT NULL`, `scanner_type VARCHAR(50) NOT NULL`, `display_name VARCHAR(200) NOT NULL`, `enabled BOOLEAN DEFAULT true`, `schedule VARCHAR(100) NOT NULL` (cron), `config JSONB NOT NULL DEFAULT '{}'`, `created_at TIMESTAMPTZ DEFAULT NOW()`, `updated_at TIMESTAMPTZ DEFAULT NOW()`
- Seed migration populates rows for the four built-in scanners with their current hardcoded configs
- `ScannerRegistry` loads config from DB on startup and watches for changes
- Existing hardcoded scanner configs in `scheduler/index.ts` removed; all config sourced from DB
- Dashboard settings page can read scanner configs via API

**Dependencies:** UPG-01  
**Branch:** `upg/upg-02-scanner-config-db`  
**Sprint:** 1

---

### UPG-03: Scanner CRUD API endpoints

**Gaps:** no API surface for scanner management  
**Acceptance:**
- `GET /api/v1/scanners` -- list all scanner configs (id, name, type, enabled, schedule, health status)
- `GET /api/v1/scanners/:id` -- single scanner detail including full config
- `POST /api/v1/scanners` -- create new scanner instance (validates config before saving)
- `PUT /api/v1/scanners/:id` -- update scanner config (validates, applies without restart)
- `DELETE /api/v1/scanners/:id` -- remove scanner (built-in scanners can be disabled but not deleted)
- `POST /api/v1/scanners/:id/test` -- dry-run scan returning up to 5 results for validation
- All endpoints behind admin rate limiter
- Request validation with Zod schemas
- OpenAPI annotations on each route

**Dependencies:** UPG-02  
**Branch:** `upg/upg-03-scanner-api`  
**Sprint:** 1

---

### UPG-05: Dynamic scheduler integration

**Gaps:** InnovationScheduler hardcodes four scanner imports and static cron intervals  
**Acceptance:**
- `InnovationScheduler` refactored to load scanner list from `ScannerRegistry` instead of hardcoded imports
- Creates/destroys cron tasks dynamically when scanners are added/removed/updated
- Applies per-scanner cron schedule from DB config
- Respects `enabled` flag (disabled scanners get no cron task)
- Hot-reload: config changes via API take effect within 60 seconds without process restart
- Mutex (`running` Set) works correctly with dynamic scanner IDs
- Graceful shutdown stops all dynamic cron tasks
- Log output identifies each scanner by its registered ID

**Dependencies:** UPG-02  
**Branch:** `upg/upg-05-dynamic-scheduler`  
**Sprint:** 1

---

## Sprint 2 -- Scanner types and dashboard UI (week 1, second half)

### UPG-04: Dashboard scanner management UI

**Gaps:** no UI for scanner configuration; operators must edit code to change scanner behavior  
**Acceptance:**
- New "Scanners" tab in dashboard settings
- Lists all scanners with name, type, status (enabled/disabled), schedule, last run time, health indicator
- Add Scanner form: select type, fill config fields (dynamic per type), set schedule, test before save
- Edit inline: toggle enabled, change schedule, update config
- Delete with confirmation (built-ins show "disable" instead)
- Test button runs dry-run and shows sample results
- Responsive layout consistent with existing dashboard

**Dependencies:** UPG-03  
**Branch:** `upg/upg-04-scanner-dashboard`  
**Sprint:** 2

---

### UPG-06: Generic API scanner type

**Gaps:** no way to add arbitrary API sources without writing a custom scanner class  
**Acceptance:**
- `src/scanners/GenericApiScanner.ts` implements `ScannerPlugin`
- Config schema: `url` (endpoint URL), `method` ('GET' | 'POST'), `headers` (Record<string, string> including auth), `body?` (for POST), `responsePath` (JSONPath to item array), `fieldMapping` (JSONPath per field: title, url, description, metadata), `pagination?` (type: 'offset' | 'cursor' | 'page', paramName, pageSize)
- Validates URL and field mappings on `validate()`
- `scan()` fetches, extracts via field mapping, returns `Discovery[]`
- Pagination support for multi-page APIs
- Rate limiting (configurable delay between requests)
- Error handling: logs failures, returns partial results on pagination failure
- Test coverage: mock API responses verifying extraction and pagination

**Dependencies:** UPG-01  
**Branch:** `upg/upg-06-generic-api-scanner`  
**Sprint:** 2

---

### UPG-07: RSS/Atom feed scanner type

**Gaps:** no native feed ingestion; RSS sources require custom scanner code  
**Acceptance:**
- `src/scanners/RssFeedScanner.ts` implements `ScannerPlugin`
- Config: `feedUrl`, `maxItems`, optional `titleFilter` regex
- Parses RSS 2.0 and Atom feeds using `fast-xml-parser`
- Maps feed entries to Discovery: title, link as URL, description/summary, pubDate
- Deduplicates by URL against existing discoveries in DB
- Handles CDATA content, relative URLs, malformed dates gracefully
- Test coverage with fixture feeds

**Dependencies:** UPG-01  
**Branch:** `upg/upg-07-rss-scanner`  
**Sprint:** 2

---

### Sprint 1-2 Gate

- All seven UPG items pass CI
- Four original scanners run correctly through the new plugin system
- A new scanner can be added, configured, tested, and scheduled entirely through the dashboard
- Generic API scanner successfully pulls from at least one real external API
- RSS scanner successfully parses a real feed

---

## Sprint 3 -- Assessment queue and scoring schema (week 3, first half)

### UPG-08: Assessment queue with BullMQ

**Gaps:** synchronous inline scoring with sleep(1500) loop; no retry, no backpressure, no dead letter handling  
**Acceptance:**
- `bullmq` added as dependency; Redis connection config added to `.env.example`
- `src/assessment/AssessmentQueue.ts`: enqueues raw discoveries for scoring, configurable concurrency (default 3 workers), retry with exponential backoff (3 attempts), dead letter queue for permanently failed assessments
- `processDiscoveries()` in scheduler changed from inline sleep loop to queue enqueue
- Worker processes assessments and stores results identically to current inline flow
- Queue dashboard metrics exposed via `/api/v1/admin/queue/stats`
- Graceful fallback: if Redis unavailable, falls back to current synchronous mode with log warning

**Dependencies:** GL-31  
**Branch:** `upg/upg-08-assessment-queue`  
**Sprint:** 3

---

### UPG-09: Multi-dimensional scoring schema

**Gaps:** only two score dimensions (threat_score, opportunity_score); no composite ranking; no model provenance  
**Acceptance:**
- Migration adds columns to `discoveries`: `velocity_score SMALLINT` (0-10), `market_readiness_score SMALLINT` (0-10), `disruption_potential_score SMALLINT` (0-10), `ecosystem_fit_score SMALLINT` (0-10), `composite_score NUMERIC(4,2)` (weighted aggregate), `scoring_model VARCHAR(100)`, `scoring_version INTEGER DEFAULT 1`, `scored_at TIMESTAMPTZ`
- Existing `threat_score` and `opportunity_score` retained for backward compatibility
- `composite_score` computed as configurable weighted sum (weights stored in runtime config)
- Index on `composite_score DESC` for ranking queries

**Dependencies:** UPG-08  
**Branch:** `upg/upg-09-scoring-schema`  
**Sprint:** 3

---

### UPG-10: Configurable scoring rubric system

**Gaps:** hardcoded LLM scoring prompt; no way to adjust dimensions or weights without code changes  
**Acceptance:**
- `src/assessment/ScoringRubric.ts`: loads rubric definition from DB config (dimension names, weight, prompt template per dimension)
- Default rubric ships with the four new dimensions plus the two existing ones
- Rubric is editable via dashboard (add/remove/reweight dimensions)
- LLM scoring prompt refactored to use rubric template instead of hardcoded prompt
- Each dimension scored independently in a single structured LLM call (JSON mode)
- Composite score computed server-side from dimension scores and weights
- Rubric version tracked per scored discovery for reproducibility

**Dependencies:** UPG-09  
**Branch:** `upg/upg-10-scoring-rubric`  
**Sprint:** 3

---

## Sprint 4 -- Scoring quality and batch operations (week 3, second half)

### UPG-11: Source-credibility weighting

**Gaps:** all sources weighted equally regardless of quality or authority  
**Acceptance:**
- `source_credibility` table: `source_type VARCHAR(50) PRIMARY KEY`, `base_weight NUMERIC(3,2) DEFAULT 1.0`, `signal_multipliers JSONB` (e.g. `{"stars_gt_1000": 1.5, "top_10_hn": 1.3}`)
- Credibility weight applied as a multiplier on composite_score after LLM scoring
- Default weights: peer-reviewed (ArXiv) 1.3, GitHub (stars-weighted) 1.0-1.5, HN (score-weighted) 0.8-1.2, Reddit 0.7-1.0
- Weights editable via dashboard config
- Discovery detail view shows source credibility contribution

**Dependencies:** UPG-09  
**Branch:** `upg/upg-11-source-credibility`  
**Sprint:** 4

---

### UPG-12: Confidence intervals on scores

**Gaps:** no quality signal on individual scores; no way to flag uncertain assessments  
**Acceptance:**
- Each dimension score stored with `confidence: 'high' | 'medium' | 'low'`
- Confidence derived from: information completeness (fields present vs expected), source quality, LLM self-reported uncertainty
- Low-confidence scores flagged for human review in dashboard
- API responses include confidence alongside scores
- Dashboard shows confidence indicator (icon) next to each score

**Dependencies:** UPG-10  
**Branch:** `upg/upg-12-confidence-scores`  
**Sprint:** 4

---

### UPG-13: Batch re-scoring capability

**Gaps:** no way to re-score historical discoveries when rubric changes; scores are write-once  
**Acceptance:**
- `POST /api/v1/admin/rescore` endpoint: accepts filter criteria (date range, source, score threshold, rubric version), enqueues matching discoveries for re-assessment with current rubric, returns job ID for progress tracking
- `GET /api/v1/admin/rescore/:jobId` returns progress (queued, processing, complete, count, errors)
- Old scores preserved in `scoring_history` table (append-only)
- Dashboard admin panel includes re-score trigger with filter UI

**Dependencies:** UPG-08, UPG-10  
**Branch:** `upg/upg-13-batch-rescore`  
**Sprint:** 4

---

### Sprint 3-4 Gate

- Assessment queue processes discoveries asynchronously with no data loss
- Multi-dimensional scores visible in dashboard
- Rubric can be edited and re-scoring triggered without code changes
- Redis-down fallback verified: system continues scoring synchronously

---

## Sprint 5 -- Deep analysis framework (week 5, first half)

### UPG-14: Deep analysis job framework

**Gaps:** no structured deep-dive capability; analysis is limited to initial LLM scoring  
**Acceptance:**
- `src/analysis/DeepAnalysisJob.ts`: triggered when discovery exceeds configurable composite_score threshold (default 7.0); also triggerable manually via `POST /api/v1/discoveries/:id/analyze`
- Job stages: repo clone (if applicable) -> code analysis -> README/docs extraction -> dependency scan -> architecture inference -> report generation
- Each stage independent, skipped if not applicable to source type
- Results stored in `deep_analyses` table: `id UUID`, `discovery_id UUID REFERENCES discoveries(id)`, `analysis_type VARCHAR(50)`, `report JSONB`, `tech_stack TEXT[]`, `architecture_notes TEXT`, `strengths TEXT[]`, `weaknesses TEXT[]`, `competitive_relevance TEXT`, `analyzed_at TIMESTAMPTZ DEFAULT NOW()`
- Job uses creative model for synthesis sections, default model for extraction
- RepoCloner integration for GitHub discoveries

**Dependencies:** GL-31, UPG-08  
**Branch:** `upg/upg-14-deep-analysis-framework`  
**Sprint:** 5

> **Planning defect found 2026-12-23 (DEC-20261223-009).** The acceptance defines `deep_analyses` with `id UUID` and `discovery_id UUID`. The table already exists with `id SERIAL` and `discovery_id INT REFERENCES discoveries(id)`, and `discoveries.id` is an integer. Use the existing integer types and extend the table with an additive migration; do not recreate it.


---

### UPG-15: Code-aware analysis for repository discoveries

**Gaps:** GitHub discoveries scored on metadata only; no code-level intelligence  
**Acceptance:**
- When deep analysis targets a GitHub repo: clones repo (RepoCloner), runs `cloc` or equivalent for language breakdown, extracts package.json/Cargo.toml/pyproject.toml for dependency list, reads README and docs/ for project documentation
- LLM summarizes: purpose, architecture pattern, key dependencies, quality indicators
- Identifies competitive overlap with RRDA's domain keywords
- Output stored in `deep_analyses.report` as structured JSON
- Cloned repos cleaned up after analysis (configurable retention)
- Size guard: skip repos over configurable limit (default 500MB)

**Dependencies:** UPG-14  
**Branch:** `upg/upg-15-code-analysis`  
**Sprint:** 5

---

### UPG-16: Research paper analysis for ArXiv discoveries

**Gaps:** ArXiv discoveries scored on title/abstract only; no structured paper analysis  
**Acceptance:**
- When deep analysis targets an ArXiv paper: fetches abstract and metadata from ArXiv API, optionally fetches PDF and extracts text (configurable, default off due to cost)
- LLM analysis: key contributions, methodology, applicability to RRDA domain, novelty assessment
- Cross-references cited papers against existing discoveries
- Output stored in `deep_analyses.report`
- Respects ArXiv rate limits (3 second delay between requests)

**Dependencies:** UPG-14  
**Branch:** `upg/upg-16-paper-analysis`  
**Sprint:** 5

---

## Sprint 6 -- Cross-source intelligence (week 5, second half)

### UPG-17: Cross-source correlation engine

**Gaps:** discoveries exist as isolated records; no cross-source signal amplification  
**Acceptance:**
- `src/analysis/CorrelationEngine.ts`: groups discoveries by embedding similarity (pgvector, threshold 0.80), groups by entity extraction (project names, company names, author names via LLM)
- `correlation_clusters` table: `id UUID`, `theme VARCHAR(500)`, `discovery_ids UUID[]`, `source_types TEXT[]`, `cross_source_count INTEGER`, `first_seen TIMESTAMPTZ`, `last_seen TIMESTAMPTZ`, `momentum_score NUMERIC(4,2)`
- Runs after each scan cycle (piggybacks on existing scheduler)
- Cross-source signals weighted higher in composite scoring (configurable multiplier)
- API: `GET /api/v1/correlations` with filters for theme, source count, momentum

**Dependencies:** UPG-09, GL-05 (pgvector)  
**Branch:** `upg/upg-17-correlation-engine`  
**Sprint:** 6

> **Planning defect found 2026-12-23 (DEC-20261223-009). UPG-17 cannot start until the discovery embedding column and an embedding provider exist.**
> 1. Discoveries have no embedding column. Only `innovation_proposals.concept_embedding` exists (`schema.sql`, `migrations/`). The acceptance "groups discoveries by embedding similarity" has nothing to read.
> 2. The only embedding code is hardcoded to OpenAI `text-embedding-3-small` in `InnovationAgent.ts`. The local-first setup has no OpenAI key and its local server serves a chat model only. The provider abstraction is UPG-44, which is scheduled in Sprint 12, six sprints after this item, and this item does not list it as a dependency.
> 3. `correlation_clusters.discovery_ids UUID[]` cannot hold discovery ids: `discoveries.id` is `SERIAL` (integer). It must be `INT[]`. A `correlations` table with `discovery_ids INT[]` already exists in `schema.sql`; decide whether this table replaces, extends or sits beside it.
> Required before start: add UPG-44 (or a minimal local embedding provider) and the `discoveries.embedding` migration as dependencies, and fix the id type. Recommended: move UPG-44 ahead of UPG-17. Items that inherit the block: UPG-18, UPG-19, UPG-21 (through UPG-17 or UPG-18) and UPG-61. Re-sequencing is a schedule decision for the PM desk; it is not made here.


---

### UPG-18: Momentum tracking and trend detection

**Gaps:** no velocity tracking; no way to detect accelerating signals  
**Acceptance:**
- `src/analysis/MomentumTracker.ts`: tracks discovery velocity per domain keyword and per correlation cluster, computes 7-day and 30-day moving averages, detects acceleration (current velocity exceeds 2x 30-day average flags as "trending")
- `momentum_snapshots` table (time-series, one row per keyword per day)
- API: `GET /api/v1/trends` returns top trending topics with velocity data
- Dashboard "Trends" card on main view showing top 5 accelerating topics
- Trend data feeds into Innovation Agent context (UPG-21)

**Dependencies:** UPG-17  
**Branch:** `upg/upg-18-momentum-tracking`  
**Sprint:** 6

---

### UPG-19: Competitive landscape mapping

**Gaps:** no entity graph; competitive relationships not tracked  
**Acceptance:**
- `src/analysis/CompetitiveLandscape.ts`: builds entity graph (projects, companies, people extracted from discoveries via LLM), tracks relationships (competes-with, builds-on, acquired-by, forked-from)
- `competitive_entities` and `entity_relationships` tables
- Refreshed incrementally as new discoveries arrive
- API: `GET /api/v1/landscape` returns entity graph with relationship edges
- Dashboard visualization: network graph of competitive landscape (D3.js force layout or similar)
- Entities linkable to their source discoveries

**Dependencies:** UPG-17  
**Branch:** `upg/upg-19-competitive-landscape`  
**Sprint:** 6

---

### Sprint 5-6 Gate

- Deep analysis runs automatically for high-scoring discoveries
- Cross-source clusters form correctly when the same project appears on multiple platforms
- Momentum tracker identifies real accelerating trends from historical data
- Competitive landscape graph renders in dashboard

---

## Sprint 7 -- Innovation agent and MCP server (week 7, first half)

### UPG-20: Multi-strategy Innovation Agent

**Gaps:** single convergent synthesis strategy; no variety in proposal generation  
**Acceptance:**
- `InnovationAgent` refactored to support multiple synthesis strategies: `convergent` (combine weak signals, current behavior), `contrarian` (propose against prevailing trends), `adjacent` (combine discoveries from unrelated domains), `extrapolation` (project current trends forward 6-12 months)
- Strategy selection configurable: round-robin, weighted random, or manual via API
- Each proposal tagged with its synthesis strategy
- Strategy performance tracked: which strategy produces highest-rated proposals over time

**Dependencies:** GL-31  
**Branch:** `upg/upg-20-multi-strategy-innovation`  
**Sprint:** 7

---

### UPG-21: Innovation Agent trend-awareness

**Gaps:** Innovation Agent has no access to momentum or trend data  
**Acceptance:**
- Innovation Agent receives momentum data (UPG-18) as additional context
- Synthesis prompt includes top 5 trending topics and their velocity
- Proposals reference specific trends they address
- New "trend-responsive" flag on proposals that directly address an accelerating trend

**Dependencies:** UPG-18, UPG-20  
**Branch:** `upg/upg-21-trend-aware-innovation`  
**Sprint:** 7

---

### UPG-22: Proposal feedback loop

**Gaps:** no quality signal on proposals; no learning from operator preferences  
**Acceptance:**
- Proposals gain `rating` field: 1-5 stars, set via dashboard or API
- `PATCH /api/v1/proposals/:id` accepts `{ rating, feedback_text }`
- Innovation Agent reads past rated proposals as context: high-rated (4-5) as positive examples, low-rated (1-2) as negative examples
- Rating distribution tracked in dashboard analytics
- Feedback text optionally included in synthesis prompt for style calibration

**Dependencies:** UPG-20  
**Branch:** `upg/upg-22-proposal-feedback`  
**Sprint:** 7

---

### UPG-23: MCP server interface

**Gaps:** no MCP exposure; RRDA data only accessible via REST API and dashboard  
**Acceptance:**
- `src/mcp/server.ts` implements MCP server on configurable port (default 4001)
- Tools: `rrda_search_discoveries`, `rrda_get_discovery`, `rrda_list_proposals`, `rrda_get_trends`, `rrda_get_landscape`, `rrda_trigger_scan`, `rrda_trigger_analysis`
- Resources: `rrda://discoveries/recent`, `rrda://proposals/active`, `rrda://trends/current`, `rrda://config/scanners`
- Server uses `@modelcontextprotocol/sdk` package
- Authentication: bearer token from env `MCP_AUTH_TOKEN`
- Docker Compose updated to expose MCP port

**Dependencies:** UPG-03, UPG-14, UPG-18  
**Branch:** `upg/upg-23-mcp-server`  
**Sprint:** 7

---

## Sprint 8 -- Notifications system (week 7, second half)

### UPG-24: Webhook notification system

**Gaps:** Slack and email notifiers are the only channels; no webhook support; no event bus  
**Acceptance:**
- `src/notifiers/WebhookNotifier.ts`: configurable webhook endpoints stored in `webhook_configs` table
- Events: `discovery.critical`, `discovery.high`, `proposal.new`, `trend.accelerating`, `scan.error`
- Per-webhook event subscription (subscribe to specific events)
- Payload includes event type, timestamp, and relevant entity data
- Retry with exponential backoff (3 attempts)
- HMAC signature on payloads for verification
- API: CRUD endpoints for webhook management under `/api/v1/webhooks`
- Dashboard: webhook configuration UI in settings
- Existing Slack and Email notifiers refactored to use the same event bus

**Dependencies:** GL-31  
**Branch:** `upg/upg-24-webhook-notifier`  
**Sprint:** 8

---

### UPG-25: Notification routing and filtering

**Gaps:** no rule-based routing; all notifications go to all configured channels  
**Acceptance:**
- `src/notifiers/NotificationRouter.ts`: rule-based routing (if score > X and source = Y, send to channel Z)
- Rules configurable via API and dashboard
- Supports conditions on: score thresholds, source type, keywords, classification level
- Actions: slack channel, email recipient, webhook endpoint, dashboard-only
- Deduplication: same discovery does not trigger duplicate notifications within configurable window
- Quiet hours: configurable time window where only CRITICAL notifications send externally
- Rules stored in `notification_rules` table, editable via dashboard

**Dependencies:** UPG-24  
**Branch:** `upg/upg-25-notification-routing`  
**Sprint:** 8

---

### UPG-26: Discord notifier

**Gaps:** no Discord integration  
**Acceptance:**
- `src/notifiers/DiscordNotifier.ts`: sends via Discord webhook URL, rich embeds with color-coded severity, thread creation for CRITICAL discoveries, daily digest as single embed with summary stats
- Configurable via dashboard alongside Slack and email
- Respects notification routing rules (UPG-25)

**Dependencies:** UPG-24  
**Branch:** `upg/upg-26-discord-notifier`  
**Sprint:** 8

---

### UPG-27: Microsoft Teams notifier

**Gaps:** no Teams integration  
**Acceptance:**
- `src/notifiers/TeamsNotifier.ts`: sends via Teams incoming webhook, Adaptive Cards format for rich display, action buttons ("View in Dashboard", "Trigger Deep Analysis")
- Configurable via dashboard
- Respects notification routing rules

**Dependencies:** UPG-24  
**Branch:** `upg/upg-27-teams-notifier`  
**Sprint:** 8

---

### Sprint 7-8 Gate

- Innovation Agent produces proposals using all four strategies
- MCP server responds to tool calls from an external MCP client
- Webhook notifications fire on configured events with correct payloads
- Notification routing rules correctly filter and direct alerts

---

## Sprint 9 -- Dashboard upgrades and search (week 9, first half)

### UPG-28: Dashboard discovery detail view

**Superseded:** by the console rebuild (DEC-20261223-008, ratified by Will on 2026-12-23). This edit followed from that ratification. The discovery detail view is delivered by the console's detail sheet and discovery ledger; the acceptance above is kept as the original record and is not tracked as pending work.

**Gaps:** discovery list is flat; no drill-down; no score visualization  
**Acceptance:**
- Clicking a discovery opens full detail view: all scores displayed as radar chart (multi-dimensional), source metadata, timestamps, classification, deep analysis report (if available) rendered as formatted sections, related discoveries (from correlation clusters) listed with links, score history if re-scored, action buttons (trigger deep analysis, change status, rate)
- Back navigation preserves list scroll position and filters

**Dependencies:** UPG-09, UPG-14  
**Branch:** `upg/upg-28-discovery-detail`  
**Sprint:** 9

---

### UPG-29: Dashboard analytics and charts

**Superseded:** by the console rebuild (DEC-20261223-008, ratified by Will on 2026-12-23). This edit followed from that ratification. The console computes its overview, daily series and distributions from live aggregate reads (`/api/v1/overview`, `/api/v1/discoveries/plate`) rather than an `analytics_snapshots` rollup; the acceptance above is kept as the original record. Trend velocity and queue throughput remain unbuilt and depend on UPG-18 and UPG-08.

**Gaps:** no analytics; no visual representation of system throughput or trends  
**Acceptance:**
- New "Analytics" page: discovery volume over time (line chart, filterable by source), score distribution histogram, source breakdown (pie/donut chart), trend velocity chart (top 10 keywords over 30 days), innovation pipeline funnel (proposed -> in_review -> accepted -> archived), assessment queue depth and throughput
- Charts use lightweight library (Chart.js or Recharts)
- Date range selector for all charts
- Data sourced from new `analytics_snapshots` table (daily rollup job)

**Dependencies:** UPG-09, UPG-18  
**Branch:** `upg/upg-29-dashboard-analytics`  
**Sprint:** 9

---

### UPG-30: Advanced search and filtering

**Gaps:** no full-text search; filtering limited to basic status and date  
**Acceptance:**
- Full-text search across discovery title, description, and deep analysis content
- `pg_trgm` extension for fuzzy matching
- Filter bar: source type, date range, score range (slider), classification level, status, keywords
- Saved filters: users can save and name filter combinations
- Sort options: composite score, date, velocity, source credibility
- Search results highlight matching terms
- API: `GET /api/v1/discoveries/search` with all filter parameters

**Dependencies:** GL-31  
**Branch:** `upg/upg-30-advanced-search`  
**Sprint:** 9

---

### UPG-31: Domain keyword management UI

**Gaps:** DOMAIN_KEYWORDS array hardcoded in scheduler/index.ts; no runtime management  
**Acceptance:**
- Current DOMAIN_KEYWORDS array moved to DB (new migration, `domain_keywords` table)
- Dashboard UI for keyword management: view all keywords grouped by category, add/remove keywords, import/export keyword lists (CSV), test a keyword (show how many recent discoveries it would match)
- Changes take effect on next scan cycle without restart
- Keyword hit rate tracked: which keywords are actually matching discoveries

**Dependencies:** UPG-02  
**Branch:** `upg/upg-31-keyword-management`  
**Sprint:** 9

---

## Sprint 10 -- Multi-tenancy, auth, and audit (week 9, second half)

### UPG-32: Export and reporting

**Gaps:** no export capability; no scheduled reporting  
**Acceptance:**
- Export discoveries to CSV with configurable columns
- Export to JSON for programmatic consumption
- Scheduled report generation: daily briefing (top discoveries, new proposals, trending topics), weekly summary (aggregate stats, top clusters, landscape changes), custom date range reports
- Reports delivered via configured notification channels
- PDF export of individual deep analysis reports (using `puppeteer` or `jsPDF`)

**Dependencies:** UPG-29  
**Branch:** `upg/upg-32-export-reporting`  
**Sprint:** 10

---

### UPG-33: Multi-tenant data isolation

**Gaps:** single-tenant only; no data isolation for multiple operators  
**Acceptance:**
- `tenants` table: `id UUID`, `name`, `slug`, `config JSONB`, `created_at`
- All discovery, proposal, analysis, and config tables gain `tenant_id UUID` column with FK
- Row-level security (RLS) policies enforce tenant isolation at DB level
- Default tenant created for single-tenant deployments (backward compatible)
- API resolves tenant from auth token or configurable header
- Migrations are backward-compatible: existing data assigned to default tenant

**Dependencies:** GL-31  
**Branch:** `upg/upg-33-multi-tenant`  
**Sprint:** 10

---

### UPG-34: API key authentication

**Gaps:** no authentication on API endpoints  
**Acceptance:**
- `api_keys` table: `id UUID`, `tenant_id UUID`, `key_hash VARCHAR(64)`, `name`, `scopes TEXT[]`, `created_at`, `last_used_at`, `expires_at`
- Key generation: `POST /api/v1/admin/api-keys` returns key once; only hash stored
- Scopes: `read`, `write`, `admin`, `scan`, `analyze`
- Middleware validates API key on all `/api/v1/*` routes
- Dashboard remains session-based (cookie) but can also accept API key
- Rate limiting per API key (configurable, default 100 req/min)
- Key rotation: create new key, deprecate old with grace period

**Dependencies:** UPG-33  
**Branch:** `upg/upg-34-api-auth`  
**Sprint:** 10

---

### UPG-35: Role-based access control

**Gaps:** no authorization model; all API consumers have full access  
**Acceptance:**
- Roles: `admin` (full access), `analyst` (read + trigger analysis), `viewer` (read-only)
- Role assigned per API key and per dashboard user
- Middleware checks role before allowing mutation endpoints
- Dashboard UI shows/hides controls based on role
- Admin endpoints restricted to admin role only
- Default deployment: single admin user (backward compatible)

**Dependencies:** UPG-34  
**Branch:** `upg/upg-35-rbac`  
**Sprint:** 10

---

### UPG-36: Audit logging

**Gaps:** no audit trail; mutations are untracked  
**Acceptance:**
- `audit_log` table: `id`, `tenant_id`, `actor` (API key name or user), `action`, `resource_type`, `resource_id`, `details JSONB`, `ip_address`, `timestamp`
- All mutation endpoints log to audit table
- Config changes (scanner, rubric, keywords, notification rules) logged with before/after values
- API: `GET /api/v1/admin/audit-log` with filters for actor, action, resource, date range
- Dashboard admin page for audit log viewing
- Log entries immutable (no UPDATE or DELETE on audit_log)

**Dependencies:** UPG-34  
**Branch:** `upg/upg-36-audit-log`  
**Sprint:** 10

---

### Sprint 9-10 Gate

- Dashboard analytics render correctly with real data
- Multi-tenant isolation verified: tenant A cannot see tenant B's data
- API key auth works end-to-end
- Audit log captures all mutations
- Search returns correct results with fuzzy matching

---

## Sprint 11 -- Observability and reliability (week 11, first half)

### UPG-37: Health check and readiness probes

**Gaps:** `/health` endpoint is minimal; no component-level status; no readiness distinction  
**Acceptance:**
- `GET /health` expanded to include component checks: database connectivity and query latency, Redis connectivity (if assessment queue enabled), scanner registry status (count enabled, count errored), LLM provider reachability (lightweight test call), MCP server status (if enabled)
- `GET /ready` returns 200 only when all critical components healthy
- Response includes component-level status and latency
- Docker Compose healthcheck updated to use `/ready`
- Kubernetes-compatible probe format

**Dependencies:** GL-31  
**Branch:** `upg/upg-37-health-probes`  
**Sprint:** 11

---

### UPG-38: Structured logging with log levels

**Gaps:** console.log throughout; no structured output; no correlation IDs  
**Acceptance:**
- Replace `console.log` / custom logger with `pino` (or `winston`)
- Structured JSON output: timestamp, level, component, message, metadata
- Log levels configurable via env: `LOG_LEVEL=info` (default)
- Request logging middleware with request ID, duration, status
- Scanner-specific log context (scanner ID, scan duration, discovery count)
- Correlation IDs propagated through assessment queue jobs
- Log output parseable by standard log aggregators (ELK, Loki)

**Dependencies:** GL-31  
**Branch:** `upg/upg-38-structured-logging`  
**Sprint:** 11

---

### UPG-39: Prometheus metrics endpoint

**Gaps:** no metrics; no observability into system throughput or error rates  
**Acceptance:**
- `GET /metrics` endpoint in Prometheus exposition format
- Metrics: `rrda_discoveries_total` (counter, by source), `rrda_assessments_total` (counter, by classification), `rrda_assessment_duration_seconds` (histogram), `rrda_scan_duration_seconds` (histogram, by scanner), `rrda_scan_errors_total` (counter, by scanner), `rrda_queue_depth` (gauge), `rrda_proposals_total` (counter, by strategy), `rrda_active_scanners` (gauge), `rrda_llm_calls_total` (counter, by model), `rrda_llm_tokens_total` (counter, by model, direction)
- Uses `prom-client` library
- Docker Compose optionally includes Prometheus + Grafana for local monitoring

**Dependencies:** UPG-38  
**Branch:** `upg/upg-39-prometheus-metrics`  
**Sprint:** 11

---

### UPG-40: LLM cost tracking

**Gaps:** no visibility into LLM token usage or estimated cost  
**Acceptance:**
- `llm_usage` table: `id`, `tenant_id`, `model`, `input_tokens`, `output_tokens`, `estimated_cost_usd`, `operation` (score, synthesize, analyze, cluster), `timestamp`
- LLM client wrapper logs token usage after every call
- Cost estimates based on configurable per-model pricing table
- API: `GET /api/v1/admin/usage` with date range and operation filters
- Dashboard: usage chart showing daily cost by operation type
- Configurable daily cost cap: when exceeded, only CRITICAL assessments proceed

**Dependencies:** UPG-38  
**Branch:** `upg/upg-40-llm-cost-tracking`  
**Sprint:** 11

---

### UPG-41: Circuit breaker for external services

**Gaps:** external service failures cascade; no isolation or recovery pattern  
**Acceptance:**
- `src/util/CircuitBreaker.ts`: states closed (normal), open (failing, skip calls), half-open (testing recovery); configurable failure threshold (default 5), reset timeout (default 60s)
- Applied to: each scanner's external API calls, LLM provider calls, notification delivery
- When circuit opens: scanner skips cycle with log warning, LLM calls queue for retry, notifications deferred
- Dashboard shows circuit breaker states per external service
- Metrics: circuit state changes tracked in Prometheus

**Dependencies:** UPG-39  
**Branch:** `upg/upg-41-circuit-breaker`  
**Sprint:** 11

---

## Sprint 12 -- Local mode, deployment, and hardening (week 11, second half)

### UPG-42: Graceful degradation modes

**Gaps:** component failure causes full system failure; no fallback behavior  
**Acceptance:**
- System continues operating when optional components are unavailable: no Redis (falls back to synchronous), no LLM (discoveries stored unscored with `classification = 'UNSCORED'`, queued for later), no pgvector (deduplication falls back to URL-only), no external network (scanners skip cycle, internal operations continue)
- Dashboard shows degradation status banner when any component is in fallback mode
- System self-heals: when component recovers, processes backlog automatically

**Dependencies:** UPG-41  
**Branch:** `upg/upg-42-graceful-degradation`  
**Sprint:** 12

> **Planning defect found 2026-12-23 (DEC-20261223-009).** The fallback names `classification = 'UNSCORED'`. There is no `classification` column: the column is `intelligence_level`, nullable, and today a row exists only after scoring (UPG-08 and UPG-09 introduce the waiting state). Define the unscored representation against UPG-09 before writing this.


---

### UPG-43: Local/offline LLM support

**Gaps:** local model support exists but has no profiles, no capability adaptation, no fallback chain  
**Acceptance:**
- Explicit local model profiles in config: `local-fast` (e.g. Phi-3), `local-balanced` (e.g. Llama-3), `local-creative` (e.g. Mixtral)
- Profile specifies: endpoint URL, model name, max tokens, temperature overrides, expected capabilities
- Scoring rubric adapts prompt complexity to model capability (simpler prompts for smaller models)
- Dashboard shows which model profile is active
- Fallback chain: if local model fails, optionally escalate to cloud model (configurable)
- Performance benchmarks documented: minimum model size for acceptable scoring quality

**Dependencies:** GL-31  
**Branch:** `upg/upg-43-local-llm-profiles`  
**Sprint:** 12

---

### UPG-44: Embedding provider abstraction

**Gaps:** embedding provider hardcoded to OpenAI text-embedding-3-small; no local alternative  
**Acceptance:**
- `src/embeddings/EmbeddingProvider.ts` interface: `embed(text)`, `batchEmbed(texts)`, `dimensions`
- Implementations: `OpenAIEmbeddingProvider` (current, refactored), `LocalEmbeddingProvider` (local OpenAI-compatible endpoint), `NoOpEmbeddingProvider` (returns null when no service available)
- Provider selected via config; hot-switchable without restart
- Dimension mismatch handling: if provider changes dimensions, existing vectors flagged for re-embedding
- pgvector index automatically uses correct dimensions

**Dependencies:** GL-31  
**Branch:** `upg/upg-44-embedding-abstraction`  
**Sprint:** 12

---

### UPG-45: Data retention and archival

**Gaps:** no retention policy; data grows unbounded  
**Acceptance:**
- Configurable retention policies: `discovery_retention_days` (default 180), `analysis_retention_days` (default 365), `proposal_retention_days` (default 365), `audit_log_retention_days` (default 730)
- Archival: status changed to 'archived', excluded from default queries but still queryable with filter
- Daily cleanup job runs at configurable time (default 3am)
- Retention config editable via dashboard
- Never deletes: transitions to archived status only

**Dependencies:** GL-31  
**Branch:** `upg/upg-45-data-retention`  
**Sprint:** 12

---

### UPG-46: Database backup and restore tooling

**Gaps:** no backup automation; no documented restore procedure  
**Acceptance:**
- `scripts/backup.sh`: `pg_dump` with custom format, compressed output with timestamp filename, configurable backup directory, keeps last N backups (configurable, default 7)
- `scripts/restore.sh`: validates backup file integrity, restores to target database, post-restore migration check
- Docker Compose: optional backup sidecar container running daily backups
- README documents backup/restore procedures

**Dependencies:** GL-31  
**Branch:** `upg/upg-46-backup-restore`  
**Sprint:** 12

---

### UPG-47: Helm chart for Kubernetes deployment

**Gaps:** Docker Compose only; no Kubernetes-native deployment option  
**Acceptance:**
- `charts/rrda/` Helm chart: Deployments (api with scheduler, web dashboard, optional MCP server), StatefulSet (PostgreSQL or external DB config), optional Redis, ConfigMap for non-secret config, Secrets for credentials, Ingress with TLS, HPA based on CPU/memory, PVC for backup storage
- `values.yaml` with sensible defaults for single-tenant deployment
- `values-production.yaml` example with multi-tenant, external DB, Redis
- README with deployment instructions
- Chart passes `helm lint` and `helm template` validation

**Dependencies:** UPG-37  
**Branch:** `upg/upg-47-helm-chart`  
**Sprint:** 12

---

### UPG-48: Docker Compose production profile

**Gaps:** single Docker Compose file; no production-grade configuration  
**Acceptance:**
- `docker-compose.prod.yml` overlay: non-root user enforcement, resource limits (CPU, memory) on all services, restart policies, log driver configuration, health checks on all services, optional Redis service, optional Prometheus + Grafana services, proper signal handling (tini as init)
- `scripts/deploy-docker.sh` for production Docker deployment
- Environment variable documentation for all production settings

**Dependencies:** UPG-37  
**Branch:** `upg/upg-48-docker-prod`  
**Sprint:** 12

---

### Sprint 11-12 Gate

- Full system runs in local/offline mode with local LLM (no cloud calls)
- Prometheus metrics scrape succeeds; Grafana dashboard shows meaningful data
- Circuit breakers trigger and recover correctly under simulated failures
- Helm chart deploys successfully to a Kubernetes cluster
- Backup/restore cycle verified end-to-end

---

## Deferred / Backlog (not scheduled)

Items with value but lower priority or significant external dependencies. Tracked for future scheduling.

---

### UPG-49: Browser automation scanner (Playwright)

**Gaps:** no way to scrape sources without APIs  
**Rationale:** Deferred due to Playwright dependency weight and headless Chrome resource requirements in Docker.

---

### UPG-50: Product Hunt scanner

**Gaps:** Product Hunt not covered as a source  
**Rationale:** Straightforward API scanner once UPG-06 (Generic API) ships. Config-only addition.

---

### UPG-51: npm registry scanner

**Gaps:** npm registry not covered as a source (noted in GL-04)  
**Rationale:** Implement as a plugin using the scanner framework from UPG-01.

---

### UPG-52: Stack Overflow / Dev.to scanner

**Gaps:** community signal sources not covered  
**Rationale:** Implement as plugins after scanner framework proves stable.

---

### UPG-53: Patent database scanner (USPTO/EPO)

**Gaps:** patent databases not covered  
**Rationale:** Complex API integration; deferred until core scanner framework proves stable.

---

### UPG-54: LLM-as-judge evaluation framework

**Gaps:** no automated scoring quality evaluation  
**Rationale:** Doubles LLM cost per assessment. Consider after cost tracking (UPG-40) proves cost is manageable.

---

### UPG-55: GraphQL API layer

**Gaps:** REST API only; complex queries require multiple round trips  
**Rationale:** REST sufficient for initial feature set. Revisit if dashboard query patterns demand it.

---

### UPG-56: Real-time WebSocket updates

**Gaps:** dashboard requires polling for updates  
**Rationale:** Moderate complexity. Consider after core dashboard upgrades ship.

---

### UPG-57: Plugin marketplace / community scanners

**Gaps:** no ecosystem for community-contributed scanners  
**Rationale:** Requires plugin architecture (UPG-01) to be battle-tested first.

---

### UPG-58: SSO integration (OIDC/SAML)

**Gaps:** no enterprise authentication  
**Rationale:** Deferred until multi-tenancy (UPG-33) is proven.

---

### UPG-59: Terraform module for cloud deployment

**Gaps:** no IaC for VM/managed-service deployments  
**Rationale:** Helm chart (UPG-47) covers Kubernetes; Terraform covers the rest.

---

### UPG-60: Mobile-responsive dashboard / PWA

**Gaps:** dashboard not usable on mobile  
**Rationale:** Useful but not critical. Dashboard is primarily a desktop monitoring tool.

---

### UPG-61: Topic map (semantic projection of discoveries)

**Gaps:** the console map plots two LLM scores against each other, so position repeats what the score numbers already say. No view shows what the discoveries are about, which topics are forming, or whether a new discovery lands inside an existing cluster or alone.  
**Rationale:** Position by meaning turns the console map into the one view a list cannot give: nearby marks are about the same thing, clusters are topics that emerge from the data, and a discovery inside a dense cluster is different news from one in empty space. Proposed 2026-12-23 from the console rebuild (DEC-20261223-009). Verified against `schema.sql` and `migrations/` that discoveries have no embedding today: only `innovation_proposals.concept_embedding` exists, so UPG-17's "groups discoveries by embedding similarity" has no column to read. This item is the first consumer that makes the gap visible; it is not a substitute for UPG-17.  
**Needs, in order:**
- An embedding model endpoint through the UPG-44 provider abstraction (local OpenAI-compatible endpoint first; the local server in use today serves a chat model only, so a separate embedding model is required)
- A nullable `discoveries.embedding` column with a dimension and provider recorded per row, plus an index, as an additive migration (UPG-17 needs the same column; whichever item lands first owns the migration)
- Embed on store, and a backfill job for existing rows that is resumable and rate limited to the local model's speed
- A deterministic 2D projection step run server-side (PCA or UMAP with a fixed seed), stored with a projection version so marks do not jump between page loads
- A read API returning projected coordinates per discovery (new public contract, Tier 2 decision package before build)
- Console: the Home map switches its position encoding to the projection, contours become topic territories labelled from the cluster themes UPG-17 produces
**Placement:** after Sprint 3 (UPG-08 to UPG-10, scoring) and alongside Sprint 6 (UPG-17, UPG-18), because the same embeddings and clustering feed correlation and trends. Do not start before UPG-44 and the embedding column exist.  
**Dependencies:** UPG-09, UPG-17, UPG-44  
**Branch:** `upg/upg-61-topic-map`

---

## Dependency Graph

```
GL-31 (go-live complete)
  |
  |-- UPG-01 (scanner plugin arch)
  |     |-- UPG-02 (scanner config DB) --> UPG-03 (scanner API) --> UPG-04 (scanner dashboard)
  |     |                               --> UPG-05 (dynamic scheduler)
  |     |                               --> UPG-31 (keyword mgmt)
  |     |-- UPG-06 (generic API scanner)
  |     |-- UPG-07 (RSS scanner)
  |
  |-- UPG-08 (assessment queue)
  |     |-- UPG-09 (scoring schema) --> UPG-10 (scoring rubric) --> UPG-12 (confidence)
  |     |                           --> UPG-11 (source credibility)
  |     |                           --> UPG-13 (batch rescore) [also needs UPG-10]
  |     |                           --> UPG-17 (correlation engine) --> UPG-18 (momentum)
  |     |                                                           --> UPG-19 (landscape)
  |     |-- UPG-14 (deep analysis framework)
  |           |-- UPG-15 (code analysis)
  |           |-- UPG-16 (paper analysis)
  |
  |-- UPG-20 (multi-strategy innovation)
  |     |-- UPG-21 (trend-aware innovation) [also needs UPG-18]
  |     |-- UPG-22 (proposal feedback)
  |
  |-- UPG-23 (MCP server) [needs UPG-03, UPG-14, UPG-18]
  |
  |-- UPG-24 (webhook notifier)
  |     |-- UPG-25 (notification routing) --> UPG-26 (discord)
  |     |                                 --> UPG-27 (teams)
  |
  |-- UPG-28 (discovery detail view) [needs UPG-09, UPG-14]
  |-- UPG-29 (dashboard analytics) [needs UPG-09, UPG-18]
  |-- UPG-30 (advanced search)
  |-- UPG-32 (export/reporting) [needs UPG-29]
  |
  |-- UPG-33 (multi-tenant) --> UPG-34 (API auth) --> UPG-35 (RBAC)
  |                                                --> UPG-36 (audit log)
  |
  |-- UPG-37 (health probes) --> UPG-47 (helm chart)
  |                           --> UPG-48 (docker prod)
  |-- UPG-38 (structured logging) --> UPG-39 (prometheus) --> UPG-41 (circuit breaker)
  |                                                        --> UPG-42 (degradation)
  |-- UPG-40 (LLM cost tracking) [needs UPG-38]
  |-- UPG-43 (local LLM profiles)
  |-- UPG-44 (embedding abstraction)
  |-- UPG-45 (data retention)
  |-- UPG-46 (backup/restore)
```

## Summary

| Sprint | Items | Focus | Timing |
|--------|-------|-------|--------|
| 1 | UPG-01, 02, 03, 05 | Scanner plugin foundation | Week 1, first half |
| 2 | UPG-04, 06, 07 | Scanner types and dashboard UI | Week 1, second half |
| 3 | UPG-08, 09, 10 | Assessment queue and scoring schema | Week 3, first half |
| 4 | UPG-11, 12, 13 | Scoring quality and batch operations | Week 3, second half |
| 5 | UPG-14, 15, 16 | Deep analysis framework | Week 5, first half |
| 6 | UPG-17, 18, 19 | Cross-source intelligence | Week 5, second half |
| 7 | UPG-20, 21, 22, 23 | Innovation agent and MCP server | Week 7, first half |
| 8 | UPG-24, 25, 26, 27 | Notifications system | Week 7, second half |
| 9 | UPG-28, 29, 30, 31 | Dashboard upgrades and search | Week 9, first half |
| 10 | UPG-32, 33, 34, 35, 36 | Multi-tenancy, auth, and audit | Week 9, second half |
| 11 | UPG-37, 38, 39, 40, 41 | Observability and reliability | Week 11, first half |
| 12 | UPG-42, 43, 44, 45, 46, 47, 48 | Local mode, deployment, hardening | Week 11, second half |
| Backlog | UPG-49 through UPG-61 | Deferred items | Not scheduled |

**Total scheduled items:** 48  
**Total backlog items:** 13  
**Total:** 61  
