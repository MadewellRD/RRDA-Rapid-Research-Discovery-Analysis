import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getPool } from '../database/pool.js';

/**
 * Console stage 4 reads (C-15, DEC-20261223-008). Mounted under /api/v1/admin,
 * behind the admin key and limiter.
 *
 *   GET /events        one feed over every append-only record the system keeps:
 *                      discovery marks and archives, proposal status changes,
 *                      setting changes and Innovation Agent cycles
 *   GET /filter-drops  the items the keyword relevance filter dropped
 *
 * Both read tables that only the pipeline and the console's own writes append
 * to. Secret setting values are never in the audit table and are not
 * synthesised here.
 */

export const EVENT_TYPES = [
  'discovery.mark',
  'discovery.archive',
  'proposal.status',
  'config.change',
  'agent.cycle',
] as const;
export const EVENT_GROUPS = ['discovery', 'proposal', 'config', 'agent'] as const;
export const EVENTS_DEFAULT_LIMIT = 50;
export const EVENTS_MAX_LIMIT = 200;

const eventsQuery = z.object({
  type: z.enum([...EVENT_TYPES, ...EVENT_GROUPS]).optional(),
  before: z.string().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(EVENTS_MAX_LIMIT).default(EVENTS_DEFAULT_LIMIT),
});

const dropsQuery = z.object({
  source: z.string().min(1).max(100).optional(),
  before: z.string().min(1).max(300).optional(),
  limit: z.coerce.number().int().min(1).max(EVENTS_MAX_LIMIT).default(EVENTS_DEFAULT_LIMIT),
});

const isoDate = z.string().datetime({ offset: true });
const eventCursor = z.object({ at: isoDate, table: z.string().min(1).max(40), id: z.coerce.number().int().min(0) });

/** `before` is an ISO time, or the `nextBefore` of a previous page: `<iso>|<table>:<id>`. */
function parseEventCursor(raw: string): { at: string; table: string | null; id: number | null } | null {
  const [at, rest] = raw.split('|');
  if (rest === undefined) return isoDate.safeParse(at).success ? { at, table: null, id: null } : null;
  const [table, id] = rest.split(':');
  const parsed = eventCursor.safeParse({ at, table, id });
  return parsed.success ? parsed.data : null;
}

function invalid(res: Response, message: string): void {
  res.status(400).json({ error: message });
}

const EVENTS_SQL = `
  SELECT * FROM (
    SELECT 'discovery_events' AS tbl, id, created_at AS at,
           'discovery.' || event_type AS type, 'discovery' AS subject_kind, discovery_id::text AS subject_id,
           jsonb_build_object('previousState', previous_state, 'newState', new_state, 'note', note) AS detail
    FROM discovery_events
    UNION ALL
    SELECT 'proposal_events', id, created_at, 'proposal.status', 'proposal', proposal_id::text,
           jsonb_build_object('previousStatus', previous_status, 'newStatus', new_status, 'note', note)
    FROM proposal_events
    UNION ALL
    SELECT 'config_audit', id, changed_at, 'config.change', 'setting', key,
           jsonb_build_object('action', action, 'secret', secret, 'actor', actor,
                              'oldValue', CASE WHEN secret THEN NULL ELSE old_value END,
                              'newValue', CASE WHEN secret THEN NULL ELSE new_value END)
    FROM config_audit
    UNION ALL
    SELECT 'agent_cycles', id, finished_at, 'agent.cycle', 'agent', 'innovation',
           jsonb_build_object('outcome', outcome, 'reason', reason, 'error', error, 'proposalId', proposal_id,
                              'considered', discoveries_considered, 'clusters', clusters, 'startedAt', started_at)
    FROM agent_cycles
  ) e`;

