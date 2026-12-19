import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import type { StoredScannerConfig } from '../scanners/ScannerConfigStore.js';
import type { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';
import { HackerNewsScanner, hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { ArxivScanner } from '../scanners/ArxivScanner.js';
import { BaseScannerPlugin } from '../scanners/BaseScannerPlugin.js';
import { restoreMaskedSecrets, MASKED_SECRET } from '../server/scannerRoutes.js';
import { createApp } from '../server/app.js';
import { DuplicateScannerError } from '../scanners/ScannerConfigStore.js';

const mockQuery = vi.fn();
vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const KEY = 'test-admin-key';
const NOW = '2026-12-19T00:00:00.000Z';

/** In-memory ScannerConfigStore with the same semantics as the SQL one. */
class MemoryStore {
  rows = new Map<string, StoredScannerConfig>();
  recordHealth = vi.fn(async () => undefined);

  seed(record: ScannerConfigRecord) {
    this.rows.set(record.scannerId, { ...record, lastRunAt: null, lastRunStatus: null, lastRunError: null, lastHealth: null, createdAt: NOW, updatedAt: NOW });
  }
  list = vi.fn(async () => [...this.rows.values()]);
  get = vi.fn(async (id: string) => this.rows.get(id) ?? null);
  create = vi.fn(async (record: Omit<ScannerConfigRecord, 'builtIn'>) => {
    if (this.rows.has(record.scannerId)) {
      throw new DuplicateScannerError(record.scannerId);
    }
    this.seed({ ...record, builtIn: false });
    return this.rows.get(record.scannerId)!;
  });
  update = vi.fn(async (id: string, fields: Pick<ScannerConfigRecord, 'displayName' | 'enabled' | 'schedule' | 'config'>) => {
    const row = this.rows.get(id);
    if (!row) return null;
    const next = { ...row, ...fields, updatedAt: '2026-12-19T01:00:00.000Z' };
    this.rows.set(id, next);
    return next;
  });
  delete = vi.fn(async (id: string) => {
    const row = this.rows.get(id);
    if (!row) return 'not_found' as const;
    if (row.builtIn) return 'built_in' as const;
    this.rows.delete(id);
    return 'deleted' as const;
  });
}

const ORIGINAL_ENV = { ...process.env };
let store: MemoryStore;

// Static import (no vi.resetModules): spies on scanner prototypes must hit the
// same module instances the app uses. app.ts reads API_KEY per request.
async function app(testTimeoutMs?: number) {
  return createApp({ scanners: { store: store as never, testTimeoutMs } });
}

const auth = { 'x-api-key': KEY };

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [] });
  process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', API_KEY: KEY };
  store = new MemoryStore();
  store.seed(hackerNewsDefaultRecord);
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe('UPG-03 auth and rate limiting', () => {
  it.each([
    ['get', '/api/v1/scanners/kinds'],
    ['post', '/api/v1/scanners'],
    ['put', '/api/v1/scanners/hackernews'],
    ['delete', '/api/v1/scanners/hackernews'],
    ['post', '/api/v1/scanners/hackernews/test'],
    ['post', '/api/v1/scanners/test'],
  ] as const)('%s %s requires the admin API key', async (method, path) => {
    const res = await request(await app())[method](path).send({});
    expect(res.status).toBe(401);
  });

  it('write routes share the 20/min admin limiter', async () => {
    const a = await app();
    for (let i = 0; i < 20; i++) await request(a).delete('/api/v1/scanners/missing').set(auth);
    const res = await request(a).delete('/api/v1/scanners/missing').set(auth);
    expect(res.status).toBe(429);
  });
});

