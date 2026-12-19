import { describe, it, expect, vi } from 'vitest';

const query = vi.fn();
vi.mock('../database/pool.js', () => ({ getPool: () => ({ query }) }));

const { dbKnownUrlLookup } = await import('../scanners/RssFeedScanner.js');

describe('RSS DB dedup lookup (UPG-07)', () => {
  it('queries discoveries.url with a text[] parameter and returns the matches', async () => {
    query.mockResolvedValueOnce({ rows: [{ url: 'https://a.test/1' }] });
    const known = await dbKnownUrlLookup(['https://a.test/1', 'https://a.test/2']);
    expect(query).toHaveBeenCalledWith('SELECT DISTINCT url FROM discoveries WHERE url = ANY($1::text[])', [['https://a.test/1', 'https://a.test/2']]);
    expect([...known]).toEqual(['https://a.test/1']);
  });

  it('skips the query for an empty candidate list', async () => {
    query.mockClear();
    expect((await dbKnownUrlLookup([])).size).toBe(0);
    expect(query).not.toHaveBeenCalled();
  });
});