export function createEventsRouter(): Router {
  const router = Router();

  // C-15: the feed, newest first. Ties on time break on table then id, so a
  // page boundary never drops or repeats a row.
  router.get('/events', async (req: Request, res: Response) => {
    const q = eventsQuery.safeParse(req.query);
    if (!q.success) return invalid(res, `Invalid query: ${q.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.data.type) {
      params.push(q.data.type);
      where.push(`(e.type = $${params.length} OR e.type LIKE $${params.length} || '.%')`);
    }
    if (q.data.before) {
      const cursor = parseEventCursor(q.data.before);
      if (!cursor) return invalid(res, 'before must be an ISO 8601 time with offset, or the nextBefore of an earlier page');
      params.push(cursor.at);
      if (cursor.table === null) {
        where.push(`e.at < $${params.length}::timestamptz`);
      } else {
        params.push(cursor.table, cursor.id);
        where.push(`(e.at, e.tbl, e.id) < ($${params.length - 2}::timestamptz, $${params.length - 1}::text, $${params.length}::bigint)`);
      }
    }
    params.push(q.data.limit + 1);
    const result = await getPool().query(
      `${EVENTS_SQL}
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY e.at DESC, e.tbl DESC, e.id DESC
       LIMIT $${params.length}`,
      params
    );
    const rows = result.rows as Array<{ tbl: string; id: string | number; at: Date | string; type: string; subject_kind: string; subject_id: string; detail: unknown }>;
    const page = rows.slice(0, q.data.limit);
    const iso = (v: Date | string) => new Date(v).toISOString();
    const last = page[page.length - 1];
    res.json({
      items: page.map((r) => ({
        key: `${r.tbl}:${r.id}`,
        type: r.type,
        at: iso(r.at),
        subjectKind: r.subject_kind,
        subjectId: r.subject_id,
        detail: r.detail,
      })),
      nextBefore: rows.length > q.data.limit && last ? `${iso(last.at)}|${last.tbl}:${last.id}` : null,
    });
  });

  router.get('/filter-drops', async (req: Request, res: Response) => {
    const q = dropsQuery.safeParse(req.query);
    if (!q.success) return invalid(res, `Invalid query: ${q.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.data.source) {
      params.push(q.data.source);
      where.push(`source = $${params.length}`);
    }
    if (q.data.before) {
      const [at, rest] = q.data.before.split('|');
      if (!isoDate.safeParse(at).success) return invalid(res, 'before must be an ISO 8601 time with offset, or the nextBefore of an earlier page');
      params.push(at);
      if (rest === undefined) {
        where.push(`last_dropped_at < $${params.length}::timestamptz`);
      } else {
        const sep = rest.lastIndexOf(':');
        if (sep < 1) return invalid(res, 'before is malformed');
        params.push(rest.slice(0, sep), rest.slice(sep + 1));
        where.push(`(last_dropped_at, source, url_md5) < ($${params.length - 2}::timestamptz, $${params.length - 1}::text, $${params.length}::text)`);
      }
    }
    params.push(q.data.limit + 1);
    const result = await getPool().query(
      `SELECT source, url_md5, url, title, scanner_id, first_dropped_at, last_dropped_at, drop_count
       FROM scan_filter_drops
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY last_dropped_at DESC, source DESC, url_md5 DESC
       LIMIT $${params.length}`,
      params
    );
    const rows = result.rows as Array<{ source: string; url_md5: string; url: string; title: string; scanner_id: string; first_dropped_at: Date | string; last_dropped_at: Date | string; drop_count: number }>;
    const page = rows.slice(0, q.data.limit);
    const iso = (v: Date | string) => new Date(v).toISOString();
    const last = page[page.length - 1];
    res.json({
      items: page.map((r) => ({
        source: r.source,
        url: r.url,
        title: r.title,
        scannerId: r.scanner_id,
        firstDroppedAt: iso(r.first_dropped_at),
        lastDroppedAt: iso(r.last_dropped_at),
        dropCount: r.drop_count,
      })),
      nextBefore: rows.length > q.data.limit && last ? `${iso(last.last_dropped_at)}|${last.source}:${last.url_md5}` : null,
    });
  });

  return router;
}
