import logger from '../logger.js';
/**
 * Shared database pool — singleton for the entire RDA process.
 *
 * Previously multiple classes created their own `new Pool()`.
 * That wastes connections and makes graceful shutdown unreliable.
 *
 * Connection resolution order:
 *   1. DATABASE_URL (full connection string) — preferred.
 *   2. Discrete PG* vars (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) —
 *      fallback for environments that inject connection details piecemeal
 *      (some managed-Postgres providers, some CI secret stores).
 *   3. Neither present — throws, fails fast at startup rather than on
 *      first query.
 *
 * Usage:
 *   import { getPool, closePool } from '../database/pool.js';
 *   const pool = getPool();          // lazy-init, always same instance
 *   await pool.query('SELECT 1');
 *   // at shutdown:
 *   await closePool();
 */

import { Pool, type PoolConfig } from 'pg';
import dotenv from 'dotenv';

// Ensure env is loaded before first access
dotenv.config();

let _pool: Pool | null = null;

/**
 * Builds pool config from DATABASE_URL if set, otherwise falls back to
 * discrete PG* vars. Throws if neither source yields enough to connect.
 */
function resolvePoolConfig(): PoolConfig {
  const connectionString = process.env.DATABASE_URL;
  if (connectionString) {
    return { connectionString };
  }

  const { PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE } = process.env;
  if (PGHOST && PGUSER && PGDATABASE) {
    return {
      host: PGHOST,
      port: PGPORT ? Number(PGPORT) : 5432,
      user: PGUSER,
      password: PGPASSWORD,
      database: PGDATABASE,
    };
  }

  throw new Error(
    'DATABASE_URL is not set — cannot create DB pool (also checked PGHOST/PGUSER/PGDATABASE fallback)'
  );
}

export function getPool(): Pool {
  if (!_pool) {
    const config = resolvePoolConfig();
    _pool = new Pool({
      ...config,
      max: 10,                   // sensible default for a single-process app
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });

    // Log connection errors instead of crashing
    _pool.on('error', (err) => {
      logger.error(`⚠️  Unexpected database pool error: ${err.message}`);
    });

    logger.info('🗄️  Database pool created (shared singleton)');
  }
  return _pool;
}

export async function closePool(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    logger.info('🗄️  Database pool closed');
  }
}
