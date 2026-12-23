import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';

/**
 * Console write endpoints (C-10 marks, C-11 bulk archive) against a real
 * Postgres (PGlite) with the repository's migrations applied, so the
 * transactions, constraints and the append-only trigger are the real ones.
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

async function seed(db: PGlite, n: number, status = 'analyzed'): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = await db.query<{ id: number }>(
      `INSERT INTO discoveries (source, url, title, intelligence_level, threat_score, opportunity_score, status)
       VALUES ('github', $1, $2, 'HIGH', 7, 7, $3) RETURNING id`,
      [`https://example.test/${Math.random()}`, `item ${i}`, status]
    );
    ids.push(r.rows[0].id);
  }
  return ids;
}

const events = async (db: PGlite, discoveryId?: number) =>
  (
    await db.query<{ discovery_id: number; event_type: string; previous_state: string | null; new_state: string; note: string | null }>(
      `SELECT discovery_id, event_type, previous_state, new_state, note FROM discovery_events
       ${discoveryId ? 'WHERE discovery_id = $1' : ''} ORDER BY id`,
      discoveryId ? [discoveryId] : []
    )
  ).rows;

describe('console write endpoints', () => {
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
    await db.exec('TRUNCATE discoveries, scan_jobs CASCADE');
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  const put = (id: number | string, body: unknown, key: string | null = KEY) => {
    const r = request(app).put(`/api/v1/admin/discoveries/${id}/mark`);
    return (key ? r.set('x-api-key', key) : r).send(body as object);
  };
  const bulk = (body: unknown, key: string | null = KEY) => {
    const r = request(app).post('/api/v1/admin/discoveries/archive');
    return (key ? r.set('x-api-key', key) : r).send(body as object);
  };

  describe('PUT /api/v1/admin/discoveries/:id/mark', () => {
    it('requires the admin key', async () => {
      const [id] = await seed(db, 1);
      expect((await put(id, { state: 'review' }, null)).status).toBe(401);
      expect((await put(id, { state: 'review' }, 'wrong')).status).toBe(401);
      expect(await events(db)).toEqual([]);
    });

    it('sets a mark, stores it, and appends one event', async () => {
      const [id] = await seed(db, 1);
      const res = await put(id, { state: 'review', note: '  check the license  ' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ discoveryId: id, state: 'review', note: 'check the license', changed: true });
      const row = await db.query(`SELECT state, note FROM discovery_marks WHERE discovery_id = $1`, [id]);
      expect(row.rows).toEqual([{ state: 'review', note: 'check the license' }]);
      expect(await events(db, id)).toEqual([
        { discovery_id: id, event_type: 'mark', previous_state: 'none', new_state: 'review', note: 'check the license' },
      ]);
    });

    it('is idempotent: the same mark again changes nothing and writes no event', async () => {
      const [id] = await seed(db, 1);
      await put(id, { state: 'review', note: 'x' });
      const again = await put(id, { state: 'review', note: 'x' });
      expect(again.status).toBe(200);
      expect(again.body.changed).toBe(false);
      expect(await events(db, id)).toHaveLength(1);
    });

    it('records a note edit as its own event, and clearing keeps the history', async () => {
      const [id] = await seed(db, 1);
      await put(id, { state: 'review', note: 'a' });
      await put(id, { state: 'review', note: 'b' });
      const cleared = await put(id, { state: 'none' });
      expect(cleared.body).toMatchObject({ state: 'none', note: null, changed: true });
      expect((await events(db, id)).map((e) => [e.previous_state, e.new_state, e.note])).toEqual([
        ['none', 'review', 'a'],
        ['review', 'review', 'b'],
        ['review', 'none', null],
      ]);
      // The cleared mark is a stored state, not a deleted row.
      expect((await db.query(`SELECT state FROM discovery_marks WHERE discovery_id = $1`, [id])).rows).toEqual([{ state: 'none' }]);
    });

    it('clearing a discovery that was never marked writes nothing', async () => {
      const [id] = await seed(db, 1);
      const res = await put(id, { state: 'none' });
      expect(res.status).toBe(200);
      expect(res.body.changed).toBe(false);
      expect((await db.query(`SELECT 1 FROM discovery_marks`)).rows).toHaveLength(0);
      expect(await events(db)).toEqual([]);
    });

    it('returns 404 for a missing discovery and 409 for an archived one', async () => {
      expect((await put(999999, { state: 'review' })).status).toBe(404);
      const [archived] = await seed(db, 1, 'archived');
      const res = await put(archived, { state: 'review' });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/archived/i);
    });

    it('validates the id and the body with a 400', async () => {
      const [id] = await seed(db, 1);
      for (const bad of [{}, { state: 'done' }, { state: 'review', note: 'x'.repeat(501) }, { state: 'review', extra: 1 }]) {
        expect((await put(id, bad)).status).toBe(400);
      }
      expect((await put('abc', { state: 'review' })).status).toBe(400);
      expect((await put(0, { state: 'review' })).status).toBe(400);
      expect(await events(db)).toEqual([]);
    });

    it('shows on the read endpoints: list field and filter, detail, and the overview count', async () => {
      const [a, b, c] = await seed(db, 3);
      await put(a, { state: 'review' });
      await put(b, { state: 'review', note: 'later' });
      await put(b, { state: 'none' });
      await bulk({ ids: [c] });
      await put(a, { state: 'review', note: 'still' });

      const list = await request(app).get('/api/v1/discoveries?mark=review');
      expect(list.body.items.map((i: { id: number }) => i.id)).toEqual([a]);
      expect(list.body.total).toBe(1);
      expect(list.body.items[0].mark).toBe('review');

      const all = await request(app).get('/api/v1/discoveries?sort=discovered_at&dir=asc');
      const marks = Object.fromEntries(all.body.items.map((i: { id: number; mark: string | null }) => [i.id, i.mark]));
      expect(marks).toEqual({ [a]: 'review', [b]: null, [c]: null });

      const detail = await request(app).get(`/api/v1/discoveries/${a}`);
      expect(detail.body.mark).toBe('review');
      expect(detail.body.mark_note).toBe('still');

      expect((await request(app).get('/api/v1/overview')).body.totals.markedForReview).toBe(1);
      expect((await request(app).get('/api/v1/discoveries?mark=other')).status).toBe(400);
    });

    it('an archived discovery stops counting as marked for review', async () => {
      const [id] = await seed(db, 1);
      await put(id, { state: 'review' });
      await bulk({ ids: [id] });
      expect((await request(app).get('/api/v1/overview')).body.totals.markedForReview).toBe(0);
    });
  });

  describe('POST /api/v1/admin/discoveries/archive', () => {
    it('requires the admin key', async () => {
      const [id] = await seed(db, 1);
      expect((await bulk({ ids: [id] }, null)).status).toBe(401);
      expect((await db.query(`SELECT status FROM discoveries WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'analyzed' });
    });

    it('archives the listed discoveries, reports the rest, and records one event per change', async () => {
      const [a, b] = await seed(db, 2);
      const [done] = await seed(db, 1, 'archived');
      const res = await bulk({ ids: [a, b, b, done, 999999] });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ archived: [a, b], alreadyArchived: [done], notFound: [999999] });
      expect((await db.query<{ id: number; status: string }>(`SELECT id, status FROM discoveries ORDER BY id`)).rows.every((r) => r.status === 'archived')).toBe(true);
      expect(await events(db)).toEqual([
        { discovery_id: a, event_type: 'archive', previous_state: 'analyzed', new_state: 'archived', note: null },
        { discovery_id: b, event_type: 'archive', previous_state: 'analyzed', new_state: 'archived', note: null },
      ]);
    });

    it('is idempotent: a repeat reports everything as already archived and adds no events', async () => {
      const ids = await seed(db, 3);
      await bulk({ ids });
      const again = await bulk({ ids });
      expect(again.body).toEqual({ archived: [], alreadyArchived: ids, notFound: [] });
      expect(await events(db)).toHaveLength(3);
    });

    it('accepts exactly 200 ids and rejects 201, an empty list, and bad ids', async () => {
      const ids = await seed(db, 200);
      expect((await bulk({ ids })).body.archived).toHaveLength(200);
      expect((await bulk({ ids: [...ids, 1_000_000] })).status).toBe(400);
      expect((await bulk({ ids: [] })).status).toBe(400);
      expect((await bulk({ ids: [1.5] })).status).toBe(400);
      expect((await bulk({ ids: ['1'] })).status).toBe(400);
      expect((await bulk({ ids: [1], extra: true })).status).toBe(400);
      expect((await bulk({})).status).toBe(400);
    });

    it('rolls back completely when anything in the batch fails', async () => {
      const [a] = await seed(db, 1);
      await db.exec(`CREATE FUNCTION boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END; $$ LANGUAGE plpgsql;
        CREATE TRIGGER boom_on_event BEFORE INSERT ON discovery_events FOR EACH ROW EXECUTE FUNCTION boom();`);
      try {
        const res = await bulk({ ids: [a] });
        expect(res.status).toBe(500);
        expect((await db.query(`SELECT status FROM discoveries WHERE id = $1`, [a])).rows[0]).toEqual({ status: 'analyzed' });
      } finally {
        await db.exec(`DROP TRIGGER boom_on_event ON discovery_events; DROP FUNCTION boom();`);
      }
    });
  });

  describe('PATCH /api/v1/admin/discoveries/:id/archive (existing endpoint)', () => {
    it('still archives and answers as before, now with an event, and stays idempotent', async () => {
      const [id] = await seed(db, 1);
      const first = await request(app).patch(`/api/v1/admin/discoveries/${id}/archive`).set('x-api-key', KEY);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ id, status: 'archived' });
      const second = await request(app).patch(`/api/v1/admin/discoveries/${id}/archive`).set('x-api-key', KEY);
      expect(second.body).toEqual({ id, status: 'archived' });
      expect(await events(db, id)).toHaveLength(1);
      expect((await request(app).patch('/api/v1/admin/discoveries/999999/archive').set('x-api-key', KEY)).status).toBe(404);
    });
  });

  describe('discovery_events is append-only', () => {
    it('refuses UPDATE and DELETE, even from a direct statement', async () => {
      const [id] = await seed(db, 1);
      await put(id, { state: 'review' });
      await expect(db.query(`UPDATE discovery_events SET new_state = 'none'`)).rejects.toThrow(/append-only/);
      await expect(db.query(`DELETE FROM discovery_events`)).rejects.toThrow(/append-only/);
      expect(await events(db)).toHaveLength(1);
    });
  });
});
