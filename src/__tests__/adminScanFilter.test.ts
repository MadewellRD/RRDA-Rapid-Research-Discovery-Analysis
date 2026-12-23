import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import type { StoredScannerConfig } from '../scanners/ScannerConfigStore.js';
import { HackerNewsScanner, hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { RDACore } from '../core/RDACore.js';
import { createApp } from '../server/app.js';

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
const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValue({ rows: [] });
  process.env = {
    ...ORIGINAL_ENV,
    DATABASE_URL: 'postgres://test:test@localhost:5432/test',
    API_KEY: KEY,
    LLM_PROVIDER: 'bitnet',
  };
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.restoreAllMocks();
});

describe('POST /api/v1/admin/scans applies the domain filter before any LLM call (G-06)', () => {
  it('scores only relevant discoveries from a manual scan', async () => {
    const stored: StoredScannerConfig = {
      ...hackerNewsDefaultRecord,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunError: null,
      lastHealth: null,
      createdAt: '2026-12-19T00:00:00.000Z',
      updatedAt: '2026-12-19T00:00:00.000Z',
    };
    const store = { get: vi.fn(async () => stored), list: vi.fn(async () => [stored]) };
    vi.spyOn(HackerNewsScanner.prototype, 'scan').mockResolvedValue([
      { source: 'hackernews', url: 'https://example.org/1', title: 'Agent framework for CI/CD' },
      { source: 'hackernews', url: 'https://example.org/2', title: 'Best banana bread recipe' },
      { source: 'hackernews', url: 'https://example.org/3', title: 'The mayor said main street will close' },
    ]);
    const assess = vi
      .spyOn(RDACore.prototype, 'assessIntelligence')
      .mockResolvedValue({ level: 'HIGH', threatScore: 5, opportunityScore: 5, reasoning: 'r', recommendedAction: 'a' });
    const store_ = vi.spyOn(RDACore.prototype, 'storeDiscovery').mockResolvedValue(1);

    const res = await request(createApp({ scanners: { store: store as never } }))
      .post('/api/v1/admin/scans')
      .set({ 'x-api-key': KEY })
      .send({ source: 'hackernews' });
    expect(res.status).toBe(202);

    await vi.waitFor(() =>
      expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("SET status = 'completed'"))).toBe(true)
    );
    expect(assess).toHaveBeenCalledTimes(1);
    expect(assess.mock.calls[0][0].title).toBe('Agent framework for CI/CD');
    expect(store_).toHaveBeenCalledTimes(1);
    // The job records what the scanner returned and what was stored.
    const completed = mockQuery.mock.calls.find(([sql]) => String(sql).includes("SET status = 'completed'"));
    expect(completed?.[1]).toEqual([expect.any(String), 3, 1]);
    // Off-topic items are written to the filter-drop log, the same record the scheduler keeps.
    const drops = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO scan_filter_drops'));
    expect(drops).toBeDefined();
    const [sources, urls, titles, scannerId] = drops![1] as [string[], string[], string[], string];
    expect(urls).toEqual(['https://example.org/2', 'https://example.org/3']);
    expect(titles).toEqual(['Best banana bread recipe', 'The mayor said main street will close']);
    expect(sources).toEqual(['hackernews', 'hackernews']);
    expect(scannerId).toBe(stored.scannerId);
  });
});
