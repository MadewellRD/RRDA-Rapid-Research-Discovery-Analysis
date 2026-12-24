import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb, runQuery } from './helpers/pgliteDb.js';

/**
 * G-04 and G-05 on the read side, and the write side of the evidence link,
 * against real Postgres (PGlite) with the repository's migrations.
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

vi.mock('../llm/client.js', () => ({
  createSlotClient: () => ({ embeddings: { create: async () => { throw new Error('no embeddings'); } } }),
  getDefaultModel: () => 'm',
  getCreativeModel: () => 'm',
}));

const ORIGINAL_ENV = { ...process.env };

async function discovery(db: PGlite, title: string, threat: number, extra = ''): Promise<number> {
  const r = await db.query<{ id: number }>(
    `INSERT INTO discoveries (source, url, title, intelligence_level, threat_score, opportunity_score, status${extra ? ', reasoning, recommended_action, should_analyze_deep, assessed_model' : ''})
     VALUES ('github', $1, $2, 'HIGH', $3, 5, 'analyzed'${extra ? ", 'because it matters', 'watch it', true, 'local-model'" : ''}) RETURNING id`,
    [`https://example.test/${Math.random()}`, title, threat]
  );
  return r.rows[0].id;
}

describe('evidenceFromClusters', () => {
  it('lists each discovery once under the first theme it appeared in, and names a missing theme', async () => {
    const { evidenceFromClusters } = await import('../agents/InnovationAgent.js');
    const d = (id: number) => ({ id, title: 't', description: '', source: 's', url: 'u' });
    expect(
      evidenceFromClusters([
        { theme: 'one', trendSignal: '', discoveries: [d(1), d(2)] },
        { theme: '', trendSignal: '', discoveries: [d(2), d(3)] },
      ])
    ).toEqual([
      { discoveryId: 1, theme: 'one' },
      { discoveryId: 2, theme: 'one' },
      { discoveryId: 3, theme: 'unthemed' },
    ]);
  });
});

describe('proposal evidence and stored assessments', () => {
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
    await db.exec('TRUNCATE innovation_proposals, discoveries CASCADE');
    vi.resetModules();
    const { createApp } = await import('../server/app.js');
    app = createApp();
  });

  const store = async (evidence: Array<{ discoveryId: number; theme: string }> | undefined) => {
    const { InnovationAgent } = await import('../agents/InnovationAgent.js');
    const agent = new InnovationAgent() as unknown as {
      storeProposal: (p: Record<string, unknown>) => Promise<number>;
    };
    return agent.storeProposal({
      name: 'drift-ledger', concept: 'c', problemStatement: 'p', inspirationSources: ['free text'], targetUsers: 'u',
      capabilities: [], noveltyScore: 7, reasoning: 'r', status: 'proposed', evidence,
    });
  };

  it('stores the proposal and its evidence together, one row per discovery, first theme wins', async () => {
    const a = await discovery(db, 'A', 9);
    const b = await discovery(db, 'B', 4);
    const id = await store([
      { discoveryId: a, theme: 'contracts' },
      { discoveryId: b, theme: 'registries' },
    ]);
    const rows = (await db.query<{ discovery_id: number; cluster_theme: string }>(
      'SELECT discovery_id, cluster_theme FROM proposal_discoveries WHERE proposal_id = $1 ORDER BY discovery_id', [id]
    )).rows;
    expect(rows).toEqual([{ discovery_id: a, cluster_theme: 'contracts' }, { discovery_id: b, cluster_theme: 'registries' }]);
  });

  it('stores a proposal with no evidence and leaves the link table empty', async () => {
    const id = await store(undefined);
    expect(id).toBeGreaterThan(0);
    expect((await db.query('SELECT 1 FROM proposal_discoveries')).rows).toHaveLength(0);
  });

  it('refuses to store evidence for a discovery that does not exist, and stores nothing', async () => {
    await expect(store([{ discoveryId: 999999, theme: 'x' }])).rejects.toThrow();
    expect((await db.query('SELECT 1 FROM innovation_proposals')).rows).toHaveLength(0);
  });

  it('returns evidence on the list (top 10, highest threat first, with the full count) and all of it on the detail', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 12; i += 1) ids.push(await discovery(db, `D${i}`, i));
    const id = await store(ids.map((discoveryId) => ({ discoveryId, theme: 'contracts' })));
    const list = await request(app).get('/api/v1/proposals');
    expect(list.status).toBe(200);
    expect(list.body[0].evidence_count).toBe(12);
    expect(list.body[0].evidence).toHaveLength(10);
    expect(list.body[0].evidence[0]).toMatchObject({ title: 'D11', theme: 'contracts', source: 'github', level: 'HIGH' });
    const detail = await request(app).get(`/api/v1/proposals/${id}`);
    expect(detail.body.evidence).toHaveLength(12);
    expect(detail.body.evidence_count).toBe(12);
  });

  it('returns an empty evidence list and a zero count for a proposal that predates the link', async () => {
    await db.exec(`INSERT INTO innovation_proposals (name, concept, status) VALUES ('old', 'c', 'proposed')`);
    const list = await request(app).get('/api/v1/proposals');
    expect(list.body[0].evidence).toEqual([]);
    expect(list.body[0].evidence_count).toBe(0);
  });

  it('returns the stored assessment on the discovery list, null for rows scored before it was kept', async () => {
    const scored = await discovery(db, 'Scored', 8, 'assessed');
    const old = await discovery(db, 'Old', 7);
    const res = await request(app).get('/api/v1/discoveries?sort=threat&dir=desc');
    const byId = Object.fromEntries(res.body.items.map((d: { id: number }) => [d.id, d]));
    expect(byId[scored]).toMatchObject({ reasoning: 'because it matters', recommended_action: 'watch it', should_analyze_deep: true, assessed_model: 'local-model' });
    expect(byId[old]).toMatchObject({ reasoning: null, recommended_action: null, should_analyze_deep: null });
  });
});
