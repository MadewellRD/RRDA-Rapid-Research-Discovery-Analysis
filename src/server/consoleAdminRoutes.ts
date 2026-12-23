import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getPool } from '../database/pool.js';

/**
 * Console write endpoints (C-10 marks, C-11 bulk archive, DEC-20261223-008).
 * Mounted under /api/v1/admin, behind the admin key and limiter in app.ts.
 *
 * Every state change appends one row to discovery_events inside the same
 * transaction as the change, so the trail and the state cannot disagree.
 * Archiving is one-way (GL-33): there is no restore path here.
 */

export const BULK_ARCHIVE_MAX = 200;
export const MARK_NOTE_MAX = 500;

const idParam = z.object({ id: z.coerce.number().int().positive() });

const markBody = z
  .object({
    state: z.enum(['review', 'none']),
    note: z.string().trim().max(MARK_NOTE_MAX).nullable().optional(),
  })
  .strict();

const archiveBody = z
  .object({ ids: z.array(z.number().int().positive()).min(1).max(BULK_ARCHIVE_MAX) })
  .strict();

function invalid(res: Response, error: z.ZodError): void {
  res.status(400).json({ error: 'Invalid request', details: error.issues });
}

export function createConsoleAdminRouter(): Router {
  const router = Router();

  // C-10: set or clear the operator's review mark on one discovery.
  router.put('/discoveries/:id/mark', async (req: Request, res: Response) => {
    const params = idParam.safeParse(req.params);
    if (!params.success) return invalid(res, params.error);
    const body = markBody.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);

    const id = params.data.id;
    const state = body.data.state;
    const note = body.data.note && body.data.note.length > 0 ? body.data.note : null;

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(`SELECT status FROM discoveries WHERE id = $1 FOR UPDATE`, [id]);
      if (found.rows.length === 0) {
        await client.query('ROLLBACK');
        res.status(404).json({ error: 'Discovery not found' });
        return;
      }
      if (found.rows[0].status === 'archived') {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Archived discoveries cannot be marked' });
        return;
      }

      const current = await client.query(`SELECT state, note, updated_at FROM discovery_marks WHERE discovery_id = $1`, [id]);
      const previousState: string = current.rows[0]?.state ?? 'none';
      const previousNote: string | null = current.rows[0]?.note ?? null;

      if (previousState === state && previousNote === note && current.rows.length > 0) {
        await client.query('ROLLBACK');
        res.json({ discoveryId: id, state, note, updatedAt: current.rows[0].updated_at, changed: false });
        return;
      }
      if (current.rows.length === 0 && state === 'none' && note === null) {
        // Nothing to clear and nothing to record: no row, no event.
        await client.query('ROLLBACK');
        res.json({ discoveryId: id, state: 'none', note: null, updatedAt: null, changed: false });
        return;
      }

      const saved = await client.query(
        `INSERT INTO discovery_marks (discovery_id, state, note, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (discovery_id) DO UPDATE SET state = EXCLUDED.state, note = EXCLUDED.note, updated_at = NOW()
         RETURNING updated_at`,
        [id, state, note]
      );
      await client.query(
        `INSERT INTO discovery_events (discovery_id, event_type, previous_state, new_state, note)
         VALUES ($1, 'mark', $2, $3, $4)`,
        [id, previousState, state, note]
      );
      await client.query('COMMIT');
      res.json({ discoveryId: id, state, note, updatedAt: saved.rows[0].updated_at, changed: true });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  // C-11: archive up to 200 discoveries at once. Idempotent: ids that are
  // already archived or do not exist are reported, not treated as errors.
  router.post('/discoveries/archive', async (req: Request, res: Response) => {
    const body = archiveBody.safeParse(req.body);
    if (!body.success) return invalid(res, body.error);
    const ids = [...new Set(body.data.ids)];

    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      const found = await client.query(
        `SELECT id, status FROM discoveries WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
        [ids]
      );
      const byId = new Map<number, string>(found.rows.map((r) => [Number(r.id), String(r.status)]));
      const toArchive = ids.filter((id) => byId.has(id) && byId.get(id) !== 'archived');
      const alreadyArchived = ids.filter((id) => byId.get(id) === 'archived');
      const notFound = ids.filter((id) => !byId.has(id));

      if (toArchive.length > 0) {
        await client.query(
          `INSERT INTO discovery_events (discovery_id, event_type, previous_state, new_state)
           SELECT id, 'archive', status, 'archived' FROM discoveries WHERE id = ANY($1::int[])`,
          [toArchive]
        );
        await client.query(`UPDATE discoveries SET status = 'archived' WHERE id = ANY($1::int[])`, [toArchive]);
      }
      await client.query('COMMIT');
      res.json({ archived: toArchive, alreadyArchived, notFound });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });

  return router;
}
