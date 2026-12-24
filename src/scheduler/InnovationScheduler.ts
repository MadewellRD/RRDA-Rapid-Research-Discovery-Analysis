import cron, { ScheduledTask } from 'node-cron';
import type { Pool } from 'pg';
import logger from '../logger.js';
import { RDACore } from '../core/RDACore.js';
import { InnovationAgent } from '../agents/InnovationAgent.js';
import { AlertOrchestrator } from '../notifiers/AlertOrchestrator.js';
import { AutoDeepAnalysis } from './AutoDeepAnalysis.js';
import { getCreativeModel, getDefaultModel, getProvider } from '../llm/client.js';
import { describeSlots } from '../llm/slots.js';
import { getPool, closePool } from '../database/pool.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import { DEFAULT_SCANNER_CONFIG_POLL_MS, ScannerRegistry } from '../scanners/ScannerRegistry.js';
import { ScannerConfigStore } from '../scanners/ScannerConfigStore.js';
import { ScannerConfigRecord, ScannerPlugin } from '../scanners/ScannerPlugin.js';
import { getSetting } from '../config/settings.js';

/** Default Innovation Agent interval, in minutes (the registry default for INNOVATION_CYCLE_MINUTES). */
export const DEFAULT_INNOVATION_CYCLE_MINUTES = 20;

/**
 * G-03: cron expression for an Innovation Agent interval. The registry only
 * offers intervals that divide an hour or a day evenly, so the expression is
 * exact (a step that does not divide 60 would restart at the top of the hour).
 * Anything else falls back to the default rather than scheduling something
 * that does not mean what the setting says.
 */
export function innovationCronExpression(minutes: number): string {
  if (isExactInterval(minutes)) {
    if (minutes < 60) return `*/${minutes} * * * *`;
    const hours = minutes / 60;
    return hours === 24 ? '0 0 * * *' : `0 */${hours} * * *`;
  }
  return innovationCronExpression(DEFAULT_INNOVATION_CYCLE_MINUTES);
}

function isExactInterval(minutes: number): boolean {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) return false;
  if (minutes < 60) return 60 % minutes === 0;
  return minutes % 60 === 0 && 24 % (minutes / 60) === 0;
}

/** The interval the Innovation Agent should run at now: the live setting if valid, else the default. */
export function currentInnovationMinutes(): number {
  const parsed = Number.parseInt(getSetting('INNOVATION_CYCLE_MINUTES') ?? '', 10);
  return isExactInterval(parsed) ? parsed : DEFAULT_INNOVATION_CYCLE_MINUTES;
}

/**
 * Innovation Scheduler
 *
 * Runs the continuous intelligence and proposal-generation loop.
 *
 *   Scanners (ScannerRegistry, configured in scanner_configs)
 *     -> discoveries table
 *   Innovation Agent (every 20 min)
 *     -> synthesizes trends -> proposes novel projects
 *
 * UPG-02: no scanner, parameter or cron schedule is hardcoded here. The
 * scanner set, each scanner's config and its cron schedule all come from the
 * scanner_configs table through ScannerRegistry.
 *
 * UPG-05: scanner cron tasks are dynamic. The registry polls scanner_configs
 * (SCANNER_CONFIG_POLL_MS, default 30 s, at most 60 s) and the scheduler
 * creates, replaces or destroys each scanner's cron task as rows are added,
 * updated, disabled or removed, without a process restart.
 */

export const TIMEZONE = 'America/Los_Angeles';

// ─── Domain Relevance Filter ────────────────────────────────
const DOMAIN_KEYWORDS = [
  // Core
  'ai', 'agent', 'llm', 'automation', 'devtools', 'developer tool',
  'code generation', 'codegen', 'software development', 'sdlc', 'ci/cd',
  'autonomous', 'orchestration', 'pipeline', 'workflow',
  // Adjacent
  'api', 'saas', 'platform', 'infrastructure', 'testing', 'test framework',
  'deployment', 'monitoring', 'observability', 'debugging', 'profiling',
  'microservice', 'serverless', 'low-code', 'no-code', 'scaffold',
  // AI/ML
  'machine learning', 'deep learning', 'transformer', 'neural',
  'fine-tuning', 'fine tuning', 'prompt engineering', 'rag', 'embedding',
  'multi-agent', 'multiagent', 'mcp', 'model context protocol',
  'openai', 'anthropic', 'claude', 'gpt', 'langchain', 'llamaindex',
  // Enterprise
  'governance', 'compliance', 'security', 'audit', 'vulnerability',
  'quality assurance', 'code review', 'static analysis', 'linting',
  // Dev ecosystem
  'typescript', 'javascript', 'python', 'rust', 'golang', 'node',
  'react', 'nextjs', 'express', 'fastapi', 'django',
  'docker', 'kubernetes', 'terraform', 'github action',
  'database', 'postgres', 'redis', 'graphql', 'rest api', 'grpc',
  'open source', 'cli', 'sdk', 'framework', 'library',
];

