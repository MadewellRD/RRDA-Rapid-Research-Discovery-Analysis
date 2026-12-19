import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { InnovationScheduler, SchedulerDeps, TIMEZONE } from '../scheduler/InnovationScheduler.js';
import { ScannerRegistry, ScannerConfigSource } from '../scanners/ScannerRegistry.js';
import { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';
import { hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { arxivDefaultRecord } from '../scanners/ArxivScanner.js';
import { redditDefaultRecord } from '../scanners/RedditScanner.js';
import { Discovery } from '../types/index.js';

class MemorySource implements ScannerConfigSource {
  constructor(public records: ScannerConfigRecord[]) {}
  list = vi.fn(async () => this.records.map((r) => structuredClone(r)));
}

interface FakeTask {
  expression: string;
  fn: () => void;
  stop: ReturnType<typeof vi.fn>;
}

function harness(records: ScannerConfigRecord[], existing: Array<{ source: string; url: string }> = []) {
  const tasks: FakeTask[] = [];
  const registry = new ScannerRegistry(new MemorySource(records));
  const query = vi.fn(async (sql: string, params?: unknown[]) => {
    if (sql.startsWith('SELECT COUNT(*) FROM discoveries')) return { rows: [{ count: '0' }] };
    if (sql.startsWith('SELECT id FROM discoveries')) {
      const [source, url] = params as [string, string];
      return { rows: existing.some((e) => e.source === source && e.url === url) ? [{ id: 1 }] : [] };
    }
    return { rows: [] };
  });
  const core = {
    assessIntelligence: vi.fn(async () => ({ level: 'HIGH' as const, threatScore: 5, opportunityScore: 5, reasoning: '', recommendedAction: '' })),
    storeDiscovery: vi.fn(async (_discovery: Discovery, _assessment: unknown) => 1),
  };
  const deps: Partial<SchedulerDeps> = {
    registry,
    core,
    innovation: { run: vi.fn(async () => null) },
    alerts: { sendDailyDigest: vi.fn(async () => undefined), sendWeeklyReport: vi.fn(async () => undefined) },
    pool: { query } as never,
    schedule: vi.fn((expression: string, fn: () => void, options: { timezone: string }) => {
      expect(options.timezone).toBe(TIMEZONE);
      const task: FakeTask = { expression, fn, stop: vi.fn() };
      tasks.push(task);
      return task as never;
    }),
    closePool: vi.fn(async () => undefined),
    assessDelayMs: 0,
  };
  return { scheduler: new InnovationScheduler(deps), tasks, registry, core, query, deps };
}

describe('InnovationScheduler config sourced from the database (UPG-02)', () => {
  it('schedules exactly the enabled scanners from scanner_configs with their DB cron expressions', async () => {
    const { scheduler, tasks } = harness([
      { ...hackerNewsDefaultRecord, schedule: '5 * * * *' },
      { ...arxivDefaultRecord, enabled: false },
      redditDefaultRecord,
    ]);
    await scheduler.start({ runInitial: false });

    expect(scheduler.scheduledScannerIds()).toEqual(['hackernews', 'reddit']);
    const expressions = tasks.map((t) => t.expression);
    expect(expressions).toContain('5 * * * *');
    expect(expressions).toContain('0 */6 * * *');
    expect(expressions).not.toContain('0 0 * * *');
  });

  it('with no scanner rows, schedules no scanners (no hardcoded fallback)', async () => {
    const { scheduler, tasks } = harness([]);
    await scheduler.start({ runInitial: false });
    expect(scheduler.scheduledScannerIds()).toEqual([]);
    // Only the innovation cycle and the two alert crons remain.
    expect(tasks.map((t) => t.expression)).toEqual(['*/20 * * * *', '0 8 * * *', '0 9 * * 1']);
  });

  it('scheduler source contains no scanner imports, scanner parameters or scanner cron literals', () => {
    for (const file of ['InnovationScheduler.ts', 'index.ts']) {
      const source = fs.readFileSync(path.join(process.cwd(), 'src', 'scheduler', file), 'utf8');
      expect(source).not.toMatch(/(GitHub|HackerNews|Reddit|Arxiv)Scanner/);
      expect(source).not.toMatch(/\*\/15 \* \* \* \*|0 \*\/6 \* \* \*|minScore|subreddits|cs\.AI/);
    }
  });

  it('a cron tick runs that scanner through the registry and stores new discoveries', async () => {
    const { scheduler, tasks, registry, core } = harness([hackerNewsDefaultRecord]);
    await scheduler.start({ runInitial: false });
    const discoveries: Discovery[] = [{ source: 'hackernews', url: 'https://x/ai-agent', title: 'An AI agent framework' }];
    vi.spyOn(registry.get('hackernews')!, 'scan').mockResolvedValue(discoveries);

    tasks.find((t) => t.expression === '0 * * * *')!.fn();
    await vi.waitFor(() => expect(core.storeDiscovery).toHaveBeenCalledTimes(1));
    expect(core.assessIntelligence).toHaveBeenCalledWith(discoveries[0]);
  });

  it('dedups on each discovery own source (audit UA-02): stored hackernews_show and arxiv_category rows are not re-assessed', async () => {
    const { scheduler, registry, core } = harness([hackerNewsDefaultRecord], [
      { source: 'hackernews_show', url: 'https://x/show-ai' },
      { source: 'arxiv_category', url: 'https://arxiv/llm' },
    ]);
    await registry.sync();
    vi.spyOn(registry.get('hackernews')!, 'scan').mockResolvedValue([
      { source: 'hackernews_show', url: 'https://x/show-ai', title: 'Show HN: AI tool' },
      { source: 'arxiv_category', url: 'https://arxiv/llm', title: 'LLM agents paper' },
      { source: 'hackernews', url: 'https://x/new-ai', title: 'New AI agent' },
    ]);
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(1);
    expect(core.storeDiscovery.mock.calls[0][0]).toMatchObject({ url: 'https://x/new-ai' });
  });

  it('filters off-topic discoveries before assessment', async () => {
    const { scheduler, registry, core } = harness([hackerNewsDefaultRecord]);
    await registry.sync();
    vi.spyOn(registry.get('hackernews')!, 'scan').mockResolvedValue([{ source: 'hackernews', url: 'https://x/cats', title: 'Cute cats' }]);
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).not.toHaveBeenCalled();
  });

  it('shutdown() stops every scanner and system cron and closes the pool', async () => {
    const { scheduler, tasks, deps } = harness([hackerNewsDefaultRecord, redditDefaultRecord]);
    await scheduler.start({ runInitial: false });
    await scheduler.shutdown();
    for (const task of tasks) expect(task.stop).toHaveBeenCalled();
    expect(scheduler.scheduledScannerIds()).toEqual([]);
    expect(deps.closePool).toHaveBeenCalled();
  });
});
