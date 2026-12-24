# Console API contract

Status: all four stages implemented (C-01 to C-04, C-10, C-11, C-12, C-15, plus the agent cycle and filter drop records). Authority: DEC-20261223-008, ratified by Will on 2026-12-23. The machine-readable contract is `openapi.yaml`; this file records the rules behind it.

## Rules for every console endpoint

1. Additive under `/api/v1`. No existing endpoint changes its default behaviour.
2. Every value returned is computed from rows that exist. A row with no `intelligence_level` is reported as unscored. No level, score or state is inferred or invented.
3. Query parameters and bodies are validated with zod. A bad value is a 400 with `{ error, details }`, never silently ignored.
4. Read endpoints are public behind the general rate limiter, like the existing reads. Revisit at UPG-34.
5. Writes (later stages) sit behind the admin gate, validate with zod, and append to an event table in the same transaction.

## Stage 1

C-01 `GET /api/v1/overview?days=1..90` (default 7). Totals, window counts by level (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`, `NOISE`, `UNSCORED`), by status and by source, a zero-filled daily series (`day`, `count`, `critical`, `maxThreat`), the latest scan job per source, and `asOf`. Day buckets follow the database session time zone, the same one `discovered_at` is stored in.

C-02 `GET /api/v1/discoveries/plate`. Classified, non-archived discoveries as `points` of `[id, sourceIndex, levelIndex, threat, opportunity, epochSeconds]`, newest first, with `levels`, `sources`, `count`, `total` and `truncated`. Parameters: `source`, `since` (ISO 8601 with offset), `limit` (1 to 5000, default 2000), `includeArchived`. Unclassified rows are excluded because they have no scores to plot; `overview` counts them.

C-03 `GET /api/v1/discoveries` gains `status`, `sort` (`discovered_at`, `threat`, `opportunity`), `dir`. It keeps `page` and `limit` offset paging. Ties break on `id` descending so pages are stable. There is no keyset cursor.

C-04 `GET /api/v1/jobs` gains `source`, `status`, `limit` (1 to 100, default 20) and `before` (ISO 8601 `started_at`). `GET /api/v1/jobs/{id}` returns one job or 404. Job ids are strings.

## Stage 2

C-10 `PUT /api/v1/admin/discoveries/{id}/mark` with `{ state: 'review' | 'none', note?: string <= 500 }`. Stored in `discovery_marks`. Clearing stores `none`, never deletes the row. Same state and note again is a no-op (`changed: false`, no event). Archived discoveries are 409. Missing is 404. Reads gain `mark` on `GET /discoveries` and `GET /discoveries/{id}` (plus `mark_note`), a `mark=review` filter on the list, and `totals.markedForReview` on the overview. The plate payload is unchanged.

C-11 `POST /api/v1/admin/discoveries/archive` with `{ ids: int[1..200] }`. One transaction, rows locked in id order. Response `{ archived, alreadyArchived, notFound }`. One-way: there is no restore (GL-33).

Event table. The decision package named `discovery_mark_events`; the table is `discovery_events` with `event_type` in (`mark`, `archive`) because archive events from C-11 and the existing single archive endpoint belong in the same trail. A trigger refuses UPDATE and DELETE, so the trail is append-only below the application layer. The existing `PATCH /admin/discoveries/{id}/archive` now writes the same event in one statement; its response and idempotence are unchanged.

## Stage 3

C-12 proposal lifecycle. `PATCH /api/v1/admin/proposals/{id}` with `{ status, note? }` where status is `in_review`, `accepted` or `archived` and note is at most 500 characters. The state machine is proposed to in_review or archived, in_review to accepted or archived, accepted to archived; archived is terminal. Anything else is a 409 `{ error, status, allowedTransitions }`; a missing id is a 404. The row is locked (`SELECT ... FOR UPDATE`), updated and an event appended in one transaction. A repeated move is a 409 and writes no event, because the current status no longer allows it. Reads: `GET /api/v1/proposals/{id}` adds `allowedTransitions` and `events` (`previousStatus`, `newStatus`, `note`, `createdAt`); `GET /api/v1/proposals` gains `status`, `order` and `limit` (1 to 100) and keeps its default of the newest 20 as a bare array. Event table `proposal_events` is append-only: a trigger refuses UPDATE and DELETE.

Agent cycles that produced no proposal, and the keyword-filter drops, are recorded from stage 4.

## Stage 3 addendum: evidence and stored assessments (G-04, G-05)

`GET /api/v1/proposals` and `GET /api/v1/proposals/{id}` gain `evidence_count` and `evidence`: the discoveries the Innovation Agent was shown when it wrote the proposal (`id`, `title`, `url`, `source`, `level`, `threat`, `opportunity`, `theme`). The list returns at most 10, highest threat first; the single read returns all. They come from the new `proposal_discoveries` table, written in the same statement as the proposal. This is the evidence the agent had, not a claim about which signals the model used. A proposal written before the table has `evidence: []` and `evidence_count: 0`; its free-text `inspiration_sources` is all there is, and the console says so. Existing fields and the default list shape are unchanged.

`GET /api/v1/discoveries` rows gain `reasoning`, `recommended_action`, `should_analyze_deep`, `assessed_model` and `assessed_at` (stored by G-05; null for rows scored before it). They were already on the single read.

## Stage 4

Both facts the pipeline used to keep only in its log are now recorded (Will's ruling: queryable rows, not counts).

`agent_cycles` is append-only (a trigger refuses UPDATE and DELETE): one row per Innovation Agent cycle with `started_at`, `finished_at`, `lookback_hours`, `discoveries_considered`, `clusters`, `outcome`, `reason`, `proposal_id` and `error`. Outcomes are `proposed`, `insufficient_signals` (fewer than 3 qualifying discoveries), `no_concept` (the model declined, or returned something that was not JSON; `reason` says which), `duplicate` and `failed`. It is written in a `finally`, so every path leaves a row; a failure to record is logged and never changes what the cycle returns.

`scan_filter_drops` holds one row per distinct item (`source`, `url`) the keyword relevance filter dropped, with `first_dropped_at`, `last_dropped_at` and `drop_count`. A scanner that returns the same item every run updates one row, so growth is bounded by distinct items. It is not pruned yet: retention belongs to UPG-36. A figure for a window counts distinct items last dropped inside it, not drops per scan.

C-15 `GET /api/v1/admin/events?type=&before=&limit=` returns one feed over `discovery_events`, `proposal_events`, `config_audit` and `agent_cycles`, newest first. `type` is an exact type (`discovery.mark`, `discovery.archive`, `proposal.status`, `config.change`, `agent.cycle`) or a group (`discovery`, `proposal`, `config`, `agent`). Ties break on table then id, and `nextBefore` carries that position (`<iso>|<table>:<id>`), so paging never drops or repeats a row; a plain ISO time is also accepted. Secret setting values are never returned (the audit table never stores them and the feed nulls them regardless). `GET /api/v1/admin/filter-drops?source=&before=&limit=` lists the dropped items with the same paging. Both sit behind the admin key.

`GET /api/v1/overview` gains `agent` (`cycles`, `byOutcome`, `lastCycle`) and `filter` (`dropped`, `bySource`) for the window. They are aggregates with no titles, so they stay public like the rest of the overview.

## Addendum: stats by level and source families (G-24, G-14)

Both ride inside this contract and are additive. `GET /api/v1/stats` gains `mediumDiscoveries`, `lowDiscoveries`, `noiseDiscoveries` and `unscoredDiscoveries`; no existing field is renamed, and the six level counts sum to `totalDiscoveries`. `GET /api/v1/discoveries/sources` returns `{ families: [{ family, count, sources: [{ source, count }] }] }`, largest first, public like the other aggregate reads. A scanner family is the part of a stored source name before its first underscore. The `source` parameter of `GET /api/v1/discoveries` and `GET /api/v1/discoveries/plate` matches the exact stored name or a family, with LIKE wildcards in the value escaped. Reddit is offered only while Reddit rows exist.

## Named gaps

- There is no waiting-for-score state in the database today, so no endpoint reports one. The console shows it only when the assessment queue (UPG-08) provides it.
- Query cost on a large `discoveries` table is unmeasured. Existing indexes cover `discovered_at`, `source` and `intelligence_level`; the plate is capped at 5000 rows.