export function isRelevant(discovery: { title: string; description?: string; metadata?: any }): boolean {
  const text = [
    discovery.title || '',
    discovery.description || '',
    ...(discovery.metadata?.tags || []),
    ...(discovery.metadata?.keywords || []),
  ].join(' ').toLowerCase();

  return DOMAIN_KEYWORDS.some(kw => text.includes(kw));
}

export interface SchedulerDeps {
  registry: ScannerRegistry;
  core: Pick<RDACore, 'assessIntelligence' | 'storeDiscovery'>;
  innovation: { run(): Promise<unknown> };
  alerts: Pick<AlertOrchestrator, 'sendDailyDigest' | 'sendWeeklyReport' | 'processDiscovery' | 'processAcceptedProposals'>;
  /** G-01: picks and runs deep analyses for HIGH and CRITICAL repositories (ENABLE_AUTO_ANALYSIS). */
  autoDeepAnalysis: { runOnce(): Promise<unknown> };
  pool: Pick<Pool, 'query'>;
  schedule: (expression: string, fn: () => void, options: { timezone: string }) => ScheduledTask;
  closePool: () => Promise<void>;
  /** Delay between LLM assessments (rate limiting). */
  assessDelayMs: number;
  /** Persists each run's outcome and derived health (scanner_configs.last_run_*). */
  runRecorder: Pick<ScannerConfigStore, 'recordRun'>;
  /** Config poll interval; hot-reload latency is bounded by this. */
  configPollMs: number;
  /** How long shutdown() waits for in-flight scans before closing the pool. */
  shutdownGraceMs: number;
}

/** Upper bound that keeps the UPG-05 "changes apply within 60 seconds" guarantee. */
export const MAX_CONFIG_POLL_MS = 60_000;

function envInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Fills in production dependencies for anything not injected (only those are constructed). */
function resolveDeps(deps: Partial<SchedulerDeps>): SchedulerDeps {
  // ScannerConfigStore resolves the pool per query, so constructing it is free.
  const store = new ScannerConfigStore();
  return {
    registry: deps.registry ?? new ScannerRegistry(store),
    core: deps.core ?? new RDACore(),
    innovation: deps.innovation ?? new InnovationAgent(),
    alerts: deps.alerts ?? new AlertOrchestrator(),
    autoDeepAnalysis: deps.autoDeepAnalysis ?? new AutoDeepAnalysis(),
    pool: deps.pool ?? getPool(),
    schedule: deps.schedule ?? ((expression, fn, options) => cron.schedule(expression, fn, options)),
    closePool: deps.closePool ?? closePool,
    assessDelayMs: deps.assessDelayMs ?? 1500,
    runRecorder: deps.runRecorder ?? store,
    configPollMs: deps.configPollMs ?? envInt('SCANNER_CONFIG_POLL_MS', DEFAULT_SCANNER_CONFIG_POLL_MS),
    shutdownGraceMs: deps.shutdownGraceMs ?? envInt('SCHEDULER_SHUTDOWN_GRACE_MS', 30_000),
  };
}

/** G-12: an item the model keeps failing on is retried after 15 minutes, then 30, 60 ... capped at 24 hours. */
export const ASSESSMENT_RETRY_BASE_MS = 15 * 60_000;
export const ASSESSMENT_RETRY_MAX_MS = 24 * 60 * 60_000;

interface AssessmentFailure {
  failures: number;
  retryAt: number;
}

export class InnovationScheduler {
  private readonly deps: SchedulerDeps;

  /**
   * Assessment failures keyed by source|url. In memory only: a restart clears it,
   * which costs at most one extra attempt per failing item. Without it a reply the
   * model cannot get right is re-sent (up to two LLM calls) on every scan.
   */
  private readonly assessmentFailures = new Map<string, AssessmentFailure>();

