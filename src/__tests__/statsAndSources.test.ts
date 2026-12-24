import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';
import { sourceFamily } from '../server/sourceFamily.js';

/** G-24 (stats by level) and G-14 (source filter) against real SQL. */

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

async function add(db: PGlite, source: string, level: string | null, n = 1) {
  for (let i = 0; i < n; i += 1) {
    await db.query(
      `INSERT INTO discoveries (source, url, title, intelligence_level, threat_score, opportunity_score, status)
       VALUES ($1, $2, $3, $4, 5, 5, 'analyzed')`,
      [source, `https://example.test/${source}/${level}/${i}/${Math.random()}`, `${source} ${i}`, level]
    );
  }
}

describe('G-24 and G-14', () => {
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
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', API_KEY: 'k' };
    await db.exec('TRUNCATE discoveries CASCADE');
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  describe('GET /api/v1/stats', () => {
    it('counts every level, keeps the existing fields, and never gives an unclassified row a level', async () => {
      await add(db, 'github_search', 'CRITICAL', 2);
      await add(db, 'github_trending', 'HIGH', 3);
      await add(db, 'arxiv', 'MEDIUM', 4);
      await add(db, 'arxiv', 'LOW', 5);
      await add(db, 'hackernews', 'NOISE', 6);
      await add(db, 'hackernews', null, 7);
      const res = await request(app).get('/api/v1/stats');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        totalDiscoveries: 27, criticalDiscoveries: 2, highPriorityDiscoveries: 3,
        mediumDiscoveries: 4, lowDiscoveries: 5, noiseDiscoveries: 6, unscoredDiscoveries: 7,
      });
      const { criticalDiscoveries, highPriorityDiscoveries, mediumDiscoveries, lowDiscoveries, noiseDiscoveries, unscoredDiscoveries, totalDiscoveries } = res.body;
      expect(criticalDiscoveries + highPriorityDiscoveries + mediumDiscoveries + lowDiscoveries + noiseDiscoveries + unscoredDiscoveries).toBe(totalDiscoveries);
    });

    it('answers zeros on an empty table, with the old fields still present', async () => {
      const res = await request(app).get('/api/v1/stats');
      expect(res.body).toMatchObject({
        totalDiscoveries: 0, criticalDiscoveries: 0, highPriorityDiscoveries: 0,
        mediumDiscoveries: 0, lowDiscoveries: 0, noiseDiscoveries: 0, unscoredDiscoveries: 0,
        deepAnalyses: 0, proposals: 0, lastDiscoveryAt: null, activeJobs: 0,
      });
    });
  });

  describe('source filter', () => {
    beforeEach(async () => {
      await add(db, 'github_trending', 'HIGH', 2);
      await add(db, 'github_search', 'HIGH', 1);
      await add(db, 'hackernews_show', 'HIGH', 1);
      await add(db, 'hackernews', 'LOW', 1);
      await add(db, 'arxiv_category', 'HIGH', 1);
      await add(db, 'githubx', 'HIGH', 1);
    });
    const titles = (body: { items: Array<{ source: string }> }) => body.items.map((i) => i.source).sort();

    it('a family name finds every kind of that scanner and nothing that merely starts with the same letters', async () => {
      const res = await request(app).get('/api/v1/discoveries?source=github&limit=100');
      expect(titles(res.body)).toEqual(['github_search', 'github_trending', 'github_trending']);
    });

    it('still matches an exact stored name', async () => {
      const exact = await request(app).get('/api/v1/discoveries?source=hackernews_show');
      expect(titles(exact.body)).toEqual(['hackernews_show']);
      const family = await request(app).get('/api/v1/discoveries?source=hackernews');
      expect(titles(family.body)).toEqual(['hackernews', 'hackernews_show']);
    });

    it('treats LIKE wildcards in the value as plain characters', async () => {
      expect((await request(app).get('/api/v1/discoveries?source=%25')).body.total).toBe(0);
      expect((await request(app).get('/api/v1/discoveries?source=git_ub')).body.total).toBe(0);
    });

    it('applies the same family rule to the plate', async () => {
      const res = await request(app).get('/api/v1/discoveries/plate?source=github');
      expect(res.status).toBe(200);
      expect(res.body.sources.sort()).toEqual(['github_search', 'github_trending']);
    });
  });

  describe('GET /api/v1/discoveries/sources', () => {
    it('lists what exists, grouped by family, largest first, with exact names and counts', async () => {
      await add(db, 'github_trending', 'HIGH', 3);
      await add(db, 'github_search', 'HIGH', 2);
      await add(db, 'hackernews_show', 'LOW', 1);
      await add(db, 'arxiv_category', 'LOW', 4);
      const res = await request(app).get('/api/v1/discoveries/sources');
      expect(res.status).toBe(200);
      expect(res.body.families).toEqual([
        { family: 'github', count: 5, sources: [{ source: 'github_trending', count: 3 }, { source: 'github_search', count: 2 }] },
        { family: 'arxiv', count: 4, sources: [{ source: 'arxiv_category', count: 4 }] },
        { family: 'hackernews', count: 1, sources: [{ source: 'hackernews_show', count: 1 }] },
      ]);
    });

    it('offers no reddit unless reddit rows exist, and is not captured by the id route', async () => {
      await add(db, 'github_search', 'HIGH', 1);
      const res = await request(app).get('/api/v1/discoveries/sources');
      expect(res.body.families.map((f: { family: string }) => f.family)).toEqual(['github']);
      const empty = await (async () => { await db.exec('TRUNCATE discoveries CASCADE'); return request(app).get('/api/v1/discoveries/sources'); })();
      expect(empty.body).toEqual({ families: [] });
    });
  });

  it('sourceFamily takes the part before the first underscore', () => {
    expect(sourceFamily('github_trending')).toBe('github');
    expect(sourceFamily('arxiv')).toBe('arxiv');
    expect(sourceFamily('my_custom_feed')).toBe('my');
  });
});
