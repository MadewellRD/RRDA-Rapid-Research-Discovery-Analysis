import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';

/**
 * Console stage 4 (C-15) against real Postgres (PGlite) with the repository's
 * migrations: the agent cycle log, the keyword-filter drop record, the event
 * feed and the overview's agent and filter figures.
 */

const holder: { db: PGlite | null } = { db: null };
const llm: { replies: string[]; fail: boolean } = { replies: [], fail: false };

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

vi.mock('../llm/client.js', () => ({
  createSlotClient: () => ({
    embeddings: { create: async () => { throw new Error('no embeddings'); } },
    chat: {
      completions: {
        create: async () => {
          if (llm.fail) throw new Error('model unreachable');
          const content = llm.replies.shift() ?? '{}';
          return { choices: [{ message: { content } }] };
        },
      },
    },
  }),
  getDefaultModel: () => 'm',
  getCreativeModel: () => 'm',
}));

vi.mock('../notifiers/SlackNotifier.js', () => ({
  SlackNotifier: class { notifyProposal = vi.fn(); send = vi.fn(); notify = vi.fn(); },
}));

const ORIGINAL_ENV = { ...process.env };
const KEY = 'test-admin-key';

const PROPOSAL = JSON.stringify({
  name: 'drift-ledger', concept: 'Track contract drift.', problemStatement: 'p', inspirationSources: ['x'],
  targetUsers: 'u', capabilities: ['a'], noveltyScore: 8, reasoning: 'because',
});
const CLUSTERS = JSON.stringify([{ theme: 'contracts', discoveryIndices: [0, 1], trendSignal: 's' }, { theme: 'registries', discoveryIndices: [1, 2], trendSignal: 't' }]);

async function seedDiscoveries(db: PGlite, n: number): Promise<number[]> {
  const ids: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = await db.query<{ id: number }>(
      `INSERT INTO discoveries (source, url, title, intelligence_level, threat_score, opportunity_score, status)
       VALUES ('github', $1, $2, 'HIGH', 7, 9 - $3::int, 'analyzed') RETURNING id`,
      [`https://example.test/${Math.random()}`, `item ${i}`, i]
    );
    ids.push(r.rows[0].id);
  }
  return ids;
}

const cycles = async (db: PGlite) =>
  (await db.query<{ outcome: string; reason: string | null; error: string | null; proposal_id: number | null; discoveries_considered: number; clusters: number }>(
    'SELECT outcome, reason, error, proposal_id, discoveries_considered, clusters FROM agent_cycles ORDER BY id'
  )).rows;