  /** Cron tasks for scanners, keyed by scanner id. */
  private readonly scannerTasks = new Map<string, ScheduledTask>();
  /** Cron tasks for the innovation cycle and alerts. */
  private readonly systemTasks: ScheduledTask[] = [];
  /** Per-scanner-id overlap guard: in-flight runs keyed by scanner id. */
  private readonly running = new Map<string, Promise<void>>();
  private innovationRunning = false;
  /** G-03: the innovation cron task, replaced when INNOVATION_CYCLE_MINUTES changes. */
  private innovationTask: ScheduledTask | undefined;
  private innovationMinutes = DEFAULT_INNOVATION_CYCLE_MINUTES;
  private innovationWatch: NodeJS.Timeout | undefined;
  /** The deep-analysis run in flight, if any; shutdown waits for it with the scans. */
  private deepAnalysisRun: Promise<void> | undefined;
  private readonly listeners: Array<[string, (...args: never[]) => void]> = [];
  private stopped = false;

  readonly stats = {
    totalDiscoveries: 0,
    innovationCycles: 0,
    projectsProposed: 0,
    errors: 0,
  };

  constructor(deps: Partial<SchedulerDeps> = {}) {
    this.deps = resolveDeps(deps);
    if (this.deps.configPollMs < 1000 || this.deps.configPollMs > MAX_CONFIG_POLL_MS) {
      throw new Error(`SCANNER_CONFIG_POLL_MS must be between 1000 and ${MAX_CONFIG_POLL_MS}, got ${this.deps.configPollMs}`);
    }
  }

  get registry(): ScannerRegistry {
    return this.deps.registry;
  }

  /** Scanner ids that currently have a cron task. */
  scheduledScannerIds(): string[] {
    return [...this.scannerTasks.keys()].sort();
  }

  /**
   * Loads scanner config from the database and schedules scanners, the
   * innovation cycle and alerts. With runInitial (the default for the
   * process entry point) an initial scan of every enabled scanner and a
   * first innovation cycle run before the crons are armed.
   */
  async start(options: { runInitial?: boolean } = {}): Promise<void> {
    const runInitial = options.runInitial ?? true;

    logger.info('='.repeat(70));
    logger.info('  RRDA -- Rapid Research Development Analysis');
    logger.info('  Continuous intelligence and proposal generation');
    logger.info('='.repeat(70));

    const res = await this.deps.pool.query('SELECT COUNT(*) FROM discoveries');
    logger.info(`Database: ${res.rows[0].count} existing discoveries`);

    const sync = await this.registry.sync();
    if (sync.invalid.length > 0) {
      logger.error(`[SCHEDULER] skipped scanners with invalid config: ${sync.invalid.join(', ')}`);
    }

    const enabled = this.registry.listEnabled();
    logger.info(`INTELLIGENCE SOURCES (${enabled.length} enabled of ${this.registry.size} configured):`);
    for (const scanner of this.registry.list()) {
      logger.info(`   [${scanner.id}] ${scanner.name}  ${scanner.enabled ? scanner.schedule : 'disabled'}`);
    }
    // DEF-20261222-001 addendum: report the models the LLM client will actually call.
    logger.info(`INNOVATION AGENT: every ${currentInnovationMinutes()} minutes, provider ${getProvider()}, scoring model ${getDefaultModel()}, creative model ${getCreativeModel()}`);
    for (const line of describeSlots()) logger.info(line);

    for (const scanner of enabled) {
      this.scheduleScanner(scanner);
    }

    // UPG-05: from here on the scanner set is dynamic.
    this.listen('added', (scanner: ScannerPlugin) => this.applyScanner(scanner, 'added'));
    this.listen('updated', (scanner: ScannerPlugin) => this.applyScanner(scanner, 'updated'));
    this.listen('removed', (id: string) => this.unscheduleScanner(id, 'removed'));
    this.listen('invalid', (record: ScannerConfigRecord) => this.unscheduleScanner(record.scannerId, 'invalid config'));
    this.registry.watch(this.deps.configPollMs);
    logger.info(`[SCHEDULER] watching scanner_configs every ${this.deps.configPollMs} ms`);

    const schedule = this.deps.schedule;
    this.scheduleInnovation(currentInnovationMinutes());
    // G-03: the interval is a live setting. Re-read it every config poll and replace the cron task on change.
    this.innovationWatch = setInterval(() => this.syncInnovationInterval(), this.deps.configPollMs);
    this.innovationWatch.unref();
    this.systemTasks.push(schedule('*/10 * * * *', () => void this.runDeepAnalysis(), { timezone: TIMEZONE }));
    // G-04: tell the team about proposals a person accepted since the last pass. The verdict is written by
    // the API process, so this reads the proposal_events log rather than being called from there.
    this.systemTasks.push(
      schedule('*/5 * * * *', () => {
        this.deps.alerts.processAcceptedProposals().catch((e: Error) => logger.error(`Accepted-proposal notifications failed: ${e.message}`));
      }, { timezone: TIMEZONE })
    );
    this.systemTasks.push(
      schedule('0 8 * * *', () => {
        logger.info('[SCHEDULED] Sending daily digest...');
        this.deps.alerts.sendDailyDigest().catch((e: Error) => logger.error(`Daily digest failed: ${e.message}`));
      }, { timezone: TIMEZONE })
    );
    this.systemTasks.push(
      schedule('0 9 * * 1', () => {
        logger.info('[SCHEDULED] Sending weekly report...');
        this.deps.alerts.sendWeeklyReport().catch((e: Error) => logger.error(`Weekly report failed: ${e.message}`));
      }, { timezone: TIMEZONE })
    );

    // DEC-20261223-001: the cron schedules, the config watch and the system
    // tasks are live BEFORE the initial scan, so a scanner saved while the
    // (slow) startup scan runs is picked up within the poll interval. The
    // per-scanner mutex and the innovation guard make the overlap safe.
    if (runInitial) {
      logger.info('Running initial intelligence scan...');
      await this.runAllScans();
      logger.info('Running first innovation cycle...');
      await this.runInnovationCycle();
    }

    logger.info(`RRDA scheduler is live: ${this.scannerTasks.size} scanner schedules, innovation agent every ${this.innovationMinutes} min`);
  }

