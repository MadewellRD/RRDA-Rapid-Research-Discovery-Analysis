import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';
import { TRANSITIONS, PROPOSAL_STATUSES } from '../server/proposalRoutes.js';

/**
 * Proposal reads and the C-12 lifecycle against a real Postgres (PGlite) with
 * the repository's migrations applied: real transactions, constraints and the
 * append-only trigger on proposal_events.
 */

const holder: { db: PGlite | null } = { db: null };

vi.mock('pg', () => {
  const run = (text: string, params?: unknown[]) => runQuery(holder.db as PGlite, text, params);
  class MockPool {
    query = run;
    connect = async () => ({ query: run, release: vi.fn() });
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const ORIGINAL_ENV = { ...process.env };
const KEY = 'test-admin-key';

async function seed(db: PGlite, status = 'proposed', name = 'P'): Promise<number> {
  const r = await db.query<{ id: number }>(
    `INSERT INTO innovation_proposals (name, concept, status, novelty_score)
     VALUES ($1, 'a concept', $2, 7) RETURNING id`,
    [name, status]
  );
  return r.rows[0].id;
}

const events = async (db: PGlite, id: number) =>
  (
    await db.query<{ previous_status: string; new_status: string; note: string | null }>(
      `SELECT previous_status, new_status, note FROM proposal_events WHERE proposal_id = $1 ORDER BY id`,
      [id]
    )
  ).rows;

describe('proposal lifecycle (C-12)', () => {
  let db: PGlite;
  let app: import('express').Express;

  beforeAll(async () => {
    db = await createMigratedDb();
    holder.db = db;
  }, 120_000);

  afterAll(async () => {
    await db.close();
    process.env = { ...ORIGINAL_ENV };
  });

  beforeEach(async () => {
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', API_KEY: KEY };
    await db.exec('TRUNCATE innovation_proposals CASCADE');
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  const patch = (id: number | string, body: unknown, key: string | null = KEY) => {
    const r = request(app).patch(`/api/v1/admin/proposals/${id}`);
    return (key ? r.set('x-api-key', key) : r).send(body as object);
  };

  describe('reads', () => {
    it('keeps the default list shape and filters by status', async () => {
      await seed(db, 'proposed', 'a');
      await seed(db, 'accepted', 'b');
      const all = await request(app).get('/api/v1/proposals');
      expect(all.status).toBe(200);
      expect(Array.isArray(all.body)).toBe(true);
      expect(all.body).toHaveLength(2);
      expect(Object.keys(all.body[0])).toEqual(
        expect.arrayContaining(['id', 'name', 'concept', 'novelty_score', 'reasoning', 'status', 'created_at'])
      );
      const only = await request(app).get('/api/v1/proposals?status=accepted');
      expect(only.body.map((p: { name: string }) => p.name)).toEqual(['b']);
    });

    it('rejects an unknown status and an out-of-range limit', async () => {
      expect((await request(app).get('/api/v1/proposals?status=done')).status).toBe(400);
      expect((await request(app).get('/api/v1/proposals?limit=101')).status).toBe(400);
    });

    it('returns one proposal with its allowed transitions and events', async () => {
      const id = await seed(db);
      await patch(id, { status: 'in_review', note: 'worth a look' });
      const r = await request(app).get(`/api/v1/proposals/${id}`);
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('in_review');
      expect(r.body.allowedTransitions).toEqual(['accepted', 'archived']);
      expect(r.body.events).toHaveLength(1);
      expect(r.body.events[0]).toMatchObject({ previousStatus: 'proposed', newStatus: 'in_review', note: 'worth a look' });
    });

    it('404s a missing proposal and 400s a bad id', async () => {
      expect((await request(app).get('/api/v1/proposals/999999')).status).toBe(404);
      expect((await request(app).get('/api/v1/proposals/abc')).status).toBe(400);
    });
  });

  describe('transitions', () => {
    it('requires the admin key', async () => {
      const id = await seed(db);
      expect((await patch(id, { status: 'in_review' }, null)).status).toBe(401);
      expect((await patch(id, { status: 'in_review' }, 'wrong')).status).toBe(401);
      expect(await events(db, id)).toHaveLength(0);
    });

    it('walks proposed to in_review to accepted to archived, one event each', async () => {
      const id = await seed(db);
      for (const [to, from] of [
        ['in_review', 'proposed'],
        ['accepted', 'in_review'],
        ['archived', 'accepted'],
      ] as const) {
        const r = await patch(id, { status: to });
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ id, previousStatus: from, status: to });
      }
      expect((await events(db, id)).map((e) => `${e.previous_status}>${e.new_status}`)).toEqual([
        'proposed>in_review',
        'in_review>accepted',
        'accepted>archived',
      ]);
    });

    it('allows proposed to archived and in_review to archived', async () => {
      const a = await seed(db, 'proposed');
      const b = await seed(db, 'in_review');
      expect((await patch(a, { status: 'archived' })).status).toBe(200);
      expect((await patch(b, { status: 'archived' })).status).toBe(200);
    });

    it('refuses every transition the state machine does not list, with the allowed set', async () => {
      for (const from of PROPOSAL_STATUSES) {
        for (const to of ['in_review', 'accepted', 'archived'] as const) {
          if ((TRANSITIONS[from] as readonly string[]).includes(to)) continue;
          const id = await seed(db, from);
          const r = await patch(id, { status: to });
          expect(r.status, `${from} to ${to}`).toBe(409);
          expect(r.body.status).toBe(from);
          expect(r.body.allowedTransitions).toEqual([...TRANSITIONS[from]]);
          expect(await events(db, id)).toHaveLength(0);
          const row = await db.query<{ status: string }>('SELECT status FROM innovation_proposals WHERE id = $1', [id]);
          expect(row.rows[0].status).toBe(from);
        }
      }
    });

    it('treats archived as terminal and a repeated move as a 409, never a second event', async () => {
      const id = await seed(db, 'proposed');
      expect((await patch(id, { status: 'in_review' })).status).toBe(200);
      expect((await patch(id, { status: 'in_review' })).status).toBe(409);
      expect(await events(db, id)).toHaveLength(1);
    });

    it('stores a trimmed note, drops an empty one, and rejects one over 500 characters', async () => {
      const a = await seed(db);
      const r = await patch(a, { status: 'in_review', note: '  keep for Q1  ' });
      expect(r.body.note).toBe('keep for Q1');
      const b = await seed(db);
      const e = await patch(b, { status: 'archived', note: '   ' });
      expect(e.body.note).toBeNull();
      const c = await seed(db);
      expect((await patch(c, { status: 'archived', note: 'x'.repeat(501) })).status).toBe(400);
      expect(await events(db, c)).toHaveLength(0);
    });

    it('validates the body strictly', async () => {
      const id = await seed(db);
      expect((await patch(id, {})).status).toBe(400);
      expect((await patch(id, { status: 'proposed' })).status).toBe(400);
      expect((await patch(id, { status: 'in_review', extra: 1 })).status).toBe(400);
      expect((await patch('abc', { status: 'in_review' })).status).toBe(400);
    });

    it('404s a missing proposal', async () => {
      expect((await patch(999999, { status: 'in_review' })).status).toBe(404);
    });
  });

  describe('append-only event table', () => {
    it('refuses UPDATE and DELETE', async () => {
      const id = await seed(db);
      await patch(id, { status: 'in_review' });
      await expect(db.exec(`UPDATE proposal_events SET note = 'x'`)).rejects.toThrow(/append-only/);
      await expect(db.exec(`DELETE FROM proposal_events`)).rejects.toThrow(/append-only/);
      expect(await events(db, id)).toHaveLength(1);
    });
  });
});
