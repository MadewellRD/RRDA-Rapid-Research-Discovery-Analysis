import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getPool } from '../database/pool.js';
import { sourceFamily, sourceFilter } from './sourceFamily.js';

/**
 * Read-only aggregate endpoints for the operator console (C-01 to C-04 in
 * docs/engineering-spec/console-api-contract.md, DEC-20261223-008).
 *
 * Every value here is computed from rows that exist. Nothing is estimated, and
 * a row with no classification is reported as unscored, never given a level.
 */

export const INTELLIGENCE_LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE'] as const;
export const PLATE_DEFAULT_LIMIT = 2000;
export const PLATE_MAX_LIMIT = 5000;

/** Column list for scan_jobs rows, shared by every endpoint that returns a job. */
export const JOB_COLUMNS = `id, source, status, started_at AS "startedAt", completed_at AS "completedAt",
              discovered_count AS "discoveredCount", stored_count AS "storedCount", error`;

const overviewQuery = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});

const plateQuery = z.object({
  source: z.string().min(1).max(50).optional(),
  since: z.string().datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(PLATE_MAX_LIMIT).default(PLATE_DEFAULT_LIMIT),
  includeArchived: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const jobParams = z.object({ id: z.string().min(1).max(100) });

function badRequest(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: 'Invalid query parameters', details: error.issues });
}