  private scheduleInnovation(minutes: number): void {
    const expression = innovationCronExpression(minutes);
    this.innovationTask = this.deps.schedule(expression, () => void this.runInnovationCycle(), { timezone: TIMEZONE });
    this.innovationMinutes = minutes;
    logger.info(`[SCHEDULER] innovation cycle scheduled "${expression}" (every ${minutes} min, ${TIMEZONE})`);
  }

  private syncInnovationInterval(): void {
    if (this.stopped) return;
    const minutes = currentInnovationMinutes();
    if (minutes === this.innovationMinutes) return;
    this.innovationTask?.stop();
    this.scheduleInnovation(minutes);
    logger.info(`[SCHEDULER] innovation interval changed to ${minutes} min without a restart`);
  }

  private listen(event: string, handler: (...args: never[]) => void): void {
    this.registry.on(event, handler as (...args: unknown[]) => void);
    this.listeners.push([event, handler]);
  }

  private scheduleScanner(scanner: ScannerPlugin): void {
    const task = this.deps.schedule(scanner.schedule, () => void this.runScanner(scanner.id), { timezone: TIMEZONE });
    this.scannerTasks.set(scanner.id, task);
    logger.info(`[SCHEDULER] [${scanner.id}] scheduled "${scanner.schedule}" (${TIMEZONE})`);
  }

  /**
   * Applies a new or changed scanner: any existing cron task for the id is
   * destroyed, and a new one is created only if the scanner is enabled. A run
   * already in flight finishes on the instance it started with; the overlap
   * guard (keyed by id) keeps the next tick from starting a second run.
   */
  private applyScanner(scanner: ScannerPlugin, reason: 'added' | 'updated'): void {
    if (this.stopped) return;
    this.unscheduleScanner(scanner.id, reason, false);
    if (scanner.enabled) {
      this.scheduleScanner(scanner);
    } else {
      logger.info(`[SCHEDULER] [${scanner.id}] ${reason} but disabled: no cron task`);
    }
  }

  private unscheduleScanner(id: string, reason: string, log = true): void {
    const task = this.scannerTasks.get(id);
    if (!task) return;
    task.stop();
    this.scannerTasks.delete(id);
    if (log) logger.info(`[SCHEDULER] [${id}] cron destroyed (${reason})`);
  }

  // ─── Innovation Cycle ─────────────────────────────────────────

  /**
   * G-01: one automatic deep-analysis pass. The job decides whether it is
   * switched on and what to pick; a tick that finds the previous pass still
   * running does nothing, so a slow model never stacks clones.
   */
  async runDeepAnalysis(): Promise<void> {
    if (this.stopped || this.deepAnalysisRun) return;
    const run = this.deps.autoDeepAnalysis
      .runOnce()
      .then(() => undefined)
      .catch((err: unknown) => {
        logger.error(`[DEEP ANALYSIS] pass failed: ${err instanceof Error ? err.message : String(err)}`);
        this.stats.errors++;
      })
      .finally(() => {
        this.deepAnalysisRun = undefined;
      });
    this.deepAnalysisRun = run;
    await run;
  }

