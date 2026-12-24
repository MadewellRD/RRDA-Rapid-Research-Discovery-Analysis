import { describe, it, expect, vi, afterEach } from 'vitest';
import logger from '../logger.js';
import fs from 'fs';
import path from 'path';
import { InnovationScheduler, SchedulerDeps, TIMEZONE, MAX_CONFIG_POLL_MS } from '../scheduler/InnovationScheduler.js';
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
    alerts: { sendDailyDigest: vi.fn(async () => undefined), sendWeeklyReport: vi.fn(async () => undefined), processDiscovery: vi.fn(async () => undefined), processAcceptedProposals: vi.fn(async () => 0) },
    autoDeepAnalysis: { runOnce: vi.fn(async () => ({ analysed: 0, failed: 0 })) },
    pool: { query } as never,
    schedule: vi.fn((expression: string, fn: () => void, options: { timezone: string }) => {
      expect(options.timezone).toBe(TIMEZONE);
      const task: FakeTask = { expression, fn, stop: vi.fn() };
      tasks.push(task);
      return task as never;
    }),
    closePool: vi.fn(async () => undefined),
    assessDelayMs: 0,
    runRecorder: { recordRun: vi.fn(async () => undefined) },
    configPollMs: 30_000,
    shutdownGraceMs: 1_000,
  };
  return { scheduler: new InnovationScheduler(deps), tasks, registry, core, query, deps, source: (registry as unknown as { source: MemorySource }).source };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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
    // Only the innovation cycle, the deep-analysis pass, the accepted-proposal notices and the two alert crons remain.
    expect(tasks.map((t) => t.expression)).toEqual(['*/20 * * * *', '*/10 * * * *', '*/5 * * * *', '0 8 * * *', '0 9 * * 1']);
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

  it('G-02: a stored discovery is handed to the alert path with its stored id, and a failing alert does not stop the scan', async () => {
    const h = harness([hackerNewsDefaultRecord]);
    await h.scheduler.start({ runInitial: false });
    const processDiscovery = h.deps.alerts!.processDiscovery as ReturnType<typeof vi.fn>;
    processDiscovery.mockRejectedValueOnce(new Error('slack down'));
    h.core.storeDiscovery.mockResolvedValueOnce(41).mockResolvedValueOnce(42);
    vi.spyOn(h.registry.get('hackernews')!, 'scan').mockResolvedValue([
      { source: 'hackernews', url: 'https://x/ai-one', title: 'AI agent one' },
      { source: 'hackernews', url: 'https://x/ai-two', title: 'AI agent two' },
    ]);
    await h.scheduler.runScanner('hackernews');
    expect(h.core.storeDiscovery).toHaveBeenCalledTimes(2);
    expect(processDiscovery).toHaveBeenCalledTimes(2);
    expect(processDiscovery.mock.calls[0][0]).toMatchObject({ id: 41, url: 'https://x/ai-one' });
    expect(processDiscovery.mock.calls[1][0]).toMatchObject({ id: 42 });
    expect(processDiscovery.mock.calls[1][1]).toMatchObject({ level: 'HIGH' });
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

  it('backs off an item whose assessment failed (G-12): skipped until the retry time, doubled on repeat, cleared on success', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-23T00:00:00Z'));
    const { scheduler, registry, core } = harness([hackerNewsDefaultRecord]);
    await registry.sync();
    const item: Discovery = { source: 'hackernews', url: 'https://x/ai-bad', title: 'An AI agent that breaks the model' };
    vi.spyOn(registry.get('hackernews')!, 'scan').mockResolvedValue([item]);
    core.assessIntelligence.mockRejectedValueOnce(new Error('bad reply 1')).mockRejectedValueOnce(new Error('bad reply 2'));

    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-23T00:10:00Z'));
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-12-23T00:16:00Z'));
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(2);

    // second failure doubles the wait to 30 minutes
    vi.setSystemTime(new Date('2026-12-23T00:40:00Z'));
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(2);

    vi.setSystemTime(new Date('2026-12-23T00:50:00Z'));
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(3);
    expect(core.storeDiscovery).toHaveBeenCalledTimes(1);
  });

  it('a failed assessment does not stop the rest of the batch (G-12)', async () => {
    const { scheduler, registry, core } = harness([hackerNewsDefaultRecord]);
    await registry.sync();
    vi.spyOn(registry.get('hackernews')!, 'scan').mockResolvedValue([
      { source: 'hackernews', url: 'https://x/ai-1', title: 'AI agent one' },
      { source: 'hackernews', url: 'https://x/ai-2', title: 'AI agent two' },
    ]);
    core.assessIntelligence.mockRejectedValueOnce(new Error('bad reply'));
    await scheduler.runScanner('hackernews');
    expect(core.assessIntelligence).toHaveBeenCalledTimes(2);
    expect(core.storeDiscovery).toHaveBeenCalledTimes(1);
    expect(core.storeDiscovery.mock.calls[0][0]).toMatchObject({ url: 'https://x/ai-2' });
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

function liveTasks(tasks: FakeTask[]) {
  return tasks.filter((t) => t.stop.mock.calls.length === 0);
}

describe('InnovationScheduler dynamic scheduling and hot reload (UPG-05)', () => {
  async function started(records: ScannerConfigRecord[]) {
    vi.useFakeTimers();
    const h = harness(records);
    await h.scheduler.start({ runInitial: false });
    return h;
  }

  it('creates a cron task for a scanner added via config, within one poll interval and without a restart', async () => {
    const h = await started([hackerNewsDefaultRecord]);
    h.source.records = [hackerNewsDefaultRecord, { ...arxivDefaultRecord, schedule: '15 2 * * *' }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual(['arxiv', 'hackernews']);
    expect(liveTasks(h.tasks).map((t) => t.expression)).toContain('15 2 * * *');
    await h.scheduler.shutdown();
  });

  it('applies a changed cron schedule: old task destroyed, new task created with the new expression', async () => {
    const h = await started([hackerNewsDefaultRecord]);
    const original = h.tasks.find((t) => t.expression === '0 * * * *')!;
    h.source.records = [{ ...hackerNewsDefaultRecord, schedule: '*/10 * * * *' }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(original.stop).toHaveBeenCalled();
    expect(liveTasks(h.tasks).map((t) => t.expression)).toContain('*/10 * * * *');
    expect(h.scheduler.scheduledScannerIds()).toEqual(['hackernews']);
    await h.scheduler.shutdown();
  });

  it('respects enabled: disabling destroys the task, re-enabling recreates it', async () => {
    const h = await started([hackerNewsDefaultRecord]);
    h.source.records = [{ ...hackerNewsDefaultRecord, enabled: false }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual([]);
    h.source.records = [hackerNewsDefaultRecord];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual(['hackernews']);
    await h.scheduler.shutdown();
  });

  it('a disabled scanner added via config gets no cron task', async () => {
    const h = await started([]);
    h.source.records = [{ ...redditDefaultRecord, enabled: false }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.registry.has('reddit')).toBe(true);
    expect(h.scheduler.scheduledScannerIds()).toEqual([]);
    await h.scheduler.shutdown();
  });

  it('destroys the task of a removed scanner and of a scanner whose config became invalid', async () => {
    const h = await started([hackerNewsDefaultRecord, arxivDefaultRecord]);
    h.source.records = [{ ...arxivDefaultRecord, config: { maxResults: 999 } }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual([]);
    expect(liveTasks(h.tasks).map((t) => t.expression)).toEqual(['*/20 * * * *', '*/10 * * * *', '*/5 * * * *', '0 8 * * *', '0 9 * * 1']);
    await h.scheduler.shutdown();
  });

  it('defaults the poll to 30 s and refuses intervals that break the 60 s hot-reload bound', () => {
    expect(() => harness([]).scheduler).not.toThrow();
    const base = harness([]).deps;
    expect(() => new InnovationScheduler({ ...base, configPollMs: MAX_CONFIG_POLL_MS + 1 })).toThrow(/between 1000 and 60000/);
    expect(() => new InnovationScheduler({ ...base, configPollMs: 500 })).toThrow(/between 1000 and 60000/);
  });

  it('mutex keyed by scanner id: overlapping runs of one id are skipped, other ids run concurrently', async () => {
    const h = harness([hackerNewsDefaultRecord, redditDefaultRecord]);
    await h.registry.sync();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const hnScan = vi.spyOn(h.registry.get('hackernews')!, 'scan').mockImplementation(async () => {
      await gate;
      return [];
    });
    const redditScan = vi.spyOn(h.registry.get('reddit')!, 'scan').mockResolvedValue([]);

    const first = h.scheduler.runScanner('hackernews');
    await h.scheduler.runScanner('hackernews');
    await h.scheduler.runScanner('reddit');
    expect(hnScan).toHaveBeenCalledTimes(1);
    expect(redditScan).toHaveBeenCalledTimes(1);

    release();
    await first;
    await h.scheduler.runScanner('hackernews');
    expect(hnScan).toHaveBeenCalledTimes(2);
  });

  it('picks up a scanner added while the initial startup scan is still running (DEC-20261223-001)', async () => {
    vi.useFakeTimers();
    const h = harness([hackerNewsDefaultRecord]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const innovation = h.deps.innovation!.run as ReturnType<typeof vi.fn>;
    innovation.mockImplementation(async () => {
      await gate;
      return null;
    });
    const started = h.scheduler.start({ runInitial: true });
    await vi.advanceTimersByTimeAsync(0);
    h.source.records = [hackerNewsDefaultRecord, { ...arxivDefaultRecord, schedule: '15 2 * * *' }];
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual(['arxiv', 'hackernews']);
    release();
    await started;
    await h.scheduler.shutdown();
  });

  it('skips an overlapping innovation cycle', async () => {
    const h = harness([]);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const run = h.deps.innovation!.run as ReturnType<typeof vi.fn>;
    run.mockImplementation(async () => {
      await gate;
      return null;
    });
    const first = h.scheduler.runInnovationCycle();
    await h.scheduler.runInnovationCycle();
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await first;
    await h.scheduler.runInnovationCycle();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a run in flight during a config update finishes; the replaced instance does not double-run', async () => {
    vi.useFakeTimers();
    const h = harness([hackerNewsDefaultRecord]);
    await h.scheduler.start({ runInitial: false });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(h.registry.get('hackernews')!, 'scan').mockImplementation(async () => {
      await gate;
      return [];
    });
    const inFlight = h.scheduler.runScanner('hackernews');

    h.source.records = [{ ...hackerNewsDefaultRecord, schedule: '*/5 * * * *' }];
    await vi.advanceTimersByTimeAsync(30_000);
    const replacement = h.registry.get('hackernews')!;
    const replacementScan = vi.spyOn(replacement, 'scan').mockResolvedValue([]);
    liveTasks(h.tasks).find((t) => t.expression === '*/5 * * * *')!.fn();
    expect(replacementScan).not.toHaveBeenCalled();

    release();
    await inFlight;
    await h.scheduler.shutdown();
  });

  it('records each run outcome and derived health on the scanner row', async () => {
    const h = harness([hackerNewsDefaultRecord]);
    await h.registry.sync();
    const scan = vi.spyOn(h.registry.get('hackernews')!, 'scan').mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('HTTP 503'));
    await h.scheduler.runScanner('hackernews');
    await h.scheduler.runScanner('hackernews');
    expect(scan).toHaveBeenCalledTimes(2);
    const calls = (h.deps.runRecorder!.recordRun as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0]).toEqual(['hackernews', expect.objectContaining({ status: 'success', error: null, health: expect.objectContaining({ healthy: true }) })]);
    expect(calls[1]).toEqual(['hackernews', expect.objectContaining({ status: 'failure', error: 'HTTP 503', health: expect.objectContaining({ healthy: false, message: 'HTTP 503' }) })]);
  });

  it('a failure to record the run outcome does not break the scheduler', async () => {
    const h = harness([hackerNewsDefaultRecord]);
    await h.registry.sync();
    vi.spyOn(h.registry.get('hackernews')!, 'scan').mockResolvedValue([]);
    (h.deps.runRecorder!.recordRun as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('db down'));
    await expect(h.scheduler.runScanner('hackernews')).resolves.toBeUndefined();
  });

  it('logs identify each scanner by its registered id', async () => {
    const info = vi.spyOn(logger, 'info');
    const h = harness([{ ...hackerNewsDefaultRecord, scannerId: 'hn-ai-watch' }]);
    await h.scheduler.start({ runInitial: false });
    vi.spyOn(h.registry.get('hn-ai-watch')!, 'scan').mockResolvedValue([]);
    await h.scheduler.runScanner('hn-ai-watch');
    const lines = info.mock.calls.map((c) => String(c[0]));
    expect(lines).toContain('[SCHEDULER] [hn-ai-watch] scheduled "0 * * * *" (America/Los_Angeles)');
    expect(lines).toContain('[SCAN] [hn-ai-watch] starting');
    expect(lines.some((l) => l.startsWith('[SCAN] [hn-ai-watch] finished in'))).toBe(true);
    await h.scheduler.shutdown();
  });

  it('startup line reports the provider and models the LLM client will actually call (DEF-20261222-001 addendum)', async () => {
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    vi.stubEnv('BITNET_MODEL', 'nemotron-3.5-bolt-e4b');
    vi.stubEnv('INNOVATION_CREATIVE_MODEL', '');
    const info = vi.spyOn(logger, 'info');
    const local = harness([hackerNewsDefaultRecord]);
    await local.scheduler.start({ runInitial: false });
    const localLine = info.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith('INNOVATION AGENT:'));
    expect(localLine).toBe('INNOVATION AGENT: every 20 minutes, provider bitnet, scoring model nemotron-3.5-bolt-e4b, creative model nemotron-3.5-bolt-e4b');
    await local.scheduler.shutdown();

    vi.stubEnv('LLM_PROVIDER', 'openai');
    vi.stubEnv('INNOVATION_MODEL', '');
    vi.stubEnv('INNOVATION_CREATIVE_MODEL', 'gpt-4o-custom');
    info.mockClear();
    const hosted = harness([hackerNewsDefaultRecord]);
    await hosted.scheduler.start({ runInitial: false });
    const hostedLine = info.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith('INNOVATION AGENT:'));
    expect(hostedLine).toBe('INNOVATION AGENT: every 20 minutes, provider openai, scoring model gpt-4o-mini, creative model gpt-4o-custom');
    await hosted.scheduler.shutdown();
  });

  it('graceful shutdown stops watching, destroys every dynamic task and waits for in-flight scans', async () => {
    const h = harness([hackerNewsDefaultRecord, redditDefaultRecord]);
    await h.scheduler.start({ runInitial: false });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let finished = false;
    vi.spyOn(h.registry.get('reddit')!, 'scan').mockImplementation(async () => {
      await gate;
      finished = true;
      return [];
    });
    void h.scheduler.runScanner('reddit');

    const done = h.scheduler.shutdown();
    expect(h.registry.watching).toBe(false);
    expect(h.scheduler.scheduledScannerIds()).toEqual([]);
    expect(h.deps.closePool).not.toHaveBeenCalled();
    release();
    await done;
    expect(finished).toBe(true);
    expect(h.deps.closePool).toHaveBeenCalled();
    expect(h.registry.listenerCount('added')).toBe(0);
  });

  it('shutdown gives up waiting after the grace period', async () => {
    const h = harness([redditDefaultRecord]);
    await h.scheduler.start({ runInitial: false });
    vi.spyOn(h.registry.get('reddit')!, 'scan').mockImplementation(() => new Promise(() => undefined));
    void h.scheduler.runScanner('reddit');
    const warn = vi.spyOn(logger, 'warn');
    await h.scheduler.shutdown();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('grace expired'))).toBe(true);
    expect(h.deps.closePool).toHaveBeenCalled();
  });

  it('config changes after shutdown create no tasks', async () => {
    vi.useFakeTimers();
    const h = harness([hackerNewsDefaultRecord]);
    await h.scheduler.start({ runInitial: false });
    await h.scheduler.shutdown();
    h.source.records = [hackerNewsDefaultRecord, arxivDefaultRecord];
    await h.registry.sync();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.scheduler.scheduledScannerIds()).toEqual([]);
  });
});

describe('automatic deep analysis in the scheduler (G-01)', () => {
  it('runs the deep-analysis job on its ten-minute tick and counts a throwing pass as an error without crashing', async () => {
    const h = harness([]);
    await h.scheduler.start({ runInitial: false });
    const task = h.tasks.find((t) => t.expression === '*/10 * * * *');
    expect(task).toBeDefined();
    task!.fn();
    await vi.waitFor(() => expect(h.deps.autoDeepAnalysis!.runOnce).toHaveBeenCalledTimes(1));
    (h.deps.autoDeepAnalysis!.runOnce as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('boom'));
    await h.scheduler.runDeepAnalysis();
    await h.scheduler.shutdown();
  });

  it('does not start a second pass while one is in flight, and shutdown waits for it', async () => {
    const h = harness([]);
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    (h.deps.autoDeepAnalysis!.runOnce as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await gate;
      return { analysed: 1, failed: 0 };
    });
    await h.scheduler.start({ runInitial: false });
    const first = h.scheduler.runDeepAnalysis();
    await h.scheduler.runDeepAnalysis();
    expect(h.deps.autoDeepAnalysis!.runOnce).toHaveBeenCalledTimes(1);
    let closed = false;
    (h.deps.closePool as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      closed = true;
    });
    const shutdown = h.scheduler.shutdown();
    await Promise.resolve();
    expect(closed).toBe(false);
    finish();
    await first;
    await shutdown;
    expect(closed).toBe(true);
  });

  it('starts no pass after shutdown', async () => {
    const h = harness([]);
    await h.scheduler.start({ runInitial: false });
    await h.scheduler.shutdown();
    await h.scheduler.runDeepAnalysis();
    expect(h.deps.autoDeepAnalysis!.runOnce).not.toHaveBeenCalled();
  });
});

