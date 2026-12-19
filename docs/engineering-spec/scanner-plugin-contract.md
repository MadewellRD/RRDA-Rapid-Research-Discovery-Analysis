# RRDA Scanner Plugin Contract (Sprint 1, frozen 2026-12-19)

Owner: Sprint 1 thread (UPG-01, UPG-02, UPG-03, UPG-05). Consumers: Sprint 2 (UPG-04, UPG-06, UPG-07).

## C-1 ScannerPlugin.ts (UPG-01)

`src/scanners/ScannerPlugin.ts` exports:

```ts
export const SCANNER_TYPES = ['rss', 'api', 'scraper', 'webhook', 'custom'] as const;
export type ScannerType = typeof SCANNER_TYPES[number];

export interface HealthStatus {
  healthy: boolean;
  checkedAt: string;      // ISO 8601
  latencyMs?: number;
  message?: string;
}

export interface ScannerConfigRecord {
  scannerId: string;      // scanner_configs.scanner_id, unique, [a-z0-9][a-z0-9_-]{1,99}
  kind: string;           // scanner_configs.scanner_type, factory key ('github','hackernews','reddit','arxiv','api','rss')
  displayName: string;
  enabled: boolean;
  schedule: string;       // 5-field cron, validated with node-cron
  config: Record<string, unknown>;
  builtIn: boolean;
}

export interface ScannerPlugin {
  readonly id: string;
  readonly name: string;
  readonly type: ScannerType;
  enabled: boolean;
  schedule: string;
  config: Record<string, unknown>;
  scan(): Promise<Discovery[]>;
  validate(): Promise<boolean>;       // offline only, no network
  healthCheck(): Promise<HealthStatus>; // may use network
}
```

## C-2 Construction and kind registry (UPG-01)

Every scanner class: `constructor(record: ScannerConfigRecord)`.

`src/scanners/ScannerFactory.ts`:

```ts
export interface ScannerKindDefinition {
  kind: string;
  type: ScannerType;
  displayName: string;
  builtIn: boolean;
  configSchema: z.ZodType<Record<string, unknown>>;
  create(record: ScannerConfigRecord): ScannerPlugin;
  redactConfig?(config: Record<string, unknown>): Record<string, unknown>;
}
export function getKind(kind: string): ScannerKindDefinition | undefined;
export function listKinds(): ScannerKindDefinition[];
export function createScanner(record: ScannerConfigRecord): ScannerPlugin; // parses config with configSchema first
```

Registration list: `src/scanners/kinds.ts` exports `SCANNER_KINDS: ScannerKindDefinition[]`.
Each scanner file exports `export const definition: ScannerKindDefinition`.
Sprint 2 adds one import plus one array entry each for kind `api` (GenericApiScanner, type `api`) and kind `rss` (RssFeedScanner, type `rss`).
Built-in kinds: `github`, `hackernews`, `reddit`, `arxiv` (type `api`, builtIn true).
DB column `scanner_type` stores the kind, not the five-value category.
Zod: `zod@^4.6.7`, imported as `import { z } from 'zod'`. zod 3.x fails the CI `npm audit --audit-level=high` gate (GHSA-mrhx-c7xc-m3w5, fixed in 4.6.6). package.json carries `"overrides": { "openai": { "zod": "$zod" } }` because openai@4 declares peerOptional `zod@^3.23.8` for helpers RRDA never imports.

## C-3 Persistence (UPG-02)

Table `scanner_configs` per roadmap, plus: `built_in BOOLEAN NOT NULL DEFAULT false`, `last_run_at TIMESTAMPTZ`, `last_run_status VARCHAR(20)` ('success' | 'failure'), `last_run_error TEXT`, `last_health JSONB`.
`ScannerRegistry.syncFromDatabase()` plus polling watcher (default 30 s, `SCANNER_CONFIG_POLL_MS`), emits `added`, `updated`, `removed`.

## C-4 HTTP API (UPG-02 read, UPG-03 write)

All `/api/v1/scanners` routes: admin API key (`x-api-key` or Bearer) plus admin rate limiter.
Errors: `{ error: string, details?: unknown }`.

ScannerSummary:
```json
{ "id": "github", "name": "GitHub Trending", "kind": "github", "type": "api", "enabled": true,
  "schedule": "*/15 * * * *", "builtIn": true, "lastRunAt": null, "lastRunStatus": null,
  "health": null, "createdAt": "...", "updatedAt": "..." }
```
ScannerDetail = ScannerSummary + `{ "config": {...redacted}, "lastRunError": null }`.

| Route | Body | Response |
| --- | --- | --- |
| GET /api/v1/scanners | | 200 `{ scanners: ScannerSummary[] }` |
| GET /api/v1/scanners/kinds | | 200 `{ kinds: [{ kind, type, displayName, builtIn, configSchema }] }` (JSON Schema via `z.toJSONSchema`) |
| GET /api/v1/scanners/:id | | 200 ScannerDetail, 404 |
| POST /api/v1/scanners | `{ id, kind, name, enabled?, schedule, config }` | 201 ScannerDetail, 400, 409 duplicate id |
| PUT /api/v1/scanners/:id | `{ name?, enabled?, schedule?, config? }` | 200 ScannerDetail, 400, 404 |
| DELETE /api/v1/scanners/:id | | 204, 404, 409 when builtIn |
| POST /api/v1/scanners/:id/test | | 200 TestResult, 404 |
| POST /api/v1/scanners/test | `{ kind, config }` (unsaved) | 200 TestResult, 400 |

TestResult: `{ scannerId: string | null, health: HealthStatus, sample: Discovery[] (max 5), totalFound: number, durationMs: number }`.

Validation on POST/PUT: `configSchema.safeParse` (400 with Zod issues in `details`), cron validated, then `create(record).validate()`; false returns 400.
Secrets: `redactConfig` output on GET; a value of `••••••••` on PUT keeps the stored value at that key.
