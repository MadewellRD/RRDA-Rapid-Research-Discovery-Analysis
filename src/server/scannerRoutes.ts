import { Router, Request, Response } from 'express';
import cron from 'node-cron';
import { z } from 'zod';
import logger from '../logger.js';
import { createScanner, getKind, listKinds, ScannerKindDefinition } from '../scanners/ScannerFactory.js';
import { DuplicateScannerError, ScannerConfigStore, StoredScannerConfig } from '../scanners/ScannerConfigStore.js';
import { HealthStatus, SCANNER_ID_PATTERN, ScannerConfigRecord, ScannerType } from '../scanners/ScannerPlugin.js';
import { Discovery } from '../types/index.js';

/**
 * /api/v1/scanners -- scanner configuration API.
 * UPG-02: read endpoints (list, detail) so the dashboard can read config.
 * UPG-03: create, update, delete, kinds catalogue and dry-run tests.
 * Contract: docs/engineering-spec/scanner-plugin-contract.md (C-4).
 * Mounted behind the admin rate limiter and admin API key (audit UA-04).
 */
export interface ScannerSummary {
  id: string;
  name: string;
  kind: string;
  /** Category from the kind definition; 'custom' if the kind is not registered in this build. */
  type: ScannerType;
  enabled: boolean;
  schedule: string;
  builtIn: boolean;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  health: HealthStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScannerDetail extends ScannerSummary {
  config: Record<string, unknown>;
  lastRunError: string | null;
}

export function toSummary(stored: StoredScannerConfig): ScannerSummary {
  return {
    id: stored.scannerId,
    name: stored.displayName,
    kind: stored.kind,
    type: getKind(stored.kind)?.type ?? 'custom',
    enabled: stored.enabled,
    schedule: stored.schedule,
    builtIn: stored.builtIn,
    lastRunAt: stored.lastRunAt,
    lastRunStatus: stored.lastRunStatus,
    health: stored.lastHealth,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
}

/** Detail view with secrets masked by the kind's redactConfig. */
export function toDetail(stored: StoredScannerConfig): ScannerDetail {
  const redact = getKind(stored.kind)?.redactConfig;
  return {
    ...toSummary(stored),
    config: redact ? redact(stored.config) : stored.config,
    lastRunError: stored.lastRunError,
  };
}

/** Value a redactConfig implementation substitutes for a secret. */
export const MASKED_SECRET = '••••••••';

/**
 * Restores masked secrets on update: wherever the incoming config holds the
 * MASKED_SECRET sentinel, the stored value at the same path is kept. A
 * sentinel with no stored counterpart is left as-is and fails schema
 * validation like any other bad value.
 */
export function restoreMaskedSecrets(incoming: unknown, stored: unknown): unknown {
  if (incoming === MASKED_SECRET) return stored === undefined ? incoming : stored;
  if (Array.isArray(incoming)) {
    return incoming.map((item, i) => restoreMaskedSecrets(item, Array.isArray(stored) ? stored[i] : undefined));
  }
  if (incoming && typeof incoming === 'object') {
    const storedObj = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
    return Object.fromEntries(
      Object.entries(incoming as Record<string, unknown>).map(([key, value]) => [key, restoreMaskedSecrets(value, storedObj[key])])
    );
  }
  return incoming;
}

export interface TestResult {
  scannerId: string | null;
  health: HealthStatus;
  sample: Discovery[];
  totalFound: number;
  durationMs: number;
  /** Present when the scan itself failed or timed out. */
  error?: string;
}

const MAX_SAMPLE = 5;

const cronSchedule = z.string().trim().min(1).max(100).refine((value) => cron.validate(value), 'invalid cron expression');
const configObject = z.record(z.string(), z.unknown());

const createBody = z.strictObject({
  id: z.string().regex(SCANNER_ID_PATTERN, 'id must match ^[a-z0-9][a-z0-9_-]{1,99}$'),
  kind: z.string().min(1).max(50),
  name: z.string().trim().min(1).max(200),
  enabled: z.boolean().default(true),
  schedule: cronSchedule,
  config: configObject.default({}),
});

const updateBody = z
  .strictObject({
    name: z.string().trim().min(1).max(200).optional(),
    enabled: z.boolean().optional(),
    schedule: cronSchedule.optional(),
    config: configObject.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, 'body must set at least one of name, enabled, schedule, config');

const dryRunBody = z.strictObject({
  kind: z.string().min(1).max(50),
  config: configObject.default({}),
  schedule: cronSchedule.optional(),
});

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new RequestError(400, 'Invalid request body', parsed.error.issues);
  return parsed.data;
}

function requireKind(kind: string): ScannerKindDefinition {
  const def = getKind(kind);
  if (!def) {
    throw new RequestError(400, `Unknown scanner kind "${kind}"`, { knownKinds: listKinds().map((k) => k.kind) });
  }
  return def;
}

/**
 * Full validation of a would-be record: kind schema (Zod issues returned as
 * details), then the plugin's own offline validate(). Returns the record with
 * schema defaults applied, which is what gets stored.
 */
async function validateRecord(record: ScannerConfigRecord): Promise<ScannerConfigRecord> {
  const def = requireKind(record.kind);
  const parsed = def.configSchema.safeParse(record.config);
  if (!parsed.success) throw new RequestError(400, `Invalid config for kind "${record.kind}"`, parsed.error.issues);
  const normalized = { ...record, config: parsed.data };
  const plugin = def.create(normalized);
  if (!(await plugin.validate())) {
    throw new RequestError(400, `Scanner "${record.scannerId}" failed validation`);
  }
  return normalized;
}

function sendError(res: Response, error: unknown): void {
  if (error instanceof RequestError) {
    res.status(error.status).json(error.details === undefined ? { error: error.message } : { error: error.message, details: error.details });
    return;
  }
  if (error instanceof DuplicateScannerError) {
    res.status(409).json({ error: error.message });
    return;
  }
  logger.error(`[API] scanners route failed: ${error instanceof Error ? error.message : String(error)}`);
  res.status(500).json({ error: 'Internal error' });
}

export function defaultTestTimeoutMs(): number {
  const parsed = Number.parseInt(process.env.SCANNER_TEST_TIMEOUT_MS ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60_000;
}

/**
 * Dry run: health check plus one scan pass, returning at most five raw
 * discoveries. Nothing is assessed or stored. The scan is bounded by
 * timeoutMs; on timeout or failure the result carries `error` and an empty
 * sample.
 */
export async function dryRun(record: ScannerConfigRecord, scannerId: string | null, timeoutMs: number): Promise<TestResult> {
  const started = Date.now();
  const plugin = createScanner(record);
  const health = await plugin.healthCheck();
  let timer: NodeJS.Timeout | undefined;
  try {
    const discoveries = await Promise.race([
      plugin.scan(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`dry run exceeded ${timeoutMs} ms`)), timeoutMs);
      }),
    ]);
    return { scannerId, health, sample: discoveries.slice(0, MAX_SAMPLE), totalFound: discoveries.length, durationMs: Date.now() - started };
  } catch (error) {
    return {
      scannerId,
      health,
      sample: [],
      totalFound: 0,
      durationMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ScannerRouterDeps {
  store: Pick<ScannerConfigStore, 'list' | 'get' | 'create' | 'update' | 'delete' | 'recordHealth'>;
  testTimeoutMs?: number;
}

export function createScannerRouter(deps: ScannerRouterDeps = { store: new ScannerConfigStore() }): Router {
  const router = Router();
  const { store } = deps;
  const timeoutMs = () => deps.testTimeoutMs ?? defaultTestTimeoutMs();

  router.get('/', async (_req: Request, res: Response) => {
    try {
      const scanners = await store.list();
      res.json({ scanners: scanners.map(toSummary) });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Registered before /:id so "kinds" is never read as a scanner id.
  router.get('/kinds', (_req: Request, res: Response) => {
    res.json({
      kinds: listKinds().map((def) => ({
        kind: def.kind,
        type: def.type,
        displayName: def.displayName,
        builtIn: def.builtIn,
        configSchema: z.toJSONSchema(def.configSchema, { io: 'input', unrepresentable: 'any' }),
      })),
    });
  });

  router.post('/test', async (req: Request, res: Response) => {
    try {
      const body = parseBody(dryRunBody, req.body);
      const record = await validateRecord({
        scannerId: 'dry-run',
        kind: body.kind,
        displayName: 'Dry run',
        enabled: true,
        schedule: body.schedule ?? '0 * * * *',
        config: body.config,
        builtIn: false,
      });
      res.json(await dryRun(record, null, timeoutMs()));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.get('/:id', async (req: Request, res: Response) => {
    try {
      const stored = await store.get(String(req.params.id));
      if (!stored) {
        res.status(404).json({ error: 'Scanner not found' });
        return;
      }
      res.json(toDetail(stored));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/', async (req: Request, res: Response) => {
    try {
      const body = parseBody(createBody, req.body);
      const record = await validateRecord({
        scannerId: body.id,
        kind: body.kind,
        displayName: body.name,
        enabled: body.enabled,
        schedule: body.schedule,
        config: body.config,
        builtIn: false,
      });
      const created = await store.create(record);
      logger.info(`[API] scanner "${created.scannerId}" (${created.kind}) created`);
      res.status(201).json(toDetail(created));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.put('/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const body = parseBody(updateBody, req.body);
      const stored = await store.get(id);
      if (!stored) {
        res.status(404).json({ error: 'Scanner not found' });
        return;
      }
      const config = body.config === undefined ? stored.config : (restoreMaskedSecrets(body.config, stored.config) as Record<string, unknown>);
      const record = await validateRecord({
        scannerId: id,
        kind: stored.kind,
        displayName: body.name ?? stored.displayName,
        enabled: body.enabled ?? stored.enabled,
        schedule: body.schedule ?? stored.schedule,
        config,
        builtIn: stored.builtIn,
      });
      const updated = await store.update(id, record);
      if (!updated) {
        res.status(404).json({ error: 'Scanner not found' });
        return;
      }
      logger.info(`[API] scanner "${id}" updated; scheduler applies it on its next config poll`);
      res.json(toDetail(updated));
    } catch (error) {
      sendError(res, error);
    }
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const outcome = await store.delete(id);
      if (outcome === 'not_found') {
        res.status(404).json({ error: 'Scanner not found' });
        return;
      }
      if (outcome === 'built_in') {
        res.status(409).json({ error: `Scanner "${id}" is built in and cannot be deleted; disable it with PUT { "enabled": false }` });
        return;
      }
      logger.info(`[API] scanner "${id}" deleted`);
      res.status(204).end();
    } catch (error) {
      sendError(res, error);
    }
  });

  router.post('/:id/test', async (req: Request, res: Response) => {
    try {
      const id = String(req.params.id);
      const stored = await store.get(id);
      if (!stored) {
        res.status(404).json({ error: 'Scanner not found' });
        return;
      }
      let record: ScannerConfigRecord;
      try {
        record = await validateRecord(stored);
      } catch (error) {
        if (error instanceof RequestError) {
          // A stored row that no longer validates (edited outside the API, or a kind removed from this build).
          throw new RequestError(422, `Stored config for "${id}" is not valid: ${error.message}`, error.details);
        }
        throw error;
      }
      const result = await dryRun(record, id, timeoutMs());
      await store.recordHealth(id, result.health);
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  return router;
}