export function createConsoleReadRouter(): Router {
  const router = Router();

  // C-01: one round trip for the home screen.
  router.get('/overview', async (req: Request, res: Response) => {
    const parsed = overviewQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { days } = parsed.data;
    const pool = getPool();

    const windowFilter = `discovered_at >= NOW() - make_interval(days => $1)`;

    const [totals, byLevel, byStatus, bySource, daily, latestJobs, asOf, cycleCounts, lastCycle, dropCounts] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS discoveries,
                COUNT(*) FILTER (WHERE intelligence_level IS NULL)::int AS unscored,
                (SELECT COUNT(*)::int FROM discovery_marks m JOIN discoveries d ON d.id = m.discovery_id
                  WHERE m.state = 'review' AND d.status <> 'archived') AS "markedForReview"
         FROM discoveries`
      ),
      pool.query(
        `SELECT COALESCE(intelligence_level, 'UNSCORED') AS level, COUNT(*)::int AS count
         FROM discoveries WHERE ${windowFilter} GROUP BY 1`,
        [days]
      ),
      pool.query(
        `SELECT status, COUNT(*)::int AS count FROM discoveries WHERE ${windowFilter} GROUP BY status`,
        [days]
      ),
      pool.query(
        `SELECT source, COUNT(*)::int AS count FROM discoveries WHERE ${windowFilter}
         GROUP BY source ORDER BY count DESC, source ASC`,
        [days]
      ),
      pool.query(
        `SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
                COALESCE(COUNT(x.id), 0)::int AS count,
                COALESCE(COUNT(x.id) FILTER (WHERE x.intelligence_level = 'CRITICAL'), 0)::int AS critical,
                COALESCE(MAX(x.threat_score), 0)::float8 AS "maxThreat"
         FROM generate_series(
                (date_trunc('day', NOW()) - make_interval(days => $1 - 1))::date,
                date_trunc('day', NOW())::date,
                interval '1 day'
              ) AS d(day)
         LEFT JOIN discoveries x ON date_trunc('day', x.discovered_at)::date = d.day
         GROUP BY d.day ORDER BY d.day ASC`,
        [days]
      ),
      pool.query(
        `SELECT DISTINCT ON (source) ${JOB_COLUMNS}
         FROM scan_jobs ORDER BY source, started_at DESC`
      ),
      pool.query(`SELECT to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS now`),
      pool.query(
        `SELECT outcome, COUNT(*)::int AS count FROM agent_cycles
         WHERE started_at >= NOW() - make_interval(days => $1) GROUP BY outcome`,
        [days]
      ),
      pool.query(
        `SELECT started_at, finished_at, outcome, reason, error, proposal_id
         FROM agent_cycles ORDER BY started_at DESC, id DESC LIMIT 1`
      ),
      pool.query(
        `SELECT source, COUNT(*)::int AS count FROM scan_filter_drops
         WHERE last_dropped_at >= NOW() - make_interval(days => $1)
         GROUP BY source ORDER BY count DESC, source ASC`,
        [days]
      ),
    ]);

    const levels: Record<string, number> = {};
    for (const level of INTELLIGENCE_LEVELS) levels[level] = 0;
    levels.UNSCORED = 0;
    for (const row of byLevel.rows) levels[row.level as string] = row.count as number;

    const statuses: Record<string, number> = { discovered: 0, analyzed: 0, archived: 0 };
    for (const row of byStatus.rows) statuses[row.status as string] = row.count as number;

    const cycleOutcomes: Record<string, number> = {
      proposed: 0,
      insufficient_signals: 0,
      no_concept: 0,
      duplicate: 0,
      failed: 0,
    };
    for (const row of cycleCounts.rows) cycleOutcomes[row.outcome as string] = row.count as number;

    res.json({
      asOf: asOf.rows[0].now,
      windowDays: days,
      totals: {
        discoveries: totals.rows[0].discoveries,
        unscored: totals.rows[0].unscored,
        markedForReview: totals.rows[0].markedForReview,
      },
      window: {
        byLevel: levels,
        byStatus: statuses,
        bySource: bySource.rows,
      },
      daily: daily.rows,
      latestJobs: latestJobs.rows,
      // Stage 4: what the Innovation Agent did and what the keyword filter dropped.
      agent: {
        cycles: Object.values(cycleOutcomes).reduce((a, b) => a + b, 0),
        byOutcome: cycleOutcomes,
        lastCycle: lastCycle.rows[0]
          ? {
              startedAt: new Date(lastCycle.rows[0].started_at).toISOString(),
              finishedAt: new Date(lastCycle.rows[0].finished_at).toISOString(),
              outcome: lastCycle.rows[0].outcome,
              reason: lastCycle.rows[0].reason,
              error: lastCycle.rows[0].error,
              proposalId: lastCycle.rows[0].proposal_id,
            }
          : null,
      },
      filter: {
        dropped: dropCounts.rows.reduce((sum: number, r: { count: number }) => sum + r.count, 0),
        bySource: dropCounts.rows,
      },
    });
  });

  // G-14: the sources that actually hold rows, grouped by scanner family, so a
  // filter can offer what exists. Public, like the other aggregate reads.
  router.get('/discoveries/sources', async (_req: Request, res: Response) => {
    const rows = await getPool().query(
      `SELECT source, COUNT(*)::int AS count FROM discoveries GROUP BY source ORDER BY count DESC, source ASC`
    );
    const families = new Map<string, { family: string; count: number; sources: Array<{ source: string; count: number }> }>();
    for (const r of rows.rows) {
      const source = String(r.source);
      const family = sourceFamily(source);
      const entry = families.get(family) ?? { family, count: 0, sources: [] };
      entry.count += Number(r.count);
      entry.sources.push({ source, count: Number(r.count) });
      families.set(family, entry);
    }
    res.json({ families: [...families.values()].sort((a, b) => b.count - a.count || a.family.localeCompare(b.family)) });
  });

  // C-02: every scored point for the plate, in a compact columnar layout.
  router.get('/discoveries/plate', async (req: Request, res: Response) => {
    const parsed = plateQuery.safeParse(req.query);
    if (!parsed.success) return badRequest(res, parsed.error);
    const { source, since, limit, includeArchived } = parsed.data;
    const pool = getPool();

    const where: string[] = ['intelligence_level IS NOT NULL'];
    const params: Array<string | number> = [];
    if (!includeArchived) where.push(`status <> 'archived'`);
    if (source) where.push(sourceFilter(source, params));
    if (since) {
      params.push(since);
      where.push(`discovered_at >= $${params.length}::timestamptz`);
    }
    const whereClause = `WHERE ${where.join(' AND ')}`;

    const total = await pool.query(
      `SELECT COUNT(*)::int AS count FROM discoveries ${whereClause}`,
      params
    );
    params.push(limit);
    const rows = await pool.query(
      `SELECT id, source, intelligence_level AS level,
              threat_score::float8 AS threat, opportunity_score::float8 AS opportunity,
              EXTRACT(EPOCH FROM discovered_at)::bigint AS epoch
       FROM discoveries ${whereClause}
       ORDER BY discovered_at DESC, id DESC
       LIMIT $${params.length}`,
      params
    );

    const sources: string[] = [];
    const points = rows.rows.map((r) => {
      let sourceIndex = sources.indexOf(r.source as string);
      if (sourceIndex === -1) sourceIndex = sources.push(r.source as string) - 1;
      const levelIndex = (INTELLIGENCE_LEVELS as readonly string[]).indexOf(r.level as string);
      return [Number(r.id), sourceIndex, levelIndex, r.threat, r.opportunity, Number(r.epoch)];
    });

    res.json({
      columns: ['id', 'sourceIndex', 'levelIndex', 'threat', 'opportunity', 'epochSeconds'],
      levels: INTELLIGENCE_LEVELS,
      sources,
      points,
      count: points.length,
      total: total.rows[0].count,
      truncated: total.rows[0].count > points.length,
    });
  });

  // C-04: one job, for deep links from the scanner health panel.
  router.get('/jobs/:id', async (req: Request, res: Response) => {
    const parsed = jobParams.safeParse(req.params);
    if (!parsed.success) return badRequest(res, parsed.error);
    const result = await getPool().query(`SELECT ${JOB_COLUMNS} FROM scan_jobs WHERE id = $1`, [
      parsed.data.id,
    ]);
    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json(result.rows[0]);
  });

  return router;
}
