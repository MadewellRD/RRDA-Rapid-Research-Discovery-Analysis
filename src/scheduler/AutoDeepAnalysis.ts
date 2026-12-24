import type { Pool } from 'pg';
import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import { DeepAnalysisPipeline, type DeepAnalysisResult } from '../analyzers/DeepAnalysisPipeline.js';
import { GITHUB_REPO_URL_SQL_REGEX } from '../analyzers/githubUrl.js';
import { getPool } from '../database/pool.js';

/**
 * G-01: automatic deep analysis. Each tick, when ENABLE_AUTO_ANALYSIS is on,
 * picks the highest-ranked HIGH or CRITICAL GitHub discoveries that have no
 * deep analysis yet, up to DEEP_ANALYSIS_MAX_PER_RUN, and runs the pipeline on
 * them one at a time.
 *
 * A candidate is a discovery that:
 *   - has a plain GitHub repository URL (the same check the pipeline applies),
 *   - was scored HIGH or CRITICAL,
 *   - the model did not mark as not worth analysing (should_analyze_deep false),
 *     rows scored before G-05 have NULL there and stay eligible,
 *   - has no deep_analyses row, and
 *   - has not failed three times, or failed in the last six hours.
 *
 * Ordered CRITICAL first, then by threat score, so a backlog drains in order of
 * value. Only one run is in flight at a time; a tick that finds the previous one
 * still running does nothing.
 */
export const AUTO_ANALYSIS_MAX_FAILURES = 3;
export const AUTO_ANALYSIS_RETRY_COOLDOWN_HOURS = 6;
export const DEFAULT_AUTO_ANALYSIS_MAX_PER_RUN = 2;
const PAUSE_BETWEEN_ANALYSES_MS = 2000;

export const AUTO_ANALYSIS_CANDIDATES_SQL = `
  SELECT d.id
  FROM discoveries d
  WHERE d.url ~* $1
    AND d.intelligence_level IN ('HIGH', 'CRITICAL')
    AND d.should_analyze_deep IS NOT FALSE
    AND NOT EXISTS (SELECT 1 FROM deep_analyses da WHERE da.discovery_id = d.id)
    AND (SELECT COUNT(*) FROM deep_analysis_attempts a WHERE a.discovery_id = d.id AND a.outcome = 'failed') < $2
    AND NOT EXISTS (
      SELECT 1 FROM deep_analysis_attempts a
      WHERE a.discovery_id = d.id AND a.outcome = 'failed'
        AND a.attempted_at > NOW() - make_interval(hours => $3)
    )
  ORDER BY CASE d.intelligence_level WHEN 'CRITICAL' THEN 0 ELSE 1 END,
           d.threat_score DESC NULLS LAST,
           d.id DESC
  LIMIT $4`;

export interface AutoDeepAnalysisDeps {
  pool: Pick<Pool, 'query'>;
  /** Built on first use, so a missing model key fails one run, not scheduler start. */
  pipeline: () => Pick<DeepAnalysisPipeline, 'analyze'>;
  pauseMs: number;
}

export interface AutoDeepAnalysisOutcome {
  skipped?: 'disabled' | 'already running';
  analysed: number;
  failed: number;
}

export function autoAnalysisEnabled(): boolean {
  return getSetting('ENABLE_AUTO_ANALYSIS') !== 'false';
}

export function autoAnalysisMaxPerRun(): number {
  const parsed = Number.parseInt(getSetting('DEEP_ANALYSIS_MAX_PER_RUN') ?? '', 10);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_AUTO_ANALYSIS_MAX_PER_RUN;
}

export class AutoDeepAnalysis {
  private readonly deps: AutoDeepAnalysisDeps;
  private running = false;
  private pipelineInstance: Pick<DeepAnalysisPipeline, 'analyze'> | undefined;

  constructor(deps: Partial<AutoDeepAnalysisDeps> = {}) {
    this.deps = {
      pool: deps.pool ?? getPool(),
      pipeline: deps.pipeline ?? (() => new DeepAnalysisPipeline()),
      pauseMs: deps.pauseMs ?? PAUSE_BETWEEN_ANALYSES_MS,
    };
  }

  /** True while a run is in flight. */
  get busy(): boolean {
    return this.running;
  }

  async runOnce(): Promise<AutoDeepAnalysisOutcome> {
    if (!autoAnalysisEnabled()) return { skipped: 'disabled', analysed: 0, failed: 0 };
    if (this.running) {
      logger.info('[DEEP ANALYSIS] previous run still going, skipping this tick');
      return { skipped: 'already running', analysed: 0, failed: 0 };
    }
    this.running = true;
    const outcome: AutoDeepAnalysisOutcome = { analysed: 0, failed: 0 };
    try {
      const { rows } = await this.deps.pool.query(AUTO_ANALYSIS_CANDIDATES_SQL, [
        GITHUB_REPO_URL_SQL_REGEX,
        AUTO_ANALYSIS_MAX_FAILURES,
        AUTO_ANALYSIS_RETRY_COOLDOWN_HOURS,
        autoAnalysisMaxPerRun(),
      ]);
      if (rows.length === 0) return outcome;
      logger.info(`[DEEP ANALYSIS] ${rows.length} candidate(s)`);

      for (let i = 0; i < rows.length; i++) {
        // The switch is live: turning it off stops the batch before the next clone.
        if (!autoAnalysisEnabled()) {
          logger.info('[DEEP ANALYSIS] switched off, stopping the batch');
          break;
        }
        const id = Number(rows[i].id);
        const result = await this.analyse(id);
        await this.recordAttempt(id, result);
        if (result.success) outcome.analysed++;
        else outcome.failed++;
        if (i < rows.length - 1 && this.deps.pauseMs > 0) await new Promise((r) => setTimeout(r, this.deps.pauseMs));
      }
      return outcome;
    } catch (err) {
      logger.error(`[DEEP ANALYSIS] run failed: ${err instanceof Error ? err.message : String(err)}`);
      return outcome;
    } finally {
      this.running = false;
    }
  }

  private async analyse(discoveryId: number): Promise<DeepAnalysisResult> {
    const started = Date.now();
    try {
      this.pipelineInstance ??= this.deps.pipeline();
      return await this.pipelineInstance.analyze(discoveryId);
    } catch (err) {
      // The pipeline reports its own failures as a result; this catches only
      // construction errors, such as a model slot with no key.
      this.pipelineInstance = undefined;
      return { success: false, discoveryId, error: err instanceof Error ? err.message : String(err), durationMs: Date.now() - started };
    }
  }

  private async recordAttempt(discoveryId: number, result: DeepAnalysisResult): Promise<void> {
    if (!result.success) logger.warn(`[DEEP ANALYSIS] discovery ${discoveryId} failed: ${result.error}`);
    try {
      await this.deps.pool.query(
        `INSERT INTO deep_analysis_attempts (discovery_id, outcome, error, duration_ms) VALUES ($1, $2, $3, $4)`,
        [discoveryId, result.success ? 'success' : 'failed', result.success ? null : (result.error ?? 'unknown error').slice(0, 1000), result.durationMs]
      );
    } catch (err) {
      logger.error(`[DEEP ANALYSIS] could not record the attempt for ${discoveryId}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
