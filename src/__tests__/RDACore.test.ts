import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// GL-33: storeDiscovery() writes status explicitly. Mock pg so this test
// exercises the real query text without a live database, matching the
// convention used in pool.test.ts / health.test.ts / ReportGenerator.test.ts.
const mockQuery = vi.fn();
vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

describe('RDACore (src/core/RDACore.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
      GITHUB_TOKEN_1: 'test-token',
      GITHUB_USERNAME_1: 'test-user',
      LLM_PROVIDER: 'bitnet',
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('constructs without throwing given the minimum required env vars', async () => {
    const { RDACore } = await import('../core/RDACore.js');
    expect(() => new RDACore()).not.toThrow();
  });

  it('cleanJsonResponse strips a ```json fenced block down to raw JSON', async () => {
    const { RDACore } = await import('../core/RDACore.js');
    const core = new RDACore() as any;
    const fenced = '```json\n{"level":"HIGH"}\n```';
    expect(core.cleanJsonResponse(fenced)).toBe('{"level":"HIGH"}');
  });

  it('cleanJsonResponse strips an unlabeled fenced block', async () => {
    const { RDACore } = await import('../core/RDACore.js');
    const core = new RDACore() as any;
    const fenced = '```\n{"level":"MEDIUM"}\n```';
    expect(core.cleanJsonResponse(fenced)).toBe('{"level":"MEDIUM"}');
  });

  it('cleanJsonResponse passes already-clean JSON through unchanged', async () => {
    const { RDACore } = await import('../core/RDACore.js');
    const core = new RDACore() as any;
    const clean = '{"level":"LOW"}';
    expect(core.cleanJsonResponse(clean)).toBe(clean);
  });

  it('storeDiscovery writes status explicitly and preserves an archived row across re-scans (GL-33)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] });
    const { RDACore } = await import('../core/RDACore.js');
    const core = new RDACore();

    const discovery = {
      source: 'github',
      sourceId: '987654321',
      url: 'https://github.com/example/repo',
      title: 'Example repo',
      description: 'An example',
      stars: 10,
      forks: 2,
    };
    const assessment = {
      level: 'HIGH' as const,
      threatScore: 7,
      opportunityScore: 8,
      reasoning: 'test',
      recommendedAction: 'test',
    };

    const id = await core.storeDiscovery(discovery, assessment);
    expect(id).toBe(42);

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('status');
    expect(params[params.length - 1]).toBe('analyzed');
    // An already-archived row must not be revived to 'analyzed' on re-scan.
    expect(sql).toMatch(/status\s*=\s*CASE\s+WHEN\s+discoveries\.status\s*=\s*'archived'/i);
  });
});
