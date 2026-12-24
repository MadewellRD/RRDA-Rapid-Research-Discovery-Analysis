import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import logger from '../logger.js';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import express, { Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { getPool } from '../database/pool.js';
import { RDACore } from '../core/RDACore.js';
import { createScanner } from '../scanners/ScannerFactory.js';
import { ScannerConfigStore } from '../scanners/ScannerConfigStore.js';
import { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';
import { Discovery } from '../types/index.js';
import { filterRelevant } from '../core/domainFilter.js';
import { recordFilterDrops } from '../core/filterDrops.js';
import { createScannerRouter, ScannerRouterDeps } from './scannerRoutes.js';
import { createSettingsRouter } from './settingsRoutes.js';
import { createLlmRouter } from './llmRoutes.js';
import { SettingsRejectedError, SettingsService } from '../config/SettingsService.js';
import { getSetting, SECRET_MASK } from '../config/settings.js';
import { createConsoleReadRouter, JOB_COLUMNS } from './consoleRoutes.js';
import { createConsoleAdminRouter } from './consoleAdminRoutes.js';
import { createEventsRouter } from './eventsRoutes.js';
import { createProposalAdminRouter, createProposalReadRouter } from './proposalRoutes.js';
import { DISCOVERY_STATUSES } from '../types/index.js';
import { sourceFilter } from './sourceFamily.js';

dotenv.config();

// scanJobs are persisted in Postgres (scan_jobs table) — no in-memory state.

// GL-32: load the OpenAPI spec from repo root. dist/server/app.js and
// src/server/app.ts are both two directories below the repo root, so the
// relative path is the same in dev (tsx) and the compiled build.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const openapiPath = path.join(__dirname, '..', '..', 'openapi.yaml');
let openapiSpec: Record<string, unknown> | null = null;
try {
  openapiSpec = YAML.parse(fs.readFileSync(openapiPath, 'utf8'));
} catch (error) {
  logger.error(`[API] Failed to load openapi.yaml: ${error}`);
}

function toInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * G-10: source health is read from the scanner configuration and its recorded
 * run state (scanner_configs.last_run_*), which the scheduler updates on every
 * run, not from the old `sources` table that only manual API scans wrote.
 *
 * A discovery is attributed to a scanner when its source is the scanner's own
 * label (config.source), its derived label (`<kind>:<id>`), its id (the built-in
 * scanners emit their id, or their id plus a suffix such as github_trending or
 * hackernews_show). The field names are the existing /api/v1/sources contract;
 * last_run_status, last_run_error and health are additive.
 */
export const SOURCE_HEALTH_SQL = `
  SELECT sc.scanner_id AS name,
         sc.scanner_type AS category,
         sc.enabled,
         sc.schedule AS scan_frequency,
         sc.last_run_at AS last_scan,
         COALESCE(c.total, 0) AS total_discoveries,
         COALESCE(c.recent, 0) AS recent_discoveries,
         sc.last_run_status,
         sc.last_run_error,
         sc.last_health AS health
  FROM scanner_configs sc
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS total,
           (COUNT(*) FILTER (WHERE d.discovered_at > NOW() - INTERVAL '7 days'))::int AS recent
    FROM discoveries d
    WHERE d.source = sc.scanner_id
       OR d.source = sc.scanner_type || ':' || sc.scanner_id
       OR d.source = sc.config->>'source'
       OR (sc.built_in AND starts_with(d.source, sc.scanner_id || '_'))
  ) c ON true
  ORDER BY sc.scanner_id ASC`;

async function getHealth() {
  const pool = getPool();
  await pool.query('SELECT 1');

  const provider = getSetting('LLM_PROVIDER') || 'openai';
  const llmConfigured = provider === 'bitnet' || Boolean(getSetting('OPENAI_API_KEY'));

  return {
    status: llmConfigured ? 'ready' : 'degraded',
    checks: {
      database: 'ready',
      llm: llmConfigured ? 'ready' : 'missing_configuration',
    },
    provider,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Runs a manual scan for one configured scanner (UPG-03, audit UA-03): the
 * scanner is built from its scanner_configs row, so manual scans use exactly
 * the same parameters as scheduled ones.
 */
async function runScan(record: ScannerConfigRecord, jobId: string): Promise<void> {
  const pool = getPool();
  const source = record.scannerId;
  await pool.query(`UPDATE scan_jobs SET status = 'running' WHERE id = $1`, [jobId]);

  let discoveries: Discovery[] = [];

  try {
    // Constructed inside the try: RDACore throws when the LLM provider is not
    // configured, and that must mark the job failed rather than leave it
    // 'running' with an unhandled rejection.
    const core = new RDACore();
    discoveries = await createScanner(record).scan();

    // G-06: the same domain filter the scheduler applies, before any LLM call.
    const { relevant, dropped, filtered } = filterRelevant(discoveries);
    if (filtered > 0) {
      logger.info(`[API] [${source}] filtered ${filtered}/${discoveries.length} off-topic, ${relevant.length} relevant`);
      await recordFilterDrops(getPool(), source, dropped);
    }

    let storedCount = 0;
    for (const discovery of relevant) {
      try {
        const assessment = await core.assessIntelligence(discovery);
        await core.storeDiscovery(discovery, assessment);
        storedCount++;
      } catch (error) {
        logger.error(`[API] Failed to assess/store discovery from ${source}: ${error}`);
      }
    }

    await pool.query(
      `UPDATE scan_jobs
       SET status = 'completed', completed_at = NOW(),
           discovered_count = $2, stored_count = $3
       WHERE id = $1`,
      [jobId, discoveries.length, storedCount]
    );
  } catch (error) {
    await pool.query(
      `UPDATE scan_jobs SET status = 'failed', completed_at = NOW(), error = $2 WHERE id = $1`,
      [jobId, error instanceof Error ? error.message : 'Unknown scan error']
    );
  }
}

export interface AppDeps {
  /** Overrides for the /api/v1/scanners router (tests inject a fake store). */
  scanners?: ScannerRouterDeps;
  /** Overrides for the /api/v1/admin/settings router (tests inject a fake service). */
  settings?: SettingsService;
}

// Admin-protected path prefixes: share the admin rate limiter and API key gate.
const ADMIN_PREFIXES = ['/api/v1/admin', '/api/v1/scanners'];

export function createApp(appDeps: AppDeps = {}) {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      frameguard: { action: 'deny' },
      // GL-30: helmet defaults Cross-Origin-Resource-Policy to
      // 'same-origin', which browsers enforce independently of CORS --
      // it silently blocked the dashboard (a different-port origin) from
      // fetching this API even though CORS_ORIGINS explicitly allows it,
      // surfacing in-browser as a generic 'Failed to fetch' with no CORS
      // error logged (curl/node http ignore CORP, so this only showed up
      // under an actual browser smoke test). The explicit CORS allowlist
      // above is the real access control; CORP is set to 'cross-origin'
      // so it stops acting as a second, redundant gate.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  // CORS_ORIGINS is a comma-separated allowlist. In production, an unset or
  // empty CORS_ORIGINS means no origins are allowed (fail closed) rather than
  // falling back to a permissive default -- cross-origin requests are rejected
  // until an operator explicitly configures the allowlist.
  const isProduction = process.env.NODE_ENV === 'production';
  const configuredOrigins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const corsOrigins = configuredOrigins.length > 0
    ? configuredOrigins
    : isProduction
      ? []
      : ['http://localhost:4173'];
  app.use(cors({ origin: corsOrigins }));
  app.use(express.json());

  // ──────────────────── General (non-admin) rate limiter ────────────────────
  // 100 req/min per IP on everything except the admin prefixes
  // (/api/v1/admin, /api/v1/scanners), which share their own stricter limiter
  // registered further down. RateLimit-* headers via standardHeaders.
  const generalRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req: Request) => ADMIN_PREFIXES.some((prefix) => req.path.startsWith(prefix)),
    message: { error: 'Too many requests, please try again later.' },
  });
  app.use(generalRateLimiter);

  // GL-32: Swagger UI at /api/v1/docs, served from openapi.yaml.
  if (openapiSpec) {
    app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(openapiSpec));
  }

  app.get('/', (_req: Request, res: Response) => {
    res.json({
      name: 'RRDA API',
      version: '2.0.0',
      docs: 'See README.md for setup and API usage.',
    });
  });

  app.get(['/health', '/api/v1/health'], async (_req: Request, res: Response) => {
    try {
      res.json(await getHealth());
    } catch (error) {
      res.status(503).json({
        status: 'unavailable',
        error: error instanceof Error ? error.message : 'Unknown health error',
      });
    }
  });

  app.get('/api/v1/stats', async (_req: Request, res: Response) => {
    const pool = getPool();
    const [byLevel, deepAnalyses, proposals, lastDiscovery] = await Promise.all([
      pool.query(`SELECT COALESCE(intelligence_level, 'UNSCORED') AS level, COUNT(*)::int AS count FROM discoveries GROUP BY 1`),
      pool.query('SELECT COUNT(*)::int AS count FROM deep_analyses'),
      pool.query('SELECT COUNT(*)::int AS count FROM innovation_proposals'),
      pool.query('SELECT MAX(discovered_at) AS last_discovery_at FROM discoveries'),
    ]);

    // Counts by level. A row with no classification is counted as unscored and never given a level.
    const levels: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NOISE: 0, UNSCORED: 0 };
    for (const row of byLevel.rows) levels[String(row.level)] = (levels[String(row.level)] ?? 0) + Number(row.count);

    res.json({
      totalDiscoveries: Object.values(levels).reduce((sum, n) => sum + n, 0),
      criticalDiscoveries: levels.CRITICAL,
      highPriorityDiscoveries: levels.HIGH,
      mediumDiscoveries: levels.MEDIUM,
      lowDiscoveries: levels.LOW,
      noiseDiscoveries: levels.NOISE,
      unscoredDiscoveries: levels.UNSCORED,
      deepAnalyses: deepAnalyses.rows[0]?.count || 0,
      proposals: proposals.rows[0]?.count || 0,
      lastDiscoveryAt: lastDiscovery.rows[0]?.last_discovery_at || null,
      activeJobs: (await pool.query(`SELECT COUNT(*)::int AS count FROM scan_jobs WHERE status IN ('queued','running')`)).rows[0]?.count || 0,
    });
  });

  // Console aggregate reads (C-01 to C-04). Mounted before /discoveries/:id so
  // the literal /discoveries/plate path is not captured by the id route.
  app.use('/api/v1', createConsoleReadRouter());

  app.get('/api/v1/discoveries', async (req: Request, res: Response) => {
    const pool = getPool();
    const page = Math.max(1, toInt(req.query.page as string, 1));
    const limit = Math.min(100, Math.max(1, toInt(req.query.limit as string, 25)));
    const offset = (page - 1) * limit;
    const where: string[] = [];
    const params: Array<string | number> = [];

    if (req.query.level) {
      params.push(String(req.query.level).toUpperCase());
      where.push(`intelligence_level = $${params.length}`);
    }
    if (req.query.source) {
      where.push(sourceFilter(String(req.query.source), params));
    }
    if (req.query.query) {
      params.push(`%${String(req.query.query)}%`);
      where.push(`(title ILIKE $${params.length} OR COALESCE(description, '') ILIKE $${params.length})`);
    }
    if (req.query.status !== undefined) {
      const status = String(req.query.status);
      if (!(DISCOVERY_STATUSES as readonly string[]).includes(status)) {
        res.status(400).json({ error: `status must be one of: ${DISCOVERY_STATUSES.join(', ')}` });
        return;
      }
      params.push(status);
      where.push(`status = $${params.length}`);
    }

    const sortColumns: Record<string, string> = {
      discovered_at: 'discovered_at',
      threat: 'threat_score',
      opportunity: 'opportunity_score',
    };
    const sortKey = req.query.sort === undefined ? 'discovered_at' : String(req.query.sort);
    if (!(sortKey in sortColumns)) {
      res.status(400).json({ error: 'sort must be one of: discovered_at, threat, opportunity' });
      return;
    }
    const dirKey = req.query.dir === undefined ? 'desc' : String(req.query.dir).toLowerCase();
    if (dirKey !== 'asc' && dirKey !== 'desc') {
      res.status(400).json({ error: 'dir must be asc or desc' });
      return;
    }
    const orderBy = `${sortColumns[sortKey]} ${dirKey.toUpperCase()}, id DESC`;

    if (req.query.mark !== undefined) {
      if (String(req.query.mark) !== 'review') {
        res.status(400).json({ error: 'mark must be review' });
        return;
      }
      where.push(`m.state = 'review'`);
    }

    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const markJoin = `LEFT JOIN discovery_marks m ON m.discovery_id = discoveries.id AND m.state = 'review'`;
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM discoveries ${markJoin} ${whereClause}`,
      params
    );

    params.push(limit, offset);
    const result = await pool.query(
      `SELECT id, source, url, title, description, stars, forks, upvotes, comments,
              discovered_at, intelligence_level, threat_score, opportunity_score, status,
              reasoning, recommended_action, should_analyze_deep, assessed_model, assessed_at,
              m.state AS mark
       FROM discoveries
       ${markJoin}
       ${whereClause}
       ORDER BY ${orderBy}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      items: result.rows,
      page,
      limit,
      total: countResult.rows[0]?.count || 0,
    });
  });

  app.get('/api/v1/discoveries/:id', async (req: Request, res: Response) => {
    const pool = getPool();
    const discoveryId = Number.parseInt(String(req.params.id), 10);
    const discovery = await pool.query(
      `SELECT d.*, m.state AS mark, m.note AS mark_note
       FROM discoveries d
       LEFT JOIN discovery_marks m ON m.discovery_id = d.id AND m.state = 'review'
       WHERE d.id = $1`,
      [discoveryId]
    );

    if (discovery.rows.length === 0) {
      res.status(404).json({ error: 'Discovery not found' });
      return;
    }

    const deepAnalysis = await pool.query(
      `SELECT * FROM deep_analyses WHERE discovery_id = $1 ORDER BY analyzed_at DESC LIMIT 1`,
      [discoveryId]
    );

    res.json({
      ...discovery.rows[0],
      deepAnalysis: deepAnalysis.rows[0] || null,
    });
  });

  app.get('/api/v1/reports/deep-analyses', async (_req: Request, res: Response) => {
    const pool = getPool();
    const result = await pool.query(
      `SELECT da.id, da.discovery_id, da.analyzed_at, da.total_loc, da.file_count,
              da.frameworks, da.architecture_pattern, da.ai_competitive_analysis,
              d.title, d.source, d.url
       FROM deep_analyses da
       JOIN discoveries d ON d.id = da.discovery_id
       ORDER BY da.analyzed_at DESC
       LIMIT 20`
    );
    res.json(result.rows);
  });

  app.use('/api/v1/proposals', createProposalReadRouter());

  app.get('/api/v1/sources', async (_req: Request, res: Response) => {
    const pool = getPool();
    const result = await pool.query(SOURCE_HEALTH_SQL);
    res.json(result.rows);
  });

  app.get('/api/v1/jobs', async (req: Request, res: Response) => {
    const pool = getPool();
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (req.query.source !== undefined) {
      params.push(String(req.query.source));
      where.push(`source = $${params.length}`);
    }
    if (req.query.status !== undefined) {
      params.push(String(req.query.status));
      where.push(`status = $${params.length}`);
    }
    if (req.query.before !== undefined) {
      const before = new Date(String(req.query.before));
      if (Number.isNaN(before.getTime())) {
        res.status(400).json({ error: 'before must be an ISO 8601 timestamp' });
        return;
      }
      params.push(before.toISOString());
      where.push(`started_at < $${params.length}::timestamptz`);
    }
    const limit = Math.min(100, Math.max(1, toInt(req.query.limit as string, 20)));
    params.push(limit);
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT ${JOB_COLUMNS}
       FROM scan_jobs
       ${whereClause}
       ORDER BY started_at DESC, id DESC
       LIMIT $${params.length}`,
      params
    );
    res.json(result.rows);
  });

  // ─── Admin auth middleware ────────────────────────────────────────
  // ──────────────────── Admin rate limiter ────────────────────
  const adminRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' },
  });
  // UPG-02: /api/v1/scanners shares the admin limiter (one budget) and key.
  app.use(ADMIN_PREFIXES, adminRateLimiter);

  app.use(ADMIN_PREFIXES, (req: Request, res: Response, next) => {
    const apiKey = process.env.API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: 'Admin endpoints disabled: API_KEY env var not configured' });
      return;
    }
    const provided = req.headers['x-api-key'] ?? req.headers['authorization']?.replace(/^Bearer\s+/i, '');
    if (provided !== apiKey) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  });

  const scannerStore = appDeps.scanners?.store ?? new ScannerConfigStore();
  app.use('/api/v1/scanners', createScannerRouter(appDeps.scanners ?? { store: scannerStore }));

  app.post('/api/v1/admin/scans', async (req: Request, res: Response) => {
    // UPG-03: any configured scanner id (built-in or operator-defined).
    const source = req.body?.source;
    if (typeof source !== 'string' || source.length === 0) {
      res.status(400).json({ error: 'source must be a configured scanner id' });
      return;
    }
    const stored = await scannerStore.get(source);
    if (!stored) {
      res.status(400).json({ error: `source must be a configured scanner id; "${source}" is not configured` });
      return;
    }

    const pool = getPool();
    const jobId = `${source}-${Date.now()}`;
    await pool.query(
      `INSERT INTO scan_jobs (id, source, status, started_at) VALUES ($1, $2, 'queued', NOW())`,
      [jobId, source]
    );

    void runScan(stored, jobId);

    res.status(202).json({
      id: jobId,
      status: 'queued',
      source,
    });
  });

  // GL-33: terminal, one-way status transition. Archiving an already-
  // archived discovery is idempotent (200, not 404/409) so retries are safe.
  app.patch('/api/v1/admin/discoveries/:id/archive', async (req: Request, res: Response) => {
    const pool = getPool();
    const discoveryId = Number.parseInt(String(req.params.id), 10);
    if (!Number.isInteger(discoveryId)) {
      res.status(400).json({ error: 'id must be an integer' });
      return;
    }

    // The event row and the status change are one statement, so they cannot
    // disagree. An already-archived row writes no event and stays idempotent.
    const result = await pool.query(
      `WITH prev AS (SELECT id, status FROM discoveries WHERE id = $1 FOR UPDATE),
            ev AS (
              INSERT INTO discovery_events (discovery_id, event_type, previous_state, new_state)
              SELECT id, 'archive', status, 'archived' FROM prev WHERE status <> 'archived'
              RETURNING 1
            ),
            upd AS (UPDATE discoveries SET status = 'archived' WHERE id IN (SELECT id FROM prev) RETURNING id, status)
       SELECT id, status FROM upd`,
      [discoveryId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Discovery not found' });
      return;
    }

    res.json(result.rows[0]);
  });

  // Console writes (C-10, C-11): behind the admin key and limiter above.
  app.use('/api/v1/admin', createConsoleAdminRouter());

  // Event feed and filter drops (C-15): reads, behind the admin key.
  app.use('/api/v1/admin', createEventsRouter());

  // Proposal lifecycle (C-12): behind the admin key and limiter.
  app.use('/api/v1/admin/proposals', createProposalAdminRouter());

  // ─── Settings endpoints (DEC-20261223-007) ────────────────────────
  // The registry (src/config/registry.ts) is the contract: a key is listed and
  // writable only if running code reads it. See docs/engineering-spec/settings-contract.md.
  const settings =
    appDeps.settings ??
    new SettingsService({ query: (sql, params) => getPool().query(sql, params), connect: () => getPool().connect() });
  app.use('/api/v1/admin/settings', createSettingsRouter(settings));

  // Model slot test (DEC-20261224-002): one tiny request to what a slot resolves to.
  app.use('/api/v1/admin/llm', createLlmRouter());

  /**
   * GET /api/v1/admin/config (deprecated, use /api/v1/admin/settings)
   * Compatibility projection for the pre-registry dashboard: registry keys only,
   * value = what the API process is running, secrets masked.
   */
  app.get('/api/v1/admin/config', async (_req: Request, res: Response) => {
    res.set('Deprecation', 'true');
    const view = await settings.view();
    res.json(
      view.settings.map((s) => {
        const running = s.runtime.api;
        const shown = s.secret ? (running?.set ? SECRET_MASK : '') : running?.value ?? s.stored?.value ?? s.default ?? '';
        return {
          key: s.key,
          value: shown,
          secret: s.secret,
          description: s.description,
          updatedAt: s.stored?.updatedAt ?? view.generatedAt,
        };
      }),
    );
  });

  /**
   * PATCH /api/v1/admin/config (deprecated, use PATCH /api/v1/admin/settings)
   * Body { "KEY": "value" }. Keys whose value matches what is already shown, and
   * masked secrets, are skipped. Anything else must be a writable registry key
   * with a valid value or the whole request is rejected with 422 and nothing is
   * written: unlike before, a save either takes effect or says why not.
   */
  app.patch('/api/v1/admin/config', async (req: Request, res: Response) => {
    res.set('Deprecation', 'true');
    const updates = req.body as Record<string, unknown>;
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      res.status(400).json({ error: 'Body must be a flat key/value object' });
      return;
    }
    const view = await settings.view();
    const shown = new Map(view.settings.map((s) => [s.key, s.runtime.api?.value ?? s.stored?.value ?? s.default ?? '']));
    const skipped: string[] = [];
    const changes: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updates)) {
      if (value === SECRET_MASK || (shown.has(key) && shown.get(key) === value)) {
        skipped.push(key);
        continue;
      }
      changes[key] = value;
    }
    try {
      const result = await settings.update(changes);
      res.json({ ok: true, updated: result.changed.map((c) => c.key), skipped: [...skipped, ...result.unchanged] });
    } catch (error) {
      if (error instanceof SettingsRejectedError) {
        res.status(422).json({ error: error.message, errors: error.errors });
        return;
      }
      throw error;
    }
  });

  return app;
}
