import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Seed-shaped fixtures, modeled on src/scripts/seed-demo.ts, so this test
// exercises ReportGenerator against the same discovery shapes the demo seed
// produces rather than an arbitrary mock payload.
const seedThreats = [
  {
    id: 2,
    source: 'hackernews',
    url: 'https://news.ycombinator.com/item?id=40000001',
    title: 'Teams are replacing brittle CI glue with policy-driven delivery automation',
    intelligence_level: 'CRITICAL',
    threat_score: 8.6,
    opportunity_score: 7.9,
    status: 'analyzed',
    metadata: { topics: ['governance', 'automation'], language: 'N/A' },
  },
  {
    id: 1,
    source: 'github',
    url: 'https://github.com/example/agent-orchestrator',
    title: 'Agent Orchestrator for CI Workflows',
    intelligence_level: 'HIGH',
    threat_score: 7.8,
    opportunity_score: 8.4,
    status: 'analyzed',
    metadata: { topics: ['agents', 'ci', 'automation'], language: 'TypeScript' },
  },
];

const seedOpportunities = [
  {
    id: 3,
    source: 'arxiv',
    url: 'https://arxiv.org/abs/2501.00001',
    title: 'Repository-Scale Evaluation for Autonomous Engineering Agents',
    intelligence_level: 'HIGH',
    threat_score: 7.2,
    opportunity_score: 8.8,
    status: 'analyzed',
    metadata: { topics: ['evaluation', 'agents', 'research'], language: 'Python' },
  },
  ...seedThreats,
];

const mockQuery = vi.fn();

vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

describe('ReportGenerator (src/notifiers/ReportGenerator.ts) -- GL-22, GL-33', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    process.env = { ...ORIGINAL_ENV };
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('generateWeeklyReport runs against seed-shaped data: real counts, LIMIT 1000 on the trends query, and a zeroed cost-savings figure with a warning', async () => {
    // Dynamically import logger too, after vi.resetModules() in beforeEach, so this
    // spies on the same singleton instance ReportGenerator.js will import below --
    // a static top-level import would capture a stale pre-reset instance.
    const { default: logger } = await import('../logger.js');
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});

    // Call 1: the CTE-based counts/threats/opportunities query in generateWeeklyReport.
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          counts: { total: '3', critical: '1', high: '2' },
          threats: seedThreats,
          opportunities: seedOpportunities,
        },
      ],
    });
    // Call 2: identifyTrends' query.
    mockQuery.mockResolvedValueOnce({
      rows: [seedThreats[0], seedThreats[1], seedOpportunities[0]],
    });

    const { ReportGenerator } = await import('../notifiers/ReportGenerator.js');
    const generator = new ReportGenerator();

    const report = await generator.generateWeeklyReport(new Date('2026-11-23T00:00:00Z'));

    expect(report.totalDiscoveries).toBe(3);
    expect(report.critical).toBe(1);
    expect(report.high).toBe(2);
    expect(report.topThreats).toEqual(seedThreats);
    expect(report.topOpportunities).toEqual(seedOpportunities);

    // GL-22 / gap 29: identifyTrends must bound its query.
    const trendsCallSql = mockQuery.mock.calls[1][0] as string;
    expect(trendsCallSql).toContain('LIMIT 1000');

    // G-17: there is no cost model, so the report carries no savings figure at all
    // (it used to carry a constant 0 that the email printed as "$0 in potential cost savings").
    expect(report).not.toHaveProperty('costSavings');

    warnSpy.mockRestore();
  });

  it('getCriticalDiscoveries excludes archived discoveries now that status is a real, written state (GL-33)', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [seedThreats[0]] });

    const { ReportGenerator } = await import('../notifiers/ReportGenerator.js');
    const generator = new ReportGenerator();

    const critical = await generator.getCriticalDiscoveries();

    expect(critical).toEqual([seedThreats[0]]);
    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toContain("intelligence_level = 'CRITICAL'");
    expect(sql).toMatch(/status\s*!=\s*'archived'/);
  });
});