describe('GET /api/v1/scanners/kinds', () => {
  it('lists every registered kind with a JSON Schema for its config', async () => {
    const res = await request(await app()).get('/api/v1/scanners/kinds').set(auth);
    expect(res.status).toBe(200);
    const hn = res.body.kinds.find((k: { kind: string }) => k.kind === 'hackernews');
    expect(hn).toMatchObject({ type: 'api', displayName: 'Hacker News', builtIn: true });
    expect(hn.configSchema.type).toBe('object');
    expect(Object.keys(hn.configSchema.properties)).toEqual(
      expect.arrayContaining(['frontPageMinScore', 'includeShowHN', 'showHNMinScore', 'keywords', 'keywordMinScore'])
    );
    expect(store.get).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/scanners (create)', () => {
  const body = { id: 'arxiv-math', kind: 'arxiv', name: 'ArXiv Math', schedule: '0 3 * * *', config: { categories: ['math.CO'] } };

  it('creates an operator-defined scanner with schema defaults applied (201)', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id: 'arxiv-math',
      kind: 'arxiv',
      type: 'api',
      name: 'ArXiv Math',
      enabled: true,
      builtIn: false,
      schedule: '0 3 * * *',
      config: { categories: ['math.CO'], maxResults: 10, keywords: [] },
    });
    expect(store.create).toHaveBeenCalledWith(expect.objectContaining({ scannerId: 'arxiv-math', config: { categories: ['math.CO'], maxResults: 10, keywords: [] } }));
  });

  it('rejects a malformed id', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, id: 'Bad Id' });
    expect(res.status).toBe(400);
    expect(res.body.details[0].path).toEqual(['id']);
  });

  it('rejects an unknown kind and lists the known kinds', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, kind: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.details.knownKinds).toEqual(expect.arrayContaining(['github', 'hackernews', 'reddit', 'arxiv']));
  });

  it('rejects an invalid cron schedule', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, schedule: 'hourly' });
    expect(res.status).toBe(400);
    expect(res.body.details[0].message).toBe('invalid cron expression');
  });

  it('rejects config that fails the kind schema, with the Zod issue path', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, config: { categories: [], maxResults: 1000 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Invalid config for kind "arxiv"');
    expect(res.body.details.map((i: { path: string[] }) => i.path[0])).toEqual(expect.arrayContaining(['categories', 'maxResults']));
    expect(store.create).not.toHaveBeenCalled();
  });

  it('rejects when the plugin validate() returns false', async () => {
    vi.spyOn(BaseScannerPlugin.prototype, 'validate').mockResolvedValue(false);
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Scanner "arxiv-math" failed validation');
  });

  it('rejects unknown body fields (strict)', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, builtIn: true });
    expect(res.status).toBe(400);
  });

  it('returns 409 for a duplicate id', async () => {
    const res = await request(await app()).post('/api/v1/scanners').set(auth).send({ ...body, id: 'hackernews', kind: 'hackernews', config: {} });
    expect(res.status).toBe(409);
  });
});

describe('PUT /api/v1/scanners/:id (update, applied without restart)', () => {
  it('updates schedule and enabled; untouched fields keep their stored values', async () => {
    const res = await request(await app()).put('/api/v1/scanners/hackernews').set(auth).send({ schedule: '*/30 * * * *', enabled: false });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'hackernews', schedule: '*/30 * * * *', enabled: false, name: 'Hacker News', builtIn: true });
    expect(store.update).toHaveBeenCalledWith('hackernews', expect.objectContaining({ config: hackerNewsDefaultRecord.config }));
  });

  it('validates the new config against the kind schema', async () => {
    const res = await request(await app()).put('/api/v1/scanners/hackernews').set(auth).send({ config: { frontPageMinScore: -1 } });
    expect(res.status).toBe(400);
    expect(store.update).not.toHaveBeenCalled();
  });

  it('cannot change id or kind', async () => {
    const res = await request(await app()).put('/api/v1/scanners/hackernews').set(auth).send({ kind: 'reddit' });
    expect(res.status).toBe(400);
  });

  it('rejects an empty body', async () => {
    const res = await request(await app()).put('/api/v1/scanners/hackernews').set(auth).send({});
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(await app()).put('/api/v1/scanners/nope').set(auth).send({ enabled: false });
    expect(res.status).toBe(404);
  });
});

describe('restoreMaskedSecrets', () => {
  it('keeps the stored value wherever the masked sentinel comes back, at any depth', () => {
    const stored = { url: 'https://a', headers: { Authorization: 'Bearer real', 'X-Other': 'x' }, tokens: ['t1', 't2'] };
    const incoming = { url: 'https://b', headers: { Authorization: MASKED_SECRET, 'X-Other': 'y' }, tokens: [MASKED_SECRET, 'new'] };
    expect(restoreMaskedSecrets(incoming, stored)).toEqual({
      url: 'https://b',
      headers: { Authorization: 'Bearer real', 'X-Other': 'y' },
      tokens: ['t1', 'new'],
    });
  });

  it('leaves a sentinel with no stored counterpart in place', () => {
    expect(restoreMaskedSecrets({ key: MASKED_SECRET }, {})).toEqual({ key: MASKED_SECRET });
  });
});

describe('DELETE /api/v1/scanners/:id', () => {
  it('deletes an operator-defined scanner (204)', async () => {
    store.seed({ ...hackerNewsDefaultRecord, scannerId: 'hn-ai', builtIn: false });
    const res = await request(await app()).delete('/api/v1/scanners/hn-ai').set(auth);
    expect(res.status).toBe(204);
    expect(store.rows.has('hn-ai')).toBe(false);
  });

  it('refuses to delete a built-in scanner (409) and says to disable it instead', async () => {
    const res = await request(await app()).delete('/api/v1/scanners/hackernews').set(auth);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/built in and cannot be deleted; disable it/);
    expect(store.rows.has('hackernews')).toBe(true);
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(await app()).delete('/api/v1/scanners/nope').set(auth);
    expect(res.status).toBe(404);
  });
});

