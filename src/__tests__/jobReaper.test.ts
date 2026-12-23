import { describe, it, expect, vi } from 'vitest';
import { reapOrphanedJobs, ORPHANED_JOB_ERROR } from '../server/jobReaper.js';

describe('reapOrphanedJobs (G-16)', () => {
  it('fails every queued or running job and reports how many', async () => {
    const query = vi.fn().mockResolvedValue({ rowCount: 3 });
    expect(await reapOrphanedJobs({ query } as never)).toBe(3);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/UPDATE scan_jobs/);
    expect(sql).toMatch(/status = 'failed'/);
    expect(sql).toMatch(/status IN \('queued', 'running'\)/);
    expect(sql).toMatch(/completed_at = NOW\(\)/);
    expect(params).toEqual([ORPHANED_JOB_ERROR]);
  });

  it('returns 0 when nothing was orphaned', async () => {
    expect(await reapOrphanedJobs({ query: vi.fn().mockResolvedValue({ rowCount: 0 }) } as never)).toBe(0);
  });

  it('does not throw when the database is unavailable, so the API can still start', async () => {
    const query = vi.fn().mockRejectedValue(new Error('connection refused'));
    await expect(reapOrphanedJobs({ query } as never)).resolves.toBe(0);
  });
});
