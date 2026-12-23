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

SCAN_GITHUB, SCAN_HACKERNEWS, SCAN_REDDIT, SCAN_ARXIV and the four `*_SCAN_FREQUENCY` (the Scanners tab and `scanner_configs` own these), ENABLE_SCHEDULER, ENABLE_AUTO_ANALYSIS, INNOVATION_CYCLE_MINUTES (no reader exists), LLM_DEFAULT_MODEL, LLM_CREATIVE_MODEL (the real keys are BITNET_MODEL, INNOVATION_MODEL, INNOVATION_CREATIVE_MODEL), CORS_ORIGIN (the code reads CORS_ORIGINS).

## Named gaps

| Gap | Reason | Closes with |
| --- | --- | --- |
| No operator command or endpoint that re-encrypts every secret under a new master key | Rotation works by keeping the old key as `SETTINGS_MASTER_KEY_V<n>` and saving each secret again; a bulk job needs plaintext in one process and an audit story of its own | A rotation job, when a second key version exists to rotate to |
| The old console's Configuration subtitle still says "applied on next scheduler cycle" | The console rebuild replaces that screen; editing it here would be thrown away | CON-05 and CON-10 |
| ENABLE_SCHEDULER is not a working switch | Nothing in the code ever read it; the scheduler is a separate service and is started or stopped as one | A scheduler pause feature, if wanted, as its own item |
| `readBy` is declared, not derived | Which process constructs which reader is a code fact the registry states by hand | The registry invariant test covers that a reader exists, not which process |
| Master key loss is unrecoverable by design | Secrets are encrypted at rest; there is no escrow | Operator backup of the key, documented in `.env.example` |