  async runInnovationCycle(): Promise<void> {
    if (this.innovationRunning) {
      logger.info('[INNOVATION] cycle still running, skipping overlap');
      return;
    }
    this.innovationRunning = true;
    this.stats.innovationCycles++;
    try {
      const proposal = await this.deps.innovation.run();
      if (proposal) this.stats.projectsProposed++;
    } catch (err) {
      logger.error(`Innovation cycle failed: ${err instanceof Error ? err.message : String(err)}`);
      this.stats.errors++;
    } finally {
      this.innovationRunning = false;
    }
  }

  // ─── Scans ────────────────────────────────────────────────────

  async runAllScans(): Promise<void> {
    await Promise.allSettled(this.registry.listEnabled().map((scanner) => this.runScanner(scanner.id)));
  }

  /**
   * Runs one scan pass for a registered scanner. The scanner is looked up by
   * id at run time, so a cron tick always uses the current registry entry.
   * Overlapping runs of the same scanner id are skipped.
   */
  async runScanner(id: string): Promise<void> {
    const scanner = this.registry.get(id);
    if (!scanner) {
      logger.warn(`[SCAN] [${id}] not registered, skipping`);
      return;
    }
    if (this.running.has(id)) {
      logger.info(`[SCAN] [${id}] still running, skipping overlap`);
      return;
    }
    const run = this.executeScan(scanner).finally(() => {
      this.running.delete(id);
    });
    this.running.set(id, run);
    return run;
  }

