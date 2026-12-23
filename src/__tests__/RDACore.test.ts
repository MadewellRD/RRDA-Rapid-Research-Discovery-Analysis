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

  describe('assessIntelligence validation and repair (G-12)', () => {
    const discovery = { source: 'github_trending', url: 'https://github.com/o/r', title: 'AI agent' };
    const good = JSON.stringify({ level: 'HIGH', threatScore: 7, opportunityScore: 6, reasoning: 'r', recommendedAction: 'a' });
    const reply = (content: string) => ({ choices: [{ message: { content } }], usage: { total_tokens: 10 } });

    async function coreWith(create: ReturnType<typeof vi.fn>) {
      const { RDACore } = await import('../core/RDACore.js');
      const core = new RDACore() as any;
      core.llm = { chat: { completions: { create } } };
      return core as InstanceType<typeof RDACore>;
    }

    it('makes one call when the first reply is valid', async () => {
      const create = vi.fn().mockResolvedValueOnce(reply(good));
      const core = await coreWith(create);
      const result = await core.assessIntelligence({ ...discovery });
      expect(result.level).toBe('HIGH');
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('sends an invalid reply back once with the problems listed, then accepts the repair', async () => {
      const bad = JSON.stringify({ level: 'Urgent', threatScore: 85, opportunityScore: 6 });
      const create = vi.fn().mockResolvedValueOnce(reply(bad)).mockResolvedValueOnce(reply(good));
      const core = await coreWith(create);
      const result = await core.assessIntelligence({ ...discovery });
      expect(result.threatScore).toBe(7);
      expect(create).toHaveBeenCalledTimes(2);
      const second = create.mock.calls[1][0];
      expect(second.temperature).toBe(0);
      expect(second.messages).toHaveLength(3);
      expect(second.messages[1]).toEqual({ role: 'assistant', content: bad });
      expect(second.messages[2].content).toContain('level must be exactly one of');
      expect(second.messages[2].content).toContain('threatScore must be from 0 to 10, got 85');
    });

    it('throws AssessmentValidationError after one failed repair and never makes a third call', async () => {
      const { AssessmentValidationError } = await import('../core/assessmentSchema.js');
      const create = vi.fn().mockResolvedValue(reply('not json at all'));
      const core = await coreWith(create);
      await expect(core.assessIntelligence({ ...discovery })).rejects.toBeInstanceOf(AssessmentValidationError);
      expect(create).toHaveBeenCalledTimes(2);
    });

    it('does not retry when the LLM call itself fails', async () => {
      const create = vi.fn().mockRejectedValue(new Error('timeout'));
      const core = await coreWith(create);
      await expect(core.assessIntelligence({ ...discovery })).rejects.toThrow('timeout');
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('treats an empty completion as an invalid reply', async () => {
      const create = vi.fn().mockResolvedValueOnce({ choices: [{ message: { content: null } }] }).mockResolvedValueOnce(reply(good));
      const core = await coreWith(create);
      expect((await core.assessIntelligence({ ...discovery })).level).toBe('HIGH');
      expect(create).toHaveBeenCalledTimes(2);
    });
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

  describe('storeDiscovery persists engagement counters (G-13)', () => {
    const assessment = { level: 'HIGH' as const, threatScore: 5, opportunityScore: 5, reasoning: 'r', recommendedAction: 'a' };
    const base = { source: 'hackernews', sourceId: '9', url: 'https://news.ycombinator.com/item?id=9', title: 'Show HN: agent', description: 'd' };

    async function store(extra: Record<string, unknown>) {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
      const { RDACore } = await import('../core/RDACore.js');
      await new RDACore().storeDiscovery({ ...base, ...extra } as never, assessment);
      return mockQuery.mock.calls[0] as [string, unknown[]];
    }

    it('writes upvotes and comments and refreshes them on re-scan', async () => {
      const [sql, params] = await store({ upvotes: 412, comments: 87 });
      expect(sql).toMatch(/upvotes\s*=\s*EXCLUDED\.upvotes/);
      expect(sql).toMatch(/comments\s*=\s*EXCLUDED\.comments/);
      expect(params[15]).toBe(412);
      expect(params[16]).toBe(87);
      expect(params[params.length - 1]).toBe('analyzed');
    });

    it('stores 0 for a missing, non-finite or fractional counter', async () => {
      const [, a] = await store({});
      expect(a[15]).toBe(0);
      expect(a[16]).toBe(0);
      mockQuery.mockReset();
      const [, b] = await store({ upvotes: Number.NaN, comments: 12.9 });
      expect(b[15]).toBe(0);
      expect(b[16]).toBe(12);
    });

    it('keeps a negative Reddit score as is', async () => {
      const [, params] = await store({ upvotes: -4, comments: 0 });
      expect(params[15]).toBe(-4);
    });
  });

  describe('storeDiscovery persists the assessment output (G-05)', () => {
    const discovery = {
      source: 'github',
      sourceId: '1',
      url: 'https://github.com/example/repo',
      title: 'Example repo',
      description: 'An example',
      stars: 10,
      forks: 2,
    };

    it('writes reasoning, recommended action, deep flag, model and assessment time', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 7 }] });
      process.env.BITNET_MODEL = 'test-model';
      const { RDACore } = await import('../core/RDACore.js');
      const core = new RDACore();

      await core.storeDiscovery(discovery, {
        level: 'CRITICAL',
        threatScore: 9,
        opportunityScore: 4,
        reasoning: '  Direct competitor in the same niche.  ',
        recommendedAction: 'Track the team and compare differentiation',
        shouldAnalyzeDeep: true,
      });

      const [sql, params] = mockQuery.mock.calls[0];
      for (const column of ['reasoning', 'recommended_action', 'should_analyze_deep', 'assessed_model', 'assessed_at']) {
        expect(sql).toContain(column);
        // Re-scoring a known discovery must refresh the explanation along with the score.
        expect(sql).toMatch(new RegExp(`${column}\\s*=\\s*EXCLUDED\\.${column}`));
      }
      expect(params).toContain('Direct competitor in the same niche.');
      expect(params).toContain('Track the team and compare differentiation');
      expect(params).toContain(true);
      expect(params).toContain('test-model');
      expect(params[params.length - 1]).toBe('analyzed');
    });

    it('stores NULL when the model omitted a field and never throws', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 8 }] });
      const { RDACore } = await import('../core/RDACore.js');
      const core = new RDACore();

      await core.storeDiscovery(discovery, {
        level: 'LOW',
        threatScore: 1,
        opportunityScore: 1,
        reasoning: undefined as unknown as string,
        recommendedAction: '   ',
      });

      const params = mockQuery.mock.calls[0][1] as unknown[];
      // reasoning, recommended_action, should_analyze_deep are params 12 to 14.
      expect(params[11]).toBeNull();
      expect(params[12]).toBeNull();
      expect(params[13]).toBeNull();
    });

    it('caps runaway text and ignores a non-boolean deep flag', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: 9 }] });
      const { RDACore } = await import('../core/RDACore.js');
      const core = new RDACore();

      await core.storeDiscovery(discovery, {
        level: 'MEDIUM',
        threatScore: 5,
        opportunityScore: 5,
        reasoning: 'r'.repeat(10_000),
        recommendedAction: 'a'.repeat(5_000),
        shouldAnalyzeDeep: 'yes' as unknown as boolean,
      });

      const params = mockQuery.mock.calls[0][1] as unknown[];
      expect((params[11] as string).length).toBe(4000);
      expect((params[12] as string).length).toBe(1000);
      expect(params[13]).toBeNull();
    });
  });
});
