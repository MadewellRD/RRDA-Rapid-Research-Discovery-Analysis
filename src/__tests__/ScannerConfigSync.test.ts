import { describe, it, expect, vi, afterEach } from 'vitest';
import { ScannerRegistry, ScannerConfigSource } from '../scanners/ScannerRegistry.js';
import { ScannerConfigStore, rowToStoredConfig } from '../scanners/ScannerConfigStore.js';
import { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';
import { hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { arxivDefaultRecord } from '../scanners/ArxivScanner.js';

class MemorySource implements ScannerConfigSource {
  constructor(public records: ScannerConfigRecord[]) {}
  list = vi.fn(async () => this.records.map((r) => structuredClone(r)));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ScannerConfigStore (UPG-02)', () => {
  const row = {
    scanner_id: 'hackernews',
    scanner_type: 'hackernews',
    display_name: 'Hacker News',
    enabled: true,
    schedule: '0 * * * *',
    config: { frontPageMinScore: 100 },
    built_in: true,
    last_run_at: new Date('2026-12-19T00:00:00Z'),
    last_run_status: 'success' as const,
    last_run_error: null,
    last_health: { healthy: true, checkedAt: '2026-12-19T00:00:00.000Z' },
    created_at: new Date('2026-12-18T00:00:00Z'),
    updated_at: new Date('2026-12-18T01:00:00Z'),
  };

  it('maps a scanner_configs row to a StoredScannerConfig', () => {
    expect(rowToStoredConfig(row)).toEqual({
      scannerId: 'hackernews',
      kind: 'hackernews',
      displayName: 'Hacker News',
      enabled: true,
      schedule: '0 * * * *',
      config: { frontPageMinScore: 100 },
      builtIn: true,
      lastRunAt: '2026-12-19T00:00:00.000Z',
      lastRunStatus: 'success',
      lastRunError: null,
      lastHealth: { healthy: true, checkedAt: '2026-12-19T00:00:00.000Z' },
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T01:00:00.000Z',
    });
  });

  it('treats a NULL enabled column as the column default (true)', () => {
    expect(rowToStoredConfig({ ...row, enabled: null }).enabled).toBe(true);
  });

  it('list() and get() query scanner_configs with parameters', async () => {
    const query = vi.fn().mockResolvedValueOnce({ rows: [row] }).mockResolvedValueOnce({ rows: [] });
    const store = new ScannerConfigStore({ query } as never);
    expect((await store.list()).map((s) => s.scannerId)).toEqual(['hackernews']);
    expect(await store.get('missing')).toBeNull();
    expect(query.mock.calls[0][0]).toMatch(/FROM scanner_configs ORDER BY scanner_id/);
    expect(query.mock.calls[1][1]).toEqual(['missing']);
  });
});

describe('ScannerRegistry DB sync (UPG-02)', () => {
  it('loads every configured scanner on first sync and emits added', async () => {
    const source = new MemorySource([hackerNewsDefaultRecord, arxivDefaultRecord]);
    const registry = new ScannerRegistry(source);
    const added = vi.fn();
    registry.on('added', added);
    const result = await registry.sync();
    expect(result).toEqual({ added: ['hackernews', 'arxiv'], updated: [], removed: [], invalid: [] });
    expect(added).toHaveBeenCalledTimes(2);
    expect(registry.get('arxiv')?.schedule).toBe('0 0 * * *');
  });

  it('is a no-op when nothing changed (no re-instantiation)', async () => {
    const source = new MemorySource([hackerNewsDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    const instance = registry.get('hackernews');
    const result = await registry.sync();
    expect(result).toEqual({ added: [], updated: [], removed: [], invalid: [] });
    expect(registry.get('hackernews')).toBe(instance);
  });

  it('re-creates a scanner whose config, schedule or enabled flag changed and emits updated', async () => {
    const source = new MemorySource([hackerNewsDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    const previous = registry.get('hackernews');
    const updated = vi.fn();
    registry.on('updated', updated);

    source.records = [{ ...hackerNewsDefaultRecord, schedule: '*/30 * * * *', enabled: false }];
    const result = await registry.sync();

    expect(result.updated).toEqual(['hackernews']);
    expect(registry.get('hackernews')).not.toBe(previous);
    expect(registry.get('hackernews')?.schedule).toBe('*/30 * * * *');
    expect(registry.listEnabled()).toHaveLength(0);
    expect(updated).toHaveBeenCalledWith(registry.get('hackernews'), previous);
  });

  it('unregisters scanners whose rows were deleted and emits removed', async () => {
    const source = new MemorySource([hackerNewsDefaultRecord, arxivDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    const removed = vi.fn();
    registry.on('removed', removed);
    source.records = [arxivDefaultRecord];
    const result = await registry.sync();
    expect(result.removed).toEqual(['hackernews']);
    expect(registry.has('hackernews')).toBe(false);
    expect(removed).toHaveBeenCalledWith('hackernews', expect.objectContaining({ id: 'hackernews' }));
  });

  it('fails closed on an invalid row: unregisters the running instance and emits invalid', async () => {
    const source = new MemorySource([arxivDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    const invalid = vi.fn();
    registry.on('invalid', invalid);
    source.records = [{ ...arxivDefaultRecord, config: { maxResults: 5000 } }];
    const result = await registry.sync();
    expect(result.invalid).toEqual(['arxiv']);
    expect(registry.has('arxiv')).toBe(false);
    expect(invalid.mock.calls[0][1]).toBeInstanceOf(Error);
  });

  it('an unknown kind is reported invalid, not thrown', async () => {
    const registry = new ScannerRegistry(new MemorySource([{ ...arxivDefaultRecord, scannerId: 'x1', kind: 'nope' }]));
    const result = await registry.sync();
    expect(result.invalid).toEqual(['x1']);
  });

  it('sync() without a source throws', async () => {
    await expect(new ScannerRegistry().sync()).rejects.toThrow(/no config source/);
  });

  it('watch() polls the source on the interval and applies changes without a restart', async () => {
    vi.useFakeTimers();
    const source = new MemorySource([hackerNewsDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    registry.watch(30_000);
    expect(registry.watching).toBe(true);

    source.records = [hackerNewsDefaultRecord, arxivDefaultRecord];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(registry.has('arxiv')).toBe(true);

    registry.stopWatching();
    expect(registry.watching).toBe(false);
    source.records = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registry.has('arxiv')).toBe(true);
  });

  it('watch() survives a failed poll and keeps the last good state', async () => {
    vi.useFakeTimers();
    const source = new MemorySource([hackerNewsDefaultRecord]);
    const registry = new ScannerRegistry(source);
    await registry.sync();
    registry.watch(5_000);
    source.list.mockRejectedValueOnce(new Error('connection refused'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(registry.has('hackernews')).toBe(true);
    source.records = [];
    await vi.advanceTimersByTimeAsync(5_000);
    expect(registry.has('hackernews')).toBe(false);
    registry.stopWatching();
  });

  it('watch() rejects an interval below 1 second', () => {
    expect(() => new ScannerRegistry(new MemorySource([])).watch(10)).toThrow(/>= 1000/);
  });
});