  private async executeScan(scanner: ScannerPlugin): Promise<void> {
    const id = scanner.id;
    const started = Date.now();
    logger.info(`[SCAN] [${id}] starting`);
    let error: string | null = null;
    try {
      const discoveries = await scanner.scan();
      logger.info(`[SCAN] [${id}] ${discoveries.length} raw discoveries`);
      await this.processDiscoveries(id, discoveries);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      logger.error(`[SCAN] [${id}] failed: ${error}`);
      this.stats.errors++;
    }
    const durationMs = Date.now() - started;
    logger.info(`[SCAN] [${id}] finished in ${durationMs} ms (${error ? 'failure' : 'success'})`);
    try {
      await this.deps.runRecorder.recordRun(id, {
        status: error ? 'failure' : 'success',
        error,
        health: {
          healthy: error === null,
          checkedAt: new Date().toISOString(),
          latencyMs: durationMs,
          ...(error ? { message: error } : {}),
        },
      });
    } catch (err) {
      logger.error(`[SCAN] [${id}] could not record run outcome: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Filters to domain-relevant discoveries, skips ones already stored, then
   * assesses and stores the rest. Dedup keys on each discovery's own source,
   * which is what RDACore.storeDiscovery() writes and what UNIQUE(source, url)
   * enforces (Sprint 1 audit UA-02: keying on a per-scanner label missed
   * hackernews_show and arxiv_category rows and re-assessed them every run).
   */
  private async processDiscoveries(scannerId: string, discoveries: Discovery[]): Promise<void> {
    const relevant: Discovery[] = [];
    const dropped: Discovery[] = [];
    for (const d of discoveries) (isRelevant(d) ? relevant : dropped).push(d);
    if (dropped.length > 0) {
      logger.info(`[SCAN] [${scannerId}] filtered ${dropped.length}/${discoveries.length} off-topic, ${relevant.length} relevant`);
      await this.recordFilterDrops(scannerId, dropped);
    }

    for (const discovery of relevant) {
      try {
        const existing = await this.deps.pool.query(
          'SELECT id FROM discoveries WHERE source = $1 AND url = $2 LIMIT 1',
          [discovery.source, discovery.url]
        );
        if (existing.rows.length > 0) continue;

        const failureKey = `${discovery.source}|${discovery.url}`;
        const failure = this.assessmentFailures.get(failureKey);
        if (failure && Date.now() < failure.retryAt) {
          logger.info(`[SCAN] [${scannerId}] skipping "${discovery.title}": assessment failed ${failure.failures}x, retry after ${new Date(failure.retryAt).toISOString()}`);
          continue;
        }

        let assessment: IntelligenceLevel;
        try {
          assessment = await this.deps.core.assessIntelligence(discovery);
        } catch (err) {
          const failures = (failure?.failures ?? 0) + 1;
          const delay = Math.min(ASSESSMENT_RETRY_BASE_MS * 2 ** (failures - 1), ASSESSMENT_RETRY_MAX_MS);
          this.assessmentFailures.set(failureKey, { failures, retryAt: Date.now() + delay });
          throw err;
        }
        this.assessmentFailures.delete(failureKey);
        const storedId = await this.deps.core.storeDiscovery(discovery, assessment);
        this.stats.totalDiscoveries++;

        // G-02: real-time CRITICAL and HIGH alerts. A delivery problem is
        // logged and never fails the scan or the item that follows.
        try {
          await this.deps.alerts.processDiscovery({ ...discovery, id: storedId }, assessment);
        } catch (err) {
          logger.error(`[ALERT] [${scannerId}] alert for "${discovery.title}" failed: ${err instanceof Error ? err.message : String(err)}`);
        }

        if (this.deps.assessDelayMs > 0) {
          await new Promise((r) => setTimeout(r, this.deps.assessDelayMs));
        }
      } catch (err) {
        logger.error(`[SCAN] [${scannerId}] pipeline error "${discovery.title}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /**
   * Record what the keyword filter dropped, one row per distinct item (source
   * and url), counting repeats. A failure here is logged and never stops the
   * scan: the filter's behaviour does not depend on being recorded.
   */
  private async recordFilterDrops(scannerId: string, dropped: Discovery[]): Promise<void> {
    const byKey = new Map<string, Discovery>();
    for (const d of dropped) byKey.set(`${d.source}\u0000${d.url}`, d);
    const items = [...byKey.values()];
    try {
      await this.deps.pool.query(
        `INSERT INTO scan_filter_drops (source, url_md5, url, title, scanner_id)
         SELECT x.source, md5(x.url), x.url, left(x.title, 300), $4::text
         FROM unnest($1::text[], $2::text[], $3::text[]) AS x(source, url, title)
         ON CONFLICT (source, url_md5) DO UPDATE
           SET last_dropped_at = NOW(),
               drop_count = scan_filter_drops.drop_count + 1,
               title = EXCLUDED.title,
               scanner_id = EXCLUDED.scanner_id`,
        [items.map((d) => d.source.slice(0, 100)), items.map((d) => d.url), items.map((d) => d.title ?? ''), scannerId.slice(0, 100)]
      );
    } catch (err) {
      logger.error(`[SCAN] [${scannerId}] could not record ${items.length} filtered items: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────

  /**
   * Graceful shutdown: stop watching config, destroy every cron task, wait
   * up to shutdownGraceMs for in-flight scans, then close the pool.
   */
  async shutdown(): Promise<void> {
    this.stopped = true;
    logger.info('Shutting down RRDA scheduler...');
    logger.info(
      `Stats: ${this.stats.totalDiscoveries} discoveries, ${this.stats.innovationCycles} cycles, ` +
        `${this.stats.projectsProposed} proposals, ${this.stats.errors} errors`
    );
    this.registry.stopWatching();
    for (const [event, handler] of this.listeners) this.registry.off(event, handler as (...args: unknown[]) => void);
    this.listeners.length = 0;
    for (const id of [...this.scannerTasks.keys()]) this.unscheduleScanner(id, 'shutdown');
    if (this.innovationWatch) clearInterval(this.innovationWatch);
    this.innovationWatch = undefined;
    this.innovationTask?.stop();
    this.innovationTask = undefined;
    for (const task of this.systemTasks) task.stop();
    this.systemTasks.length = 0;

    const inFlight = [...this.running.values(), ...(this.deepAnalysisRun ? [this.deepAnalysisRun] : [])];
    if (inFlight.length > 0) {
      const ids = [...this.running.keys(), ...(this.deepAnalysisRun ? ['deep-analysis'] : [])];
      logger.info(`[SCHEDULER] waiting up to ${this.deps.shutdownGraceMs} ms for in-flight scans: ${ids.join(', ')}`);
      let timer: NodeJS.Timeout | undefined;
      const settled = await Promise.race([
        Promise.allSettled(inFlight).then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), this.deps.shutdownGraceMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (!settled) logger.warn(`[SCHEDULER] shutdown grace expired with work still running: ${ids.join(', ')}`);
    }

    await this.deps.closePool();
    logger.info('Shutdown complete');
  }
}
