# Settings contract (DEC-20261223-007)

Status: draft until the PR merges. Owner: defect sprint thread. Consumer: the console Settings screen (CON-05).
Source of truth in code: `src/config/registry.ts`. If this document and the registry disagree, the registry wins and this document is a defect.

## Principles

1. Database-authoritative. A value in `config_overrides` beats the environment, which beats the registry default. The console edits the database.
2. The registry is the closed list. A key exists only if running code reads it through `getSetting()`. A test fails if a registered key has no reader or a retired key returns.
3. Secrets are write-only. They are stored as AES-256-GCM ciphertext and no endpoint ever returns one. The API reports `isSet`.
4. Fail closed. A stored secret that cannot be decrypted stops the API and the scheduler from starting. Nothing falls back to an environment value or an empty string.
5. The view reports what each process is running, not only what was saved.

## Environment-only values

These cannot move into the database and the view says so (`writable: false`, `controlledBy: environment`, `readOnlyReason`):

| Key | Why |
| --- | --- |
| `SETTINGS_MASTER_KEY` | Encrypts the secrets, so it cannot be stored beside them. Also `SETTINGS_MASTER_KEY_VERSION` and `SETTINGS_MASTER_KEY_V<n>` for retired versions. |
| `API_KEY` | Authenticates the admin API that edits settings. |
| `CORS_ORIGINS` | Security control for which browser origins may call the API. |
| `ENABLE_SCHEDULER` | Read by the scheduler entry point before settings load (PR 74), so a database value could never take effect. |

`DATABASE_URL` is a deployment bootstrap value and is not listed.

## Endpoints

All three are admin endpoints (`x-api-key` or bearer) behind the admin rate limiter. Full schemas are in `openapi.yaml`.

### GET /api/v1/admin/settings

Returns `{ generatedAt, encryption, processes, settings[] }`.

`encryption`: `{ configured, activeKeyVersion, keyVersionsInUse[] }`. `configured: false` means secrets cannot be saved.

Each entry of `settings`:

| Field | Meaning |
| --- | --- |
| `key`, `group`, `label`, `description` | Identity and wording. `description` is the help text. |
| `type` | `string`, `int`, `bool`, `url`, `email`, `enum`. `options` for enum, `min` and `max` for int. |
| `secret` | Never rendered, never returned. |
| `apply` | `live` (follows the database within about 30 s), `restart` (picked up when the process starts), `env-only`. |
| `readBy` | Processes whose code reads the key: `api`, `scheduler`. |
| `writable`, `readOnlyReason`, `controlledBy` | Whether the console can edit it, why not in words, and `database` or `environment`. |
| `default` | Registry default, null for secrets. |
| `effective` | What the API process is running: `value` (null for secrets), `isSet`, `source` (`database`, `environment`, `default`, `unset`), `updatedAt` of the database row it applied. |
| `stored` | The database row: `value` (absent for secrets) and `updatedAt`, or null. May differ from `effective` while a restart is pending. |
| `runtime` | Per process (`api`, `scheduler`), what it reports running: `value`, `set`, `source`, `appliedUpdatedAt`, `pendingRestart`, `reportedAt`. This is the truth about the scheduler, which `effective` cannot see. |

`processes` lists each process that has reported, with `startedAt` and `reportedAt`. A process that has not reported has no `runtime` entry; show that, do not infer.

### PATCH /api/v1/admin/settings

Body: flat `{ "KEY": "value" | null }`.

- A string saves to the database. For a secret it is encrypted first.
- `null` removes the database value, so the key falls back to the environment, then the default. This is the "clear" operation.
- All or nothing. If any key is rejected nothing is written.

Success, 200: `{ ok, changed[], unchanged[], settings[] }`. `settings` is the new state of every key in the request, in the same shape as GET, so the UI can update without a second call. `changed[].apply` tells the UI whether to show "applies on restart".

Rejection, 422: `{ error, errors: [{ key, code, message }] }` with `code` one of:

| code | Meaning |
| --- | --- |
| `unknown_key` | Not in the registry. |
| `env_only` | Registered but environment-only. |
| `invalid_value` | Fails the type, enum, range or format check. `message` says how. |
| `master_key_missing` | A secret was sent while `SETTINGS_MASTER_KEY` is not configured on the API. |

400 for a body that is not an object.

### GET /api/v1/admin/settings/history?key=&limit=

Append-only audit, newest first: `{ id, key, action: set|reset, secret, oldValue, newValue, changedAt, actor }`. For a secret `oldValue` and `newValue` are always null; a database constraint enforces it.

## Deprecated

`GET` and `PATCH /api/v1/admin/config` remain as a compatibility projection for the old dashboard: registry keys only, secrets masked, `Deprecation: true` header, and PATCH returns 422 for any key that would do nothing. Remove them with the old console (CON-10).

## Encryption

AES-256-GCM per secret. A fresh 32-byte salt and 12-byte random nonce for every save, an HKDF-SHA256 subkey derived from the master key with the salt and the setting name, and associated data binding scheme version, key version and setting name. Stored as JSON in `config_overrides.enc`: `{ v, kv, salt, nonce, ct, tag }`. Choices and reasons are in DEC-20261223-007.

## Migration

`config` is renamed `config_legacy` (not dropped) and nothing reads it. Its 27 seeded rows held defaults that would have overridden a working `.env`. Fresh databases get the three new tables empty, so every key starts on its environment value.

## Retired keys

SCAN_GITHUB, SCAN_HACKERNEWS, SCAN_REDDIT, SCAN_ARXIV and the four `*_SCAN_FREQUENCY` (the Scanners tab and `scanner_configs` own these), LLM_DEFAULT_MODEL, LLM_CREATIVE_MODEL (the real keys are BITNET_MODEL, INNOVATION_MODEL, INNOVATION_CREATIVE_MODEL), CORS_ORIGIN (the code reads CORS_ORIGINS).

## Rotating the master key

Today, by hand, with no downtime beyond a restart:

1. Generate a new key (`openssl rand -base64 32`). Set `SETTINGS_MASTER_KEY` to it and `SETTINGS_MASTER_KEY_VERSION` to the next integer. Keep the old key as `SETTINGS_MASTER_KEY_V<old version>`. Compose passes `SETTINGS_MASTER_KEY_V1` to `V3`; a fourth retired version needs one more line in `docker-compose.yml`.
2. Restart both the api and the scheduler. Both read the old and the new key; stored secrets still open under the old one.
3. Save each secret again through `PATCH /api/v1/admin/settings` (the operator supplies the value). Each save seals under the new version. `encryption.keyVersionsInUse` in the view shows which versions remain.
4. When `keyVersionsInUse` lists only the new version, remove the old key from the environment.

A future rotation job must: open every `config_overrides.enc` row with the key version it records, seal it again under the active version with a fresh salt and nonce, and verify by opening the new ciphertext before committing; run in one transaction, so a failure leaves every row unchanged; refuse to start if any recorded key version is missing from the environment; write one `config_audit` row per secret with actor `rotation` and no values; be idempotent, so a second run changes nothing; and report the versions still in use. It runs where the master keys are available, which is a process with the environment, not the browser.

## Named gaps

| Gap | Reason | Closes with |
| --- | --- | --- |
| No rotation job: nothing re-encrypts every secret under a new master key | The format and keyring already support rotation, so no migration is needed; a bulk job needs plaintext in one process and its own audit story, and there is no second key version to rotate to yet. What a rotation must do is in the section below | A rotation job, built when the first rotation is actually needed |
| The old console's Configuration subtitle still says "applied on next scheduler cycle" | The console rebuild replaces that screen; editing it here would be thrown away | CON-05 and CON-10 |
| `readBy` is declared, not derived | Which process constructs which reader is a code fact the registry states by hand | The registry invariant test covers that a reader exists, not which process |
| Master key loss is unrecoverable by design | Secrets are encrypted at rest; there is no escrow | Operator backup of the key, documented in `.env.example` |

## Addendum DEC-20261223-023: INNOVATION_CYCLE_MINUTES re-registered

