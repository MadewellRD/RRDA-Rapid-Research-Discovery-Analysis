import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  AutoDeepAnalysis,
  AUTO_ANALYSIS_CANDIDATES_SQL,
  AUTO_ANALYSIS_MAX_FAILURES,
  AUTO_ANALYSIS_RETRY_COOLDOWN_HOURS,
} from '../scheduler/AutoDeepAnalysis.js';
import { resetSettingsForTests } from '../config/settings.js';
import { GITHUB_REPO_URL_SQL_REGEX } from '../analyzers/githubUrl.js';

function build(ids: number[], results: Record<number, { success: boolean; error?: string }> = {}) {
  const attempts: unknown[][] = [];
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.includes('INSERT INTO deep_analysis_attempts')) {
      attempts.push(params ?? []);
      return { rows: [] };
    }
    return { rows: ids.map((id) => ({ id })) };
  });
  const analyze = vi.fn(async (id: number) => ({ discoveryId: id, durationMs: 5, ...(results[id] ?? { success: true }) }));
  const job = new AutoDeepAnalysis({ pool: { query } as never, pipeline: () => ({ analyze }) as never, pauseMs: 0 });
  return { job, query, analyze, attempts };
}

beforeEach(() => {
  resetSettingsForTests();
  vi.stubEnv('ENABLE_AUTO_ANALYSIS', '');
  vi.stubEnv('DEEP_ANALYSIS_MAX_PER_RUN', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('AutoDeepAnalysis candidate selection (G-01)', () => {
  it('selects only plain GitHub repositories scored HIGH or CRITICAL, not marked not-worth-it, with no analysis and no recent or repeated failure', () => {
    const sql = AUTO_ANALYSIS_CANDIDATES_SQL;
    expect(sql).toContain('d.url ~* $1');
    expect(sql).toContain("d.intelligence_level IN ('HIGH', 'CRITICAL')");
    expect(sql).toContain('d.should_analyze_deep IS NOT FALSE');
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM deep_analyses da WHERE da.discovery_id = d.id)');
    expect(sql).toContain("a.outcome = 'failed') < $2");
    expect(sql).toContain("make_interval(hours => $3)");
    expect(sql).toMatch(/CASE d\.intelligence_level WHEN 'CRITICAL' THEN 0 ELSE 1 END/);
    expect(sql).toContain('LIMIT $4');
  });

  it('passes the shared GitHub URL pattern, the failure limit, the cooldown and the cap', async () => {
    vi.stubEnv('DEEP_ANALYSIS_MAX_PER_RUN', '3');
    const { job, query } = build([]);
    await job.runOnce();
    expect(query).toHaveBeenCalledWith(AUTO_ANALYSIS_CANDIDATES_SQL, [GITHUB_REPO_URL_SQL_REGEX, AUTO_ANALYSIS_MAX_FAILURES, AUTO_ANALYSIS_RETRY_COOLDOWN_HOURS, 3]);
  });

  it('caps a run at 2 by default', async () => {
    const { job, query } = build([]);
    await job.runOnce();
    expect(query.mock.calls[0][1]?.[3]).toBe(2);
  });
});

describe('AutoDeepAnalysis runs (G-01)', () => {
  it('does nothing and queries nothing when ENABLE_AUTO_ANALYSIS is false', async () => {
    vi.stubEnv('ENABLE_AUTO_ANALYSIS', 'false');
    const { job, query, analyze } = build([1]);
    await expect(job.runOnce()).resolves.toEqual({ skipped: 'disabled', analysed: 0, failed: 0 });
    expect(query).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
  });

  it('is on by default', async () => {
    const { job, analyze } = build([7]);
    await job.runOnce();
    expect(analyze).toHaveBeenCalledWith(7);
  });

  it('analyses candidates in order and records a success for each', async () => {
    const { job, analyze, attempts } = build([3, 1]);
    const outcome = await job.runOnce();
    expect(analyze.mock.calls.map((c) => c[0])).toEqual([3, 1]);
    expect(outcome).toEqual({ analysed: 2, failed: 0 });
    expect(attempts).toEqual([
      [3, 'success', null, 5],
      [1, 'success', null, 5],
    ]);
  });

  it('records a failure with its reason and carries on with the next candidate', async () => {
    const { job, attempts } = build([1, 2], { 1: { success: false, error: 'Clone failed: too big' } });
    const outcome = await job.runOnce();
    expect(outcome).toEqual({ analysed: 1, failed: 1 });
    expect(attempts[0]).toEqual([1, 'failed', 'Clone failed: too big', 5]);
    expect(attempts[1][1]).toBe('success');
  });

  it('records a pipeline that cannot be built (no model key) as a failure instead of crashing', async () => {
    const attempts: unknown[][] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT')) attempts.push(params ?? []);
      return { rows: sql.includes('INSERT') ? [] : [{ id: 9 }] };
    });
    const job = new AutoDeepAnalysis({
      pool: { query } as never,
      pipeline: () => {
        throw new Error('no key');
      },
      pauseMs: 0,
    });
    await expect(job.runOnce()).resolves.toEqual({ analysed: 0, failed: 1 });
    expect(attempts[0]).toEqual([9, 'failed', 'no key', expect.any(Number)]);
  });

  it('stops the batch before the next clone when the switch is turned off mid-run', async () => {
    const { job, analyze } = build([1, 2, 3]);
    analyze.mockImplementationOnce(async (id: number) => {
      vi.stubEnv('ENABLE_AUTO_ANALYSIS', 'false');
      resetSettingsForTests();
      return { success: true, discoveryId: id, durationMs: 1 };
    });
    const outcome = await job.runOnce();
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(outcome.analysed).toBe(1);
  });

  it('skips a tick while the previous run is still going', async () => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    const { job, analyze } = build([1]);
    analyze.mockImplementation(async (id: number) => {
      await hold;
      return { success: true, discoveryId: id, durationMs: 1 };
    });
    const first = job.runOnce();
    await vi.waitFor(() => expect(job.busy).toBe(true));
    await expect(job.runOnce()).resolves.toEqual({ skipped: 'already running', analysed: 0, failed: 0 });
    release();
    await first;
    expect(job.busy).toBe(false);
  });

  it('survives a database error on the candidate query', async () => {
    const query = vi.fn(async () => {
      throw new Error('db down');
    });
    const job = new AutoDeepAnalysis({ pool: { query } as never, pipeline: () => ({ analyze: vi.fn() }) as never, pauseMs: 0 });
    await expect(job.runOnce()).resolves.toEqual({ analysed: 0, failed: 0 });
    expect(job.busy).toBe(false);
  });

  it('a failure to record an attempt does not stop the batch', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('INSERT')) throw new Error('insert failed');
      return { rows: [{ id: 1 }, { id: 2 }] };
    });
    const analyze = vi.fn(async (id: number) => ({ success: true, discoveryId: id, durationMs: 1 }));
    const job = new AutoDeepAnalysis({ pool: { query } as never, pipeline: () => ({ analyze }) as never, pauseMs: 0 });
    await expect(job.runOnce()).resolves.toEqual({ analysed: 2, failed: 0 });
  });
});
