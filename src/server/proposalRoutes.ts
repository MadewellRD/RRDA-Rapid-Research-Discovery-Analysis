import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getPool } from '../database/pool.js';

/**
 * Proposal reads and the lifecycle write (C-12, DEC-20261223-008).
 *
 * The state machine is the one ratified in the contract:
 *   proposed  -> in_review, archived
 *   in_review -> accepted, archived
 *   accepted  -> archived
 * Anything else is a 409. archived is terminal. Every change appends one row
 * to proposal_events in the same transaction.
 */

export const PROPOSAL_STATUSES = ['proposed', 'in_review', 'accepted', 'archived'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const TRANSITIONS: Readonly<Record<ProposalStatus, readonly ProposalStatus[]>> = {
  proposed: ['in_review', 'archived'],
  in_review: ['accepted', 'archived'],
  accepted: ['archived'],
  archived: [],
};

export const PROPOSAL_NOTE_MAX = 500;
export const PROPOSAL_LIST_DEFAULT_LIMIT = 20;
export const PROPOSAL_LIST_MAX_LIMIT = 100;

const COLUMNS = `id, name, concept, problem_statement, inspiration_sources, target_users,
                 capabilities, novelty_score, reasoning, status, created_at`;

/** Discoveries the agent was shown when it wrote a proposal (G-04). Empty for proposals that predate the link. */
const EVIDENCE_LIST_MAX = 10;
const evidenceSql = (limit: number | null) => `(
  SELECT COALESCE(json_agg(e ORDER BY e.threat DESC NULLS LAST, e.id), '[]'::json) FROM (
    SELECT d.id, d.title, d.url, d.source, d.intelligence_level AS level,
           d.threat_score AS threat, d.opportunity_score AS opportunity, pd.cluster_theme AS theme
    FROM proposal_discoveries pd JOIN discoveries d ON d.id = pd.discovery_id
    WHERE pd.proposal_id = innovation_proposals.id
    ORDER BY d.threat_score DESC NULLS LAST, d.id
    ${limit === null ? '' : `LIMIT ${limit}`}
  ) e
) AS evidence`;
const EVIDENCE_COUNT = `(SELECT COUNT(*)::int FROM proposal_discoveries pd WHERE pd.proposal_id = innovation_proposals.id) AS evidence_count`;

const listQuery = z.object({
  status: z.enum(PROPOSAL_STATUSES).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
  limit: z.coerce.number().int().min(1).max(PROPOSAL_LIST_MAX_LIMIT).default(PROPOSAL_LIST_DEFAULT_LIMIT),
});
const idParam = z.object({ id: z.coerce.number().int().positive() });
const patchBody = z
  .object({
    status: z.enum(['in_review', 'accepted', 'archived']),
    note: z.string().trim().max(PROPOSAL_NOTE_MAX).nullable().optional(),
  })
  .strict();

function invalid(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: 'Invalid request', details: error.issues });
}

function allowedFrom(status: string): ProposalStatus[] {
  return [...(TRANSITIONS[status as ProposalStatus] ?? [])];
}

/** Public reads. Mounted at /api/v1/proposals. */
export function createProposalReadRouter(): Router {
  const router = Router();

  // The default response (an array, newest first, 20) is unchanged. status,
  // order and limit are additive.
  router.get('/', async (req: Request, res: Response) => {
    const q = listQuery.safeParse(req.query);
    if (!q.success) return invalid(res, q.error);
    const params: unknown[] = [];
    let where = '';
    if (q.data.status) {
      params.push(q.data.status);
      where = `WHERE status = $${params.length}`;
    }
    params.push(q.data.limit);
    const dir = q.data.order === 'asc' ? 'ASC' : 'DESC';
    const result = await getPool().query(
      `SELECT ${COLUMNS}, ${evidenceSql(EVIDENCE_LIST_MAX)}, ${EVIDENCE_COUNT} FROM innovation_proposals ${where}
       ORDER BY created_at ${dir}, id ${dir}
       LIMIT $${params.length}`,
      params
    );
    res.json(result.rows);
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return invalid(res, p.error);
    const pool = getPool();
    const found = await pool.query(
      `SELECT ${COLUMNS}, ${evidenceSql(null)}, ${EVIDENCE_COUNT} FROM innovation_proposals WHERE id = $1`,
      [p.data.id]
    );
    if (found.rows.length === 0) {
      res.status(404).json({ error: 'Proposal not found' });
      return;
    }
    const events = await pool.query(
      `SELECT previous_status, new_status, note, created_at FROM proposal_events WHERE proposal_id = $1 ORDER BY id`,
      [p.data.id]
    );
    res.json({
      ...found.rows[0],
      allowedTransitions: allowedFrom(found.rows[0].status),
      events: events.rows.map((e) => ({
        previousStatus: e.previous_status,
        newStatus: e.new_status,
        note: e.note,
        createdAt: e.created_at,
      })),
    });
  });

  return router;
}

/** Admin write. Mounted at /api/v1/admin/proposals, behind the admin key and limiter. */
export function createProposalAdminRouter(): Router {
  const router = Router();

  router.patch('/:id', async (req: Request, res: Response) => {
    const p = idParam.safeParse(req.params);
    if (!p.success) return invalid(res, p.error);
    const body = patchBody.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);

    const id = p.data.id;
    const target = body.data.status;
    const note = body.data.note && body.data.note.length > 0 ? body.data.note : null;

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(`SELECT status FROM innovation_proposals WHERE id = $1 FOR UPDATE`, [id]);
      if (found.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Proposal not found' });
        return;
      }
      const current: string = found.rows[0].status;
      const allowed = allowedFrom(current);
      if (!allowed.includes(target)) {
        await client.query('ROLLBACK');
        res.status(409).json({
          error:
            allowed.length === 0
              ? `A ${current} proposal cannot change status`
              : `A ${current} proposal can only move to ${allowed.join(' or ')}, not ${target}`,
          status: current,
          allowedTransitions: allowed,
        });
        return;
      }
      await client.query(`UPDATE innovation_proposals SET status = $2 WHERE id = $1`, [id, target]);
      const event = await client.query(
        `INSERT INTO proposal_events (proposal_id, previous_status, new_status, note)
         VALUES ($1, $2, $3, $4) RETURNING created_at`,
        [id, current, target, note]
      );
      await client.query('COMMIT');
      res.json({
        id,
        previousStatus: current,
        status: target,
        note,
        changedAt: event.rows[0].created_at,
        allowedTransitions: allowedFrom(target),
      });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  return router;
}
