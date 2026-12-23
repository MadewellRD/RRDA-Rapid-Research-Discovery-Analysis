import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';

/**
 * Console read endpoints (C-01 to C-04) against a real Postgres (PGlite) with
 * the repository's migrations applied. The SQL is exercised for what it
 * returns, not for the string it sends.
 */

const holder: { db: PGlite | null } = { db: null };

vi.mock('pg', () => {
  class MockPool {
    query = (text: string, params?: unknown[]) => runQuery(holder.db as PGlite, text, params);
    on = vi.fn();
    connect = async () => ({
      query: (text: string, params?: unknown[]) => runQuery(holder.db as PGlite, text, params),
      release: vi.fn(),
    });
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const ORIGINAL_ENV = { ...process.env };

async function insertDiscovery(
  db: PGlite,
  row: {
    source: string;
    title: string;
    level: string | null;
    threat: number;
    opportunity: number;
    status?: string;
    daysAgo?: number;
  }
) {
  await db.query(
    `INSERT INTO discoveries (source, url, title, intelligence_level, threat_score, opportunity_score, status, discovered_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, (NOW() AT TIME ZONE 'UTC') - make_interval(days => $8::int))`,
    [
      row.source,
      `https://example.test/${row.title}`,
      row.title,
      row.level,
      row.threat,
      row.opportunity,
      row.status ?? 'analyzed',
      row.daysAgo ?? 0,
    ]
  );
}

describe('console read endpoints', () => {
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
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test' };
    await db.exec('TRUNCATE discoveries, scan_jobs CASCADE');
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  describe('GET /api/v1/overview', () => {
    it('counts only rows that exist, splits unscored from scored, and zero-fills days', async () => {
      await insertDiscovery(db, {
        source: 'github',
        title: 'a',
        level: 'CRITICAL',
        threat: 9,
        opportunity: 8,
        daysAgo: 0,
      });
      await insertDiscovery(db, {
        source: 'github',
        title: 'b',
        level: 'LOW',
        threat: 2,
        opportunity: 3,
        daysAgo: 0,
      });
      await insertDiscovery(db, {
        source: 'hackernews',
        title: 'c',
        level: 'HIGH',
        threat: 7,
        opportunity: 6,
        daysAgo: 2,
      });
      await insertDiscovery(db, {
        source: 'arxiv',
        title: 'd',
        level: null,
        threat: 0,
        opportunity: 0,
        status: 'discovered',
        daysAgo: 2,
      });
      await insertDiscovery(db, {
        source: 'reddit',
        title: 'old',
        level: 'CRITICAL',
        threat: 9,
        opportunity: 9,
        daysAgo: 30,
      });

      const res = await request(app).get('/api/v1/overview?days=7');
      expect(res.status).toBe(200);
      expect(res.body.windowDays).toBe(7);
      expect(res.body.asOf).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
      expect(res.body.totals).toEqual({ discoveries: 5, unscored: 1, markedForReview: 0 });
      expect(res.body.window.byLevel).toEqual({
        CRITICAL: 1,
        HIGH: 1,
        MEDIUM: 0,
        LOW: 1,
        NOISE: 0,
        UNSCORED: 1,
      });
      expect(res.body.window.byStatus).toEqual({ discovered: 1, analyzed: 3, archived: 0 });
      expect(res.body.window.bySource).toEqual([
        { source: 'github', count: 2 },
        { source: 'arxiv', count: 1 },
        { source: 'hackernews', count: 1 },
      ]);

      expect(res.body.daily).toHaveLength(7);
      const counts = (res.body.daily as Array<{ count: number }>).map((d) => d.count);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(4);
      const today = res.body.daily[6];
      expect(today.count).toBe(2);
      expect(today.critical).toBe(1);
      expect(today.maxThreat).toBe(9);
      expect(res.body.daily.filter((d: { count: number }) => d.count === 0).length).toBe(5);
    });

    it('reports the latest job per source and nothing for a source with no jobs', async () => {
      await db.query(
        `INSERT INTO scan_jobs (id, source, status, started_at, discovered_count, stored_count) VALUES
         ('github-1','github','completed', NOW() - interval '2 hours', 10, 4),
         ('github-2','github','failed', NOW() - interval '1 hours', NULL, NULL),
         ('hn-1','hackernews','completed', NOW() - interval '3 hours', 5, 5)`
      );
      const res = await request(app).get('/api/v1/overview');
      const bySource = Object.fromEntries(
        (res.body.latestJobs as Array<{ source: string; id: string }>).map((j) => [j.source, j.id])
      );
      expect(bySource).toEqual({ github: 'github-2', hackernews: 'hn-1' });
    });

    it('rejects days outside 1 to 90 with a 400 that names the field', async () => {
      for (const bad of ['0', '91', 'abc']) {
        const res = await request(app).get(`/api/v1/overview?days=${bad}`);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe('Invalid query parameters');
        expect(JSON.stringify(res.body.details)).toContain('days');
      }
    });
  });

  describe('GET /api/v1/discoveries/plate', () => {
    it('returns a columnar payload that is not captured by /discoveries/:id', async () => {
      await insertDiscovery(db, {
        source: 'github',
        title: 'a',
        level: 'CRITICAL',
        threat: 9.5,
        opportunity: 8.25,
      });
      await insertDiscovery(db, {
        source: 'arxiv',
        title: 'b',
        level: 'LOW',
        threat: 2,
        opportunity: 3,
      });
      await insertDiscovery(db, {
        source: 'arxiv',
        title: 'unscored',
        level: null,
        threat: 0,
        opportunity: 0,
        status: 'discovered',
      });

      const res = await request(app).get('/api/v1/discoveries/plate');
      expect(res.status).toBe(200);
      expect(res.body.columns).toEqual([
        'id',
        'sourceIndex',
        'levelIndex',
        'threat',
        'opportunity',
        'epochSeconds',
      ]);
      expect(res.body.levels).toEqual(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE']);
      expect(res.body.count).toBe(2);
      expect(res.body.total).toBe(2);
      expect(res.body.truncated).toBe(false);
      for (const p of res.body.points as number[][]) {
        const source = res.body.sources[p[1]] as string;
        const level = res.body.levels[p[2]] as string;
        if (source === 'github') {
          expect(level).toBe('CRITICAL');
          expect(p[3]).toBe(9.5);
          expect(p[4]).toBe(8.25);
        } else {
          expect(source).toBe('arxiv');
          expect(level).toBe('LOW');
        }
        expect(p[5]).toBeGreaterThan(1_600_000_000);
      }
    });

    it('excludes archived by default, includes them on request, and filters by source and since', async () => {
      await insertDiscovery(db, {
        source: 'github',
        title: 'live',
        level: 'HIGH',
        threat: 7,
        opportunity: 7,
      });
      await insertDiscovery(db, {
        source: 'github',
        title: 'gone',
        level: 'HIGH',
        threat: 7,
        opportunity: 7,
        status: 'archived',
      });
      await insertDiscovery(db, {
        source: 'reddit',
        title: 'other',
        level: 'LOW',
        threat: 1,
        opportunity: 1,
      });
      await insertDiscovery(db, {
        source: 'github',
        title: 'old',
        level: 'HIGH',
        threat: 7,
        opportunity: 7,
        daysAgo: 10,
      });

      expect((await request(app).get('/api/v1/discoveries/plate')).body.count).toBe(3);
      expect(
        (await request(app).get('/api/v1/discoveries/plate?includeArchived=true')).body.count
      ).toBe(4);
      expect((await request(app).get('/api/v1/discoveries/plate?source=reddit')).body.count).toBe(
        1
      );
      const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
      expect(
        (await request(app).get(`/api/v1/discoveries/plate?since=${encodeURIComponent(since)}`))
          .body.count
      ).toBe(2);
    });

    it('truncates to the limit, keeps the newest rows, and says so', async () => {
      for (let i = 0; i < 5; i += 1) {
        await insertDiscovery(db, {
          source: 'github',
          title: `t${i}`,
          level: 'LOW',
          threat: i,
          opportunity: i,
          daysAgo: i,
        });
      }
      const res = await request(app).get('/api/v1/discoveries/plate?limit=2');
      expect(res.body.count).toBe(2);
      expect(res.body.total).toBe(5);
      expect(res.body.truncated).toBe(true);
      expect((res.body.points as number[][]).map((p) => p[3])).toEqual([0, 1]);
    });

    it('rejects a limit above the cap, a bad since, and a bad includeArchived with 400', async () => {
      expect((await request(app).get('/api/v1/discoveries/plate?limit=5001')).status).toBe(400);
      expect((await request(app).get('/api/v1/discoveries/plate?since=yesterday')).status).toBe(
        400
      );
      expect(
        (await request(app).get('/api/v1/discoveries/plate?includeArchived=maybe')).status
      ).toBe(400);
    });
  });

  describe('GET /api/v1/discoveries (extended)', () => {
    beforeEach(async () => {
      await insertDiscovery(db, {
        source: 'github',
        title: 'low',
        level: 'LOW',
        threat: 1,
        opportunity: 9,
        daysAgo: 3,
      });
      await insertDiscovery(db, {
        source: 'github',
        title: 'mid',
        level: 'MEDIUM',
        threat: 5,
        opportunity: 5,
        daysAgo: 2,
      });
      await insertDiscovery(db, {
        source: 'github',
        title: 'top',
        level: 'CRITICAL',
        threat: 9,
        opportunity: 1,
        daysAgo: 1,
        status: 'archived',
      });
    });

    const titles = (body: { items: Array<{ title: string }> }) => body.items.map((i) => i.title);

    it('keeps newest-first as the default order', async () => {
      const res = await request(app).get('/api/v1/discoveries');
      expect(titles(res.body)).toEqual(['top', 'mid', 'low']);
    });

    it('filters by status and rejects an unknown one', async () => {
      expect(titles((await request(app).get('/api/v1/discoveries?status=archived')).body)).toEqual([
        'top',
      ]);
      const bad = await request(app).get('/api/v1/discoveries?status=deleted');
      expect(bad.status).toBe(400);
    });

    it('sorts by threat or opportunity in either direction, and rejects other columns', async () => {
      expect(
        titles((await request(app).get('/api/v1/discoveries?sort=threat&dir=desc')).body)
      ).toEqual(['top', 'mid', 'low']);
      expect(
        titles((await request(app).get('/api/v1/discoveries?sort=threat&dir=asc')).body)
      ).toEqual(['low', 'mid', 'top']);
      expect(
        titles((await request(app).get('/api/v1/discoveries?sort=opportunity&dir=desc')).body)
      ).toEqual(['low', 'mid', 'top']);
      expect(
        (await request(app).get('/api/v1/discoveries?sort=title;DROP TABLE discoveries')).status
      ).toBe(400);
      expect((await request(app).get('/api/v1/discoveries?dir=sideways')).status).toBe(400);
    });
  });

  describe('GET /api/v1/jobs and /api/v1/jobs/:id', () => {
    beforeEach(async () => {
      await db.query(
        `INSERT INTO scan_jobs (id, source, status, started_at) VALUES
         ('github-1','github','completed', NOW() - interval '5 hours'),
         ('github-2','github','failed', NOW() - interval '4 hours'),
         ('hn-1','hackernews','completed', NOW() - interval '3 hours')`
      );
    });

    it('keeps the array response and newest-first default', async () => {
      const res = await request(app).get('/api/v1/jobs');
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.map((j: { id: string }) => j.id)).toEqual(['hn-1', 'github-2', 'github-1']);
    });

    it('filters by source and status, honours limit, and pages with before', async () => {
      expect(
        (await request(app).get('/api/v1/jobs?source=github')).body.map((j: { id: string }) => j.id)
      ).toEqual(['github-2', 'github-1']);
      expect(
        (await request(app).get('/api/v1/jobs?status=failed')).body.map((j: { id: string }) => j.id)
      ).toEqual(['github-2']);
      expect((await request(app).get('/api/v1/jobs?limit=1')).body).toHaveLength(1);
      const first = (await request(app).get('/api/v1/jobs?limit=1')).body[0];
      const next = await request(app).get(
        `/api/v1/jobs?limit=1&before=${encodeURIComponent(first.startedAt)}`
      );
      expect(next.body.map((j: { id: string }) => j.id)).toEqual(['github-2']);
      expect((await request(app).get('/api/v1/jobs?before=not-a-date')).status).toBe(400);
    });

    it('returns one job by id and 404 for a missing one', async () => {
      const ok = await request(app).get('/api/v1/jobs/github-2');
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('failed');
      const missing = await request(app).get('/api/v1/jobs/nope');
      expect(missing.status).toBe(404);
    });
  });
});
