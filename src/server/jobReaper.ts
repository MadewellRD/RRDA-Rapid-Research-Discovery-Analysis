import type { Pool } from 'pg';
import logger from '../logger.js';

export const ORPHANED_JOB_ERROR = 'Interrupted: the API process restarted before this job finished.';

/**
 * G-16: manual scans run inside the API process (`void runScan(...)`), so a
 * restart abandons them and leaves their `scan_jobs` rows in `queued` or
 * `running` forever, which inflates `activeJobs` in /stats and shows a job
 * that will never finish. At startup nothing in this process can own such a
 * row yet, so every one is marked failed with a reason.
 *
 * This assumes one API process owns the table. Jobs have no lease, which is
 * why the README no longer claims the API can be scaled out horizontally.
 *
 * Returns the number of rows reaped. Never throws: a database problem here
 * must not stop the API from starting, and is logged.
 */
export async function reapOrphanedJobs(pool: Pick<Pool, 'query'>): Promise<number> {
  try {
    const result = await pool.query(
      `UPDATE scan_jobs
          SET status = 'failed', completed_at = NOW(), error = $1
        WHERE status IN ('queued', 'running')`,
      [ORPHANED_JOB_ERROR]
    );
    const count = result.rowCount ?? 0;
    if (count > 0) {
      logger.warn(`Marked ${count} orphaned scan job(s) failed after restart`);
    }
    return count;
  } catch (error) {
    logger.error(`Could not reap orphaned scan jobs: ${error instanceof Error ? error.message : String(error)}`);
    return 0;
  }
}
