import cron, { ScheduledTask } from 'node-cron';
import type { Pool } from 'pg';
import logger from '../logger.js';
import { RDACore } from '../core/RDACore.js';
import { InnovationAgent } from '../agents/InnovationAgent.js';
import { AlertOrchestrator } from '../notifiers/AlertOrchestrator.js';
import { getPool, closePool } from '../database/pool.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import { ScannerRegistry } from '../scanners/ScannerRegistry.js';
import { ScannerConfigStore } from '../scanners/ScannerConfigStore.js';
import { ScannerPlugin } from '../scanners/ScannerPlugin.js';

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
  alerts: Pick<AlertOrchestrator, 'sendDailyDigest' | 'sendWeeklyReport'>;
  pool: Pick<Pool, 'query'>;
  schedule: (expression: string, fn: () => void, options: { timezone: string }) => ScheduledTask;
  closePool: () => Promise<void>;
  /** Delay between LLM assessments (rate limiting). */
  assessDelayMs: number;
}

/** Fills in production dependencies for anything not injected (only those are constructed). */
function resolveDeps(deps: Partial<SchedulerDeps>): SchedulerDeps {
  return {
    registry: deps.registry ?? new ScannerRegistry(new ScannerConfigStore()),
    core: deps.core ?? new RDACore(),
    innovation: deps.innovation ?? new InnovationAgent(),
    alerts: deps.alerts ?? new AlertOrchestrator(),
    pool: deps.pool ?? getPool(),
    schedule: deps.schedule ?? ((expression, fn, options) => cron.schedule(expression, fn, options)),
    closePool: deps.closePool ?? closePool,
    assessDelayMs: deps.assessDelayMs ?? 1500,
  };
}

export class InnovationScheduler {
  private readonly deps: SchedulerDeps;

  /** Cron tasks for scanners, keyed by scanner id. */
  private readonly scannerTasks = new Map<string, ScheduledTask>();
  /** Cron tasks for the innovation cycle and alerts. */
  private readonly systemTasks: ScheduledTask[] = [];
  /** Per-scanner-id overlap guard. */
  private readonly running = new Set<string>();

  readonly stats = {
    totalDiscoveries: 0,
    innovationCycles: 0,
    projectsProposed: 0,
    errors: 0,
  };

  constructor(deps: Partial<SchedulerDeps> = {}) {
    this.deps = resolveDeps(deps);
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
    logger.info(`INNOVATION AGENT: every 20 minutes, creative model ${process.env.INNOVATION_CREATIVE_MODEL || 'gpt-4o'}`);

    if (runInitial) {
      logger.info('Running initial intelligence scan...');
      await this.runAllScans();
      logger.info('Running first innovation cycle...');
      await this.runInnovationCycle();
    }

    for (const scanner of enabled) {
      this.scheduleScanner(scanner);
    }

    const schedule = this.deps.schedule;
    this.systemTasks.push(schedule('*/20 * * * *', () => void this.runInnovationCycle(), { timezone: TIMEZONE }));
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

    logger.info(`RRDA scheduler is live: ${this.scannerTasks.size} scanner schedules, innovation agent every 20 min`);
  }

  private scheduleScanner(scanner: ScannerPlugin): void {
    const task = this.deps.schedule(scanner.schedule, () => void this.runScanner(scanner.id), { timezone: TIMEZONE });
    this.scannerTasks.set(scanner.id, task);
    logger.info(`[SCHEDULER] [${scanner.id}] scheduled "${scanner.schedule}" (${TIMEZONE})`);
  }

  // ─── Innovation Cycle ─────────────────────────────────────────

  async runInnovationCycle(): Promise<void> {
    this.stats.innovationCycles++;
    try {
      const proposal = await this.deps.innovation.run();
      if (proposal) this.stats.projectsProposed++;
    } catch (err) {
      logger.error(`Innovation cycle failed: ${err instanceof Error ? err.message : String(err)}`);
      this.stats.errors++;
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
    this.running.add(id);
    logger.info(`[SCAN] [${id}] starting`);
    try {
      const discoveries = await scanner.scan();
      logger.info(`[SCAN] [${id}] ${discoveries.length} raw discoveries`);
      await this.processDiscoveries(id, discoveries);
    } catch (err) {
      logger.error(`[SCAN] [${id}] failed: ${err instanceof Error ? err.message : String(err)}`);
      this.stats.errors++;
    } finally {
      this.running.delete(id);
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
    const relevant = discoveries.filter((d) => isRelevant(d));
    const filtered = discoveries.length - relevant.length;
    if (filtered > 0) {
      logger.info(`[SCAN] [${scannerId}] filtered ${filtered}/${discoveries.length} off-topic, ${relevant.length} relevant`);
    }

    for (const discovery of relevant) {
      try {
        const existing = await this.deps.pool.query(
          'SELECT id FROM discoveries WHERE source = $1 AND url = $2 LIMIT 1',
          [discovery.source, discovery.url]
        );
        if (existing.rows.length > 0) continue;

        const assessment: IntelligenceLevel = await this.deps.core.assessIntelligence(discovery);
        await this.deps.core.storeDiscovery(discovery, assessment);
        this.stats.totalDiscoveries++;

        if (this.deps.assessDelayMs > 0) {
          await new Promise((r) => setTimeout(r, this.deps.assessDelayMs));
        }
      } catch (err) {
        logger.error(`[SCAN] [${scannerId}] pipeline error "${discovery.title}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // ─── Lifecycle ────────────────────────────────────────────────

  async shutdown(): Promise<void> {
    logger.info('Shutting down RRDA scheduler...');
    logger.info(
      `Stats: ${this.stats.totalDiscoveries} discoveries, ${this.stats.innovationCycles} cycles, ` +
        `${this.stats.projectsProposed} proposals, ${this.stats.errors} errors`
    );
    for (const [id, task] of this.scannerTasks) {
      task.stop();
      logger.info(`[SCHEDULER] [${id}] cron stopped`);
    }
    this.scannerTasks.clear();
    for (const task of this.systemTasks) task.stop();
    this.systemTasks.length = 0;
    await this.deps.closePool();
    logger.info('Shutdown complete');
  }
}
