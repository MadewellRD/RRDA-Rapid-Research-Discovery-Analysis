import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import type { StoredScannerConfig } from '../scanners/ScannerConfigStore.js';

vi.mock('pg', () => {
  class MockPool {
    query = vi.fn();
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const KEY = 'test-admin-key';

function stored(overrides: Partial<StoredScannerConfig> = {}): StoredScannerConfig {
  return {
    scannerId: 'hackernews',
    kind: 'hackernews',
    displayName: 'Hacker News',
    enabled: true,
    schedule: '0 * * * *',
    config: { frontPageMinScore: 100 },
    builtIn: true,
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
    lastHealth: null,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    ...overrides,
  };
}

describe('GET /api/v1/scanners (UPG-02 read API)', () => {
  const ORIGINAL_ENV = { ...process.env };
  const store = { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(), recordHealth: vi.fn() };

  async function app() {
    const { createApp } = await import('../server/app.js');
    return createApp({ scanners: { store } });
  }

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', API_KEY: KEY };
    for (const fn of Object.values(store)) fn.mockReset();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('requires the admin API key (401 without it)', async () => {
    const res = await request(await app()).get('/api/v1/scanners');
    expect(res.status).toBe(401);
    expect(store.list).not.toHaveBeenCalled();
  });

  it('returns 503 when API_KEY is not configured, like other admin routes', async () => {
    delete process.env.API_KEY;
    const res = await request(await app()).get('/api/v1/scanners');
    expect(res.status).toBe(503);
  });

  it('lists scanner summaries from scanner_configs', async () => {
    store.list.mockResolvedValue([
      stored(),
      stored({
        scannerId: 'arxiv',
        kind: 'arxiv',
        displayName: 'ArXiv',
        lastRunAt: '2026-12-19T01:00:00.000Z',
        lastRunStatus: 'failure',
        lastHealth: { healthy: false, checkedAt: '2026-12-19T01:00:00.000Z', message: 'HTTP 503' },
      }),
    ]);
    const res = await request(await app()).get('/api/v1/scanners').set('x-api-key', KEY);
    expect(res.status).toBe(200);
    expect(res.body.scanners).toHaveLength(2);
    expect(res.body.scanners[0]).toEqual({
      id: 'hackernews',
      name: 'Hacker News',
      kind: 'hackernews',
      type: 'api',
      enabled: true,
      schedule: '0 * * * *',
      builtIn: true,
      lastRunAt: null,
      lastRunStatus: null,
      health: null,
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T00:00:00.000Z',
    });
    expect(res.body.scanners[1]).toMatchObject({ lastRunStatus: 'failure', health: { healthy: false } });
    expect(res.body.scanners[0]).not.toHaveProperty('config');
  });

  it('detail includes the full config and last run error', async () => {
    store.get.mockResolvedValue(stored({ lastRunError: 'boom' }));
    const res = await request(await app()).get('/api/v1/scanners/hackernews').set('Authorization', `Bearer ${KEY}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'hackernews', config: { frontPageMinScore: 100 }, lastRunError: 'boom' });
    expect(store.get).toHaveBeenCalledWith('hackernews');
  });

  it('detail returns 404 for an unknown id', async () => {
    store.get.mockResolvedValue(null);
    const res = await request(await app()).get('/api/v1/scanners/nope').set('x-api-key', KEY);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Scanner not found' });
  });

  it('reports type custom for a kind not registered in this build', async () => {
    store.list.mockResolvedValue([stored({ scannerId: 'legacy', kind: 'retired-kind' })]);
    const res = await request(await app()).get('/api/v1/scanners').set('x-api-key', KEY);
    expect(res.body.scanners[0].type).toBe('custom');
  });

  it('shares the admin rate limiter budget with /api/v1/admin (20/min)', async () => {
    store.list.mockResolvedValue([]);
    const a = await app();
    for (let i = 0; i < 20; i++) {
      await request(a).get('/api/v1/scanners').set('x-api-key', KEY);
    }
    const res = await request(a).get('/api/v1/admin/config').set('x-api-key', KEY);
    expect(res.status).toBe(429);
  });
});
