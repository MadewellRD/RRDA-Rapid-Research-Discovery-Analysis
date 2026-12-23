# Console API contract

Status: stages 1, 2 and 3 (C-01 to C-04, C-10, C-11, C-12) implemented. Stage 4 (C-15) is specified in the decision package and ships as its own PR. Authority: DEC-20261223-008, ratified by Will on 2026-12-23. The machine-readable contract is `openapi.yaml`; this file records the rules behind it.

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

Not in this stage: the link from a proposal to the discoveries it was built from (the table stores that as free text), and any record of agent cycles that produced no proposal. Both need schema rulings and are named gaps.

## Named gaps

- There is no waiting-for-score state in the database today, so no endpoint reports one. The console shows it only when the assessment queue (UPG-08) provides it.
- Query cost on a large `discoveries` table is unmeasured. Existing indexes cover `discovered_at`, `source` and `intelligence_level`; the plate is capped at 5000 rows.