describe('POST /api/v1/scanners/:id/test (dry run)', () => {
  const health = { healthy: true, checkedAt: NOW, latencyMs: 12 };

  it('returns health, at most 5 sample results and the total, and records health', async () => {
    vi.spyOn(HackerNewsScanner.prototype, 'healthCheck').mockResolvedValue(health);
    const found = Array.from({ length: 8 }, (_, i) => ({ source: 'hackernews', url: `https://x/${i}`, title: `t${i}` }));
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockResolvedValue(found);
    const res = await request(await app()).post('/api/v1/scanners/hackernews/test').set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ scannerId: 'hackernews', health, totalFound: 8 });
    expect(res.body.sample).toHaveLength(5);
    expect(res.body).not.toHaveProperty('error');
    expect(store.recordHealth).toHaveBeenCalledWith('hackernews', health);
  });

  it('does not assess or store anything', async () => {
    vi.spyOn(HackerNewsScanner.prototype, 'healthCheck').mockResolvedValue(health);
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockResolvedValue([{ source: 'hackernews', url: 'u', title: 't' }]);
    await request(await app()).post('/api/v1/scanners/hackernews/test').set(auth);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('reports a scan failure in error with an empty sample', async () => {
    vi.spyOn(HackerNewsScanner.prototype, 'healthCheck').mockResolvedValue({ healthy: false, checkedAt: NOW, message: 'HTTP 503' });
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockRejectedValue(new Error('upstream down'));
    const res = await request(await app()).post('/api/v1/scanners/hackernews/test').set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sample: [], totalFound: 0, error: 'upstream down', health: { healthy: false } });
  });

  it('bounds the scan with the test timeout', async () => {
    vi.spyOn(HackerNewsScanner.prototype, 'healthCheck').mockResolvedValue(health);
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockImplementation(() => new Promise(() => undefined));
    const res = await request(await app(50)).post('/api/v1/scanners/hackernews/test').set(auth);
    expect(res.body.error).toBe('dry run exceeded 50 ms');
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(await app()).post('/api/v1/scanners/nope/test').set(auth);
    expect(res.status).toBe(404);
  });

  it('returns 422 when the stored row no longer validates', async () => {
    store.seed({ ...hackerNewsDefaultRecord, scannerId: 'broken', config: { frontPageMinScore: 'high' } });
    const res = await request(await app()).post('/api/v1/scanners/broken/test').set(auth);
    expect(res.status).toBe(422);
  });
});

describe('POST /api/v1/scanners/test (unsaved config dry run)', () => {
  it('dry-runs a config that is not saved, scannerId null', async () => {
    vi.spyOn(ArxivScanner.prototype, 'healthCheck').mockResolvedValue({ healthy: true, checkedAt: NOW });
    vi.spyOn(ArxivScanner.prototype, 'scan').mockResolvedValue([{ source: 'arxiv_category', url: 'u', title: 't' }]);
    const res = await request(await app()).post('/api/v1/scanners/test').set(auth).send({ kind: 'arxiv', config: { categories: ['cs.RO'] } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ scannerId: null, totalFound: 1 });
    expect(store.create).not.toHaveBeenCalled();
    expect(store.recordHealth).not.toHaveBeenCalled();
  });

  it('validates the unsaved config before running', async () => {
    const res = await request(await app()).post('/api/v1/scanners/test').set(auth).send({ kind: 'arxiv', config: { maxResults: 0 } });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/admin/scans uses configured scanners (audit UA-03)', () => {
  it('accepts any configured scanner id, including operator-defined ones', async () => {
    process.env.OPENAI_API_KEY = 'test-key';
    store.seed({ ...hackerNewsDefaultRecord, scannerId: 'hn-ai', builtIn: false });
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockResolvedValue([]);
    const res = await request(await app()).post('/api/v1/admin/scans').set(auth).send({ source: 'hn-ai' });
    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({ status: 'queued', source: 'hn-ai' });
    await vi.waitFor(() => expect(HackerNewsScanner.prototype.scan).toHaveBeenCalled());
  });

  it('marks the job failed (not stuck running) when the LLM provider is not configured', async () => {
    delete process.env.OPENAI_API_KEY;
    process.env.LLM_PROVIDER = 'openai';
    const res = await request(await app()).post('/api/v1/admin/scans').set(auth).send({ source: 'hackernews' });
    expect(res.status).toBe(202);
    await vi.waitFor(() =>
      expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'failed'"))).toBe(true)
    );
  });

  it('rejects an id that is not configured', async () => {
    const res = await request(await app()).post('/api/v1/admin/scans').set(auth).send({ source: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not configured/);
  });

  it('rejects a missing source', async () => {
    const res = await request(await app()).post('/api/v1/admin/scans').set(auth).send({});
    expect(res.status).toBe(400);
  });
});