describe('stage 4', () => {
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
    // TRUNCATE does not fire the append-only row triggers, so tests can reset the event tables.
    await db.exec('TRUNCATE innovation_proposals, discoveries, config_audit, agent_cycles, scan_filter_drops CASCADE');
    llm.replies = [];
    llm.fail = false;
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  const get = (path: string, key: string | null = KEY) => {
    const r = request(app).get(path);
    return key ? r.set('x-api-key', key) : r;
  };

  describe('agent cycle log', () => {
    const runAgent = async () => {
      const { InnovationAgent } = await import('../agents/InnovationAgent.js');
      return new InnovationAgent().run();
    };

    it('records a proposed cycle with the proposal and its evidence', async () => {
      await seedDiscoveries(db, 4);
      llm.replies = [CLUSTERS, PROPOSAL];
      const out = await runAgent();
      expect(out?.name).toBe('drift-ledger');
      const rows = await cycles(db);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ outcome: 'proposed', discoveries_considered: 4, clusters: 2, error: null });
      expect(rows[0].proposal_id).toBeGreaterThan(0);
      const link = await db.query('SELECT discovery_id, cluster_theme FROM proposal_discoveries ORDER BY discovery_id');
      expect(link.rows).toHaveLength(3);
    });

    it('records too few signals with the count', async () => {
      await seedDiscoveries(db, 2);
      expect(await runAgent()).toBeNull();
      const rows = await cycles(db);
      expect(rows[0]).toMatchObject({ outcome: 'insufficient_signals', discoveries_considered: 2 });
      expect(rows[0].reason).toContain('2 qualifying discoveries');
    });

    it('records the model declining to propose, with its reason', async () => {
      await seedDiscoveries(db, 4);
      llm.replies = [CLUSTERS, JSON.stringify({ skip: true, reason: 'Nothing here is new.' })];
      await runAgent();
      expect((await cycles(db))[0]).toMatchObject({ outcome: 'no_concept', reason: 'Nothing here is new.', proposal_id: null });
    });

    it('records a model reply that is not JSON as no concept, saying so', async () => {
      await seedDiscoveries(db, 4);
      llm.replies = [CLUSTERS, 'not json at all'];
      await runAgent();
      expect((await cycles(db))[0]).toMatchObject({ outcome: 'no_concept', reason: 'The model did not return valid JSON' });
    });

    it('records a duplicate, naming the proposal that was dropped', async () => {
      await seedDiscoveries(db, 4);
      await db.exec(`INSERT INTO innovation_proposals (name, concept) VALUES ('older', 'older concept')`);
      llm.replies = [CLUSTERS, PROPOSAL, 'duplicate'];
      await runAgent();
      const row = (await cycles(db))[0];
      expect(row.outcome).toBe('duplicate');
      expect(row.reason).toContain('"drift-ledger"');
      expect((await db.query('SELECT 1 FROM innovation_proposals')).rows).toHaveLength(1);
    });

    it('records a failure with its error and still returns null', async () => {
      await seedDiscoveries(db, 4);
      llm.fail = true;
      expect(await runAgent()).toBeNull();
      expect((await cycles(db))[0]).toMatchObject({ outcome: 'failed', error: 'model unreachable' });
    });

    it('refuses to change or delete a recorded cycle', async () => {
      await seedDiscoveries(db, 2);
      await runAgent();
      await expect(db.exec(`UPDATE agent_cycles SET outcome = 'proposed'`)).rejects.toThrow(/append-only/);
      await expect(db.exec(`DELETE FROM agent_cycles`)).rejects.toThrow(/append-only/);
    });
  });

  describe('keyword filter drop record', () => {
    const record = async (items: Array<{ source: string; url: string; title: string }>, poolQuery?: (t: string, p?: unknown[]) => Promise<unknown>) => {
      const { InnovationScheduler } = await import('../scheduler/InnovationScheduler.js');
      const query = poolQuery ?? ((t: string, p?: unknown[]) => runQuery(db, t, p));
      return (InnovationScheduler.prototype as unknown as { recordFilterDrops: (this: unknown, id: string, d: unknown[]) => Promise<void> })
        .recordFilterDrops.call({ deps: { pool: { query } } }, 'hackernews_top', items);
    };

    it('stores one row per distinct item and counts repeats across scans', async () => {
      const a = { source: 'hackernews', url: 'https://example.test/a', title: 'A' };
      await record([a, a, { source: 'hackernews', url: 'https://example.test/b', title: 'B' }]);
      await record([a]);
      const rows = (await db.query<{ url: string; drop_count: number; scanner_id: string }>('SELECT url, drop_count, scanner_id FROM scan_filter_drops ORDER BY url')).rows;
      expect(rows).toEqual([
        { url: 'https://example.test/a', drop_count: 2, scanner_id: 'hackernews_top' },
        { url: 'https://example.test/b', drop_count: 1, scanner_id: 'hackernews_top' },
      ]);
    });

    it('keeps the same url from two sources as two rows and cuts a long title', async () => {
      await record([
        { source: 'hackernews', url: 'https://example.test/a', title: 'x'.repeat(500) },
        { source: 'reddit', url: 'https://example.test/a', title: 'y' },
      ]);
      const rows = (await db.query<{ title: string }>('SELECT title FROM scan_filter_drops ORDER BY source')).rows;
      expect(rows).toHaveLength(2);
      expect(Math.max(...rows.map((r) => r.title.length))).toBe(300);
    });

    it('never throws when the record cannot be written', async () => {
      await expect(record([{ source: 's', url: 'u', title: 't' }], async () => { throw new Error('db down'); })).resolves.toBeUndefined();
    });
  });

  describe('event feed', () => {
    async function seedEvents(): Promise<void> {
      const [d] = await seedDiscoveries(db, 1);
      const p = (await db.query<{ id: number }>(`INSERT INTO innovation_proposals (name, concept) VALUES ('p', 'c') RETURNING id`)).rows[0].id;
      await db.exec(`
        INSERT INTO discovery_events (discovery_id, event_type, previous_state, new_state, note, created_at)
          VALUES (${d}, 'mark', 'none', 'review', 'look', '2026-12-23T10:00:00Z'),
                 (${d}, 'archive', 'analyzed', 'archived', NULL, '2026-12-23T11:00:00Z');
        INSERT INTO proposal_events (proposal_id, previous_status, new_status, note, created_at)
          VALUES (${p}, 'proposed', 'in_review', NULL, '2026-12-23T12:00:00Z');
        INSERT INTO config_audit (key, action, secret, old_value, new_value, actor, changed_at)
          VALUES ('LLM_TIMEOUT_SECONDS', 'set', false, '600', '900', 'admin', '2026-12-23T13:00:00Z'),
                 ('SLACK_WEBHOOK_URL', 'set', true, NULL, NULL, 'admin', '2026-12-23T13:30:00Z');
        INSERT INTO agent_cycles (started_at, finished_at, outcome, reason, discoveries_considered, clusters)
          VALUES ('2026-12-23T14:00:00Z', '2026-12-23T14:04:00Z', 'no_concept', 'nothing new', 9, 3);
      `);
    }

    it('requires the admin key', async () => {
      expect((await get('/api/v1/admin/events', null)).status).toBe(401);
      expect((await get('/api/v1/admin/events', 'wrong')).status).toBe(401);
      expect((await get('/api/v1/admin/filter-drops', null)).status).toBe(401);
    });

    it('returns every kind of event newest first, with detail', async () => {
      await seedEvents();
      const r = await get('/api/v1/admin/events');
      expect(r.status).toBe(200);
      expect(r.body.items.map((e: { type: string }) => e.type)).toEqual([
        'agent.cycle', 'config.change', 'config.change', 'proposal.status', 'discovery.archive', 'discovery.mark',
      ]);
      expect(r.body.items[0]).toMatchObject({ subjectKind: 'agent', detail: { outcome: 'no_concept', reason: 'nothing new', considered: 9, clusters: 3 } });
      expect(r.body.items.at(-1)).toMatchObject({ subjectKind: 'discovery', detail: { previousState: 'none', newState: 'review', note: 'look' } });
      expect(r.body.nextBefore).toBeNull();
    });

    it('never returns a secret setting value', async () => {
      await seedEvents();
      const r = await get('/api/v1/admin/events?type=config');
      const secret = r.body.items.find((e: { subjectId: string }) => e.subjectId === 'SLACK_WEBHOOK_URL');
      expect(secret.detail).toMatchObject({ secret: true, oldValue: null, newValue: null });
      const plain = r.body.items.find((e: { subjectId: string }) => e.subjectId === 'LLM_TIMEOUT_SECONDS');
      expect(plain.detail).toMatchObject({ oldValue: '600', newValue: '900', actor: 'admin' });
    });

    it('filters by exact type and by group, and rejects an unknown type', async () => {
      await seedEvents();
      expect((await get('/api/v1/admin/events?type=discovery')).body.items).toHaveLength(2);
      expect((await get('/api/v1/admin/events?type=discovery.archive')).body.items).toHaveLength(1);
      expect((await get('/api/v1/admin/events?type=agent')).body.items).toHaveLength(1);
      expect((await get('/api/v1/admin/events?type=nope')).status).toBe(400);
    });

    it('pages without dropping or repeating a row, even when timestamps tie', async () => {
      const [d] = await seedDiscoveries(db, 1);
      for (let i = 0; i < 7; i += 1) {
        await db.exec(`INSERT INTO discovery_events (discovery_id, event_type, previous_state, new_state, created_at)
                       VALUES (${d}, 'mark', 'none', 'review', '2026-12-23T10:00:00Z')`);
      }
      const seen: string[] = [];
      let before: string | null = null;
      for (let page = 0; page < 10; page += 1) {
        const r: request.Response = await get(`/api/v1/admin/events?limit=3${before ? `&before=${encodeURIComponent(before)}` : ''}`);
        expect(r.status).toBe(200);
        seen.push(...r.body.items.map((e: { key: string }) => e.key));
        before = r.body.nextBefore;
        if (!before) break;
      }
      expect(seen).toHaveLength(7);
      expect(new Set(seen).size).toBe(7);
    });

    it('accepts a plain ISO time as before, and rejects a malformed one', async () => {
      await seedEvents();
      const r = await get(`/api/v1/admin/events?before=${encodeURIComponent('2026-12-23T11:30:00Z')}`);
      expect(r.body.items.map((e: { type: string }) => e.type)).toEqual(['discovery.archive', 'discovery.mark']);
      expect((await get('/api/v1/admin/events?before=yesterday')).status).toBe(400);
      expect((await get('/api/v1/admin/events?limit=0')).status).toBe(400);
      expect((await get('/api/v1/admin/events?limit=201')).status).toBe(400);
    });
  });

  describe('filter drops read', () => {
    it('lists drops newest first, filters by source and pages', async () => {
      for (let i = 0; i < 5; i += 1) {
        await db.exec(`INSERT INTO scan_filter_drops (source, url_md5, url, title, scanner_id, last_dropped_at)
                       VALUES ('${i % 2 ? 'reddit' : 'hackernews'}', md5('u${i}'), 'https://example.test/${i}', 'T${i}', 's', '2026-12-23T1${i}:00:00Z')`);
      }
      const first = await get('/api/v1/admin/filter-drops?limit=2');
      expect(first.body.items.map((d: { title: string }) => d.title)).toEqual(['T4', 'T3']);
      expect(first.body.nextBefore).not.toBeNull();
      const second = await get(`/api/v1/admin/filter-drops?limit=2&before=${encodeURIComponent(first.body.nextBefore)}`);
      expect(second.body.items.map((d: { title: string }) => d.title)).toEqual(['T2', 'T1']);
      const onlyReddit = await get('/api/v1/admin/filter-drops?source=reddit');
      expect(onlyReddit.body.items.map((d: { source: string }) => d.source)).toEqual(['reddit', 'reddit']);
      expect((await get('/api/v1/admin/filter-drops?before=nope')).status).toBe(400);
    });
  });

  describe('overview figures', () => {
    it('reports agent outcomes, the last cycle and distinct filtered items for the window', async () => {
      await db.exec(`
        INSERT INTO agent_cycles (started_at, finished_at, outcome, reason) VALUES
          (NOW() - interval '3 hours', NOW() - interval '3 hours', 'proposed', NULL),
          (NOW() - interval '2 hours', NOW() - interval '2 hours', 'insufficient_signals', 'too few'),
          (NOW() - interval '1 hour', NOW() - interval '1 hour', 'no_concept', 'nothing new'),
          (NOW() - interval '9 days', NOW() - interval '9 days', 'failed', NULL);
        INSERT INTO scan_filter_drops (source, url_md5, url, title, scanner_id, last_dropped_at) VALUES
          ('hackernews', md5('a'), 'a', 'A', 's', NOW() - interval '1 hour'),
          ('hackernews', md5('b'), 'b', 'B', 's', NOW() - interval '2 hours'),
          ('reddit', md5('c'), 'c', 'C', 's', NOW() - interval '30 hours');
      `);
      const r = await request(app).get('/api/v1/overview?days=1');
      expect(r.body.agent.cycles).toBe(3);
      expect(r.body.agent.byOutcome).toEqual({ proposed: 1, insufficient_signals: 1, no_concept: 1, duplicate: 0, failed: 0 });
      expect(r.body.agent.lastCycle).toMatchObject({ outcome: 'no_concept', reason: 'nothing new' });
      expect(r.body.filter.dropped).toBe(2);
      expect(r.body.filter.bySource).toEqual([{ source: 'hackernews', count: 2 }]);
      const wide = await request(app).get('/api/v1/overview?days=7');
      expect(wide.body.filter.dropped).toBe(3);
      expect(wide.body.agent.cycles).toBe(3);
    });

    it('reports zeros and no last cycle when nothing was recorded', async () => {
      const r = await request(app).get('/api/v1/overview?days=1');
      expect(r.body.agent).toEqual({ cycles: 0, byOutcome: { proposed: 0, insufficient_signals: 0, no_concept: 0, duplicate: 0, failed: 0 }, lastCycle: null });
      expect(r.body.filter).toEqual({ dropped: 0, bySource: [] });
    });
  });
});