describe('Innovation interval is a live setting (G-03)', () => {
  async function started() {
    vi.useFakeTimers();
    const h = harness([]);
    await h.scheduler.start({ runInitial: false });
    return h;
  }

  it('uses 20 minutes when INNOVATION_CYCLE_MINUTES is unset and honours a configured value at start', async () => {
    const unset = await started();
    expect(unset.tasks[0].expression).toBe('*/20 * * * *');
    await unset.scheduler.shutdown();

    vi.stubEnv('INNOVATION_CYCLE_MINUTES', '30');
    const set = await started();
    expect(set.tasks[0].expression).toBe('*/30 * * * *');
    await set.scheduler.shutdown();
  });

  it('replaces the cron task within one poll interval when the setting changes, with no restart', async () => {
    const h = await started();
    expect(liveTasks(h.tasks).map((t) => t.expression)[0]).toBe('*/20 * * * *');

    vi.stubEnv('INNOVATION_CYCLE_MINUTES', '120');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(h.tasks[0].stop).toHaveBeenCalledTimes(1);
    expect(liveTasks(h.tasks).map((t) => t.expression)).toEqual(['*/10 * * * *', '*/5 * * * *', '0 8 * * *', '0 9 * * 1', '0 */2 * * *']);

    // unchanged setting: no churn
    await vi.advanceTimersByTimeAsync(90_000);
    expect(h.tasks).toHaveLength(6);
    await h.scheduler.shutdown();
  });

  it('falls back to 20 minutes for a value that would not mean what it says', async () => {
    vi.stubEnv('INNOVATION_CYCLE_MINUTES', '45');
    const h = await started();
    expect(h.tasks[0].expression).toBe('*/20 * * * *');
    await h.scheduler.shutdown();
  });

  it('stops watching the setting at shutdown', async () => {
    const h = await started();
    await h.scheduler.shutdown();
    vi.stubEnv('INNOVATION_CYCLE_MINUTES', '60');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(h.tasks).toHaveLength(5);
  });

  it('cron expressions are exact for every offered interval', async () => {
    const { innovationCronExpression } = await import('../scheduler/InnovationScheduler.js');
    const { getDefinition } = await import('../config/registry.js');
    const expected: Record<string, string> = {
      '5': '*/5 * * * *', '10': '*/10 * * * *', '15': '*/15 * * * *', '20': '*/20 * * * *', '30': '*/30 * * * *',
      '60': '0 */1 * * *', '120': '0 */2 * * *', '180': '0 */3 * * *', '360': '0 */6 * * *', '720': '0 */12 * * *', '1440': '0 0 * * *',
    };
    expect([...(getDefinition('INNOVATION_CYCLE_MINUTES')?.options ?? [])]).toEqual(Object.keys(expected));
    for (const [minutes, cron] of Object.entries(expected)) expect(innovationCronExpression(Number(minutes))).toBe(cron);
  });
});

describe('accepted-proposal notices in the scheduler (G-04)', () => {
  it('runs processAcceptedProposals every five minutes and survives it throwing', async () => {
    const h = harness([]);
    await h.scheduler.start({ runInitial: false });
    const task = h.tasks.find((t) => t.expression === '*/5 * * * *');
    expect(task).toBeDefined();
    const fn = h.deps.alerts!.processAcceptedProposals as ReturnType<typeof vi.fn>;
    task!.fn();
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    fn.mockRejectedValueOnce(new Error('db down'));
    task!.fn();
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    await h.scheduler.shutdown();
  });
});