INNOVATION_CYCLE_MINUTES was retired because no code read it. The scheduler now reads it (`currentInnovationMinutes()` in `InnovationScheduler.ts`) and re-registers its innovation cron task within one config poll interval of a change, so it is registered as `live`, group Scheduling, type `enum`, default `20`. The enum is the set of intervals a cron expression can express exactly: 5, 10, 15, 20, 30, 60, 120, 180, 360, 720 and 1440 minutes. A value outside it falls back to 20.

## Addendum DEC-20261223-024: alert transport keys

Three keys registered for G-02, all read by the scheduler through `getSetting`: `ALERT_CHAT` (live, enum `slack` or `teams`, default `slack`), `TEAMS_WEBHOOK_URL` (restart, secret, url) and `ALERT_MAX_PER_HOUR` (live, int 1 to 1000, default 10). `SLACK_WEBHOOK_URL` and the SMTP keys are unchanged. Email is independent of `ALERT_CHAT`.

## Addendum DEC-20261223-027: model endpoints and slots

Thirty-one keys. Named endpoints are defined once and chosen by name; slots are the tasks that call a model.

Endpoints, four entries (n = 1 to 4), group `Models: endpoint n`, read by both processes: `LLM_ENDPOINT_n_NAME` (string, live), `LLM_ENDPOINT_n_BASE_URL` (url, live), `LLM_ENDPOINT_n_API_KEY` (secret, restart) and `LLM_ENDPOINT_n_CONCURRENCY` (int 1 to 64, live). Concurrency is the most simultaneous calls to that server across every slot that uses it. Unset: 1 for a private or loopback address, 4 for any other. The name `default` is reserved for the legacy provider settings and cannot be redefined. The registry has no structured or dynamic keys, so the pool is fixed at four entries.

Slots, five (scoring, clustering, synthesis, deep analysis, embeddings), group `Models: <slot>`: `LLM_<SLOT>_ENDPOINT` (string, live; an endpoint name), `LLM_<SLOT>_MODEL` (string, live) and `LLM_<SLOT>_TIMEOUT_SECONDS` (int 1 to 86400, live), with `DEEP_ANALYSIS` for deep analysis. None has a registry default; resolution is in `src/llm/slots.ts`. An unset slot inherits the scoring slot's endpoint, model and timeout; an unset scoring slot uses the legacy provider settings (`LLM_PROVIDER`, `BITNET_*`, `OPENAI_API_KEY`, `INNOVATION_MODEL`, `INNOVATION_CREATIVE_MODEL`, `LLM_TIMEOUT_SECONDS`) as the endpoint `default`, so an unchanged environment resolves as before.

A key belongs to its endpoint and is never sent to another. `OPENAI_API_KEY` goes only to the `default` endpoint. A slot that names an endpoint that is not defined, or has no URL, fails closed with a message naming the setting; nothing is sent to a fallback server.

## Addendum DEC-20261223-028: automatic deep analysis

Two keys, group `Deep analysis`, read by the scheduler only: `ENABLE_AUTO_ANALYSIS` (bool, live, default true) and `DEEP_ANALYSIS_MAX_PER_RUN` (int 1 to 20, live, default 2). `ENABLE_AUTO_ANALYSIS` was a retired key while nothing read it; it is restored here with a real reader (`src/scheduler/AutoDeepAnalysis.ts`) and removed from the retired list above. Turning it off stops a run in progress before its next clone.

## Addendum DEC-20261224-002: testing a slot

No new keys. `POST /api/v1/admin/llm/slots/{slot}/test` (admin key, `slot` one of scoring, clustering, synthesis, deep_analysis, embeddings) returns 200 `{ slot, ok, endpoint, model, server, latencyMs, dimensions?, error? }` and 400 for an unknown slot. `server` is scheme, host and port only. It uses the resolver, so it tests exactly what a job would use, with the endpoint's own key; the key is removed from any error text. It does not queue behind the endpoint's concurrency limit and waits at most 60 seconds. The embeddings slot must return 1536 dimensions (`innovation_proposals.concept_embedding` is `vector(1536)`).
