import type { Pool } from 'pg';
import { getPool } from '../database/pool.js';
import { HealthStatus, ScannerConfigRecord } from './ScannerPlugin.js';

/**
 * UPG-02: data access for scanner_configs. The table is the single source of
 * truth for scanner configuration; both the API and the scheduler read it
 * (Sprint 1 audit UA-01).
 */
export interface StoredScannerConfig extends ScannerConfigRecord {
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  lastRunError: string | null;
  lastHealth: HealthStatus | null;
  createdAt: string;
  updatedAt: string;
}

interface ScannerConfigRow {
  scanner_id: string;
  scanner_type: string;
  display_name: string;
  enabled: boolean | null;
  schedule: string;
  config: Record<string, unknown> | null;
  built_in: boolean;
  last_run_at: Date | null;
  last_run_status: 'success' | 'failure' | null;
  last_run_error: string | null;
  last_health: HealthStatus | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = `scanner_id, scanner_type, display_name, enabled, schedule, config, built_in,
  last_run_at, last_run_status, last_run_error, last_health, created_at, updated_at`;

function iso(value: Date | string | null): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function rowToStoredConfig(row: ScannerConfigRow): StoredScannerConfig {
  return {
    scannerId: row.scanner_id,
    kind: row.scanner_type,
    displayName: row.display_name,
    // The column allows NULL (roadmap DDL: DEFAULT true without NOT NULL);
    // a NULL is treated as the column default.
    enabled: row.enabled ?? true,
    schedule: row.schedule,
    config: row.config ?? {},
    builtIn: row.built_in,
    lastRunAt: iso(row.last_run_at),
    lastRunStatus: row.last_run_status,
    lastRunError: row.last_run_error,
    lastHealth: row.last_health,
    createdAt: iso(row.created_at) as string,
    updatedAt: iso(row.updated_at) as string,
  };
}

export class ScannerConfigStore {
  /** pool defaults to the shared singleton, resolved per call so construction never opens a connection. */
  constructor(private readonly poolOverride?: Pick<Pool, 'query'>) {}

  private get pool(): Pick<Pool, 'query'> {
    return this.poolOverride ?? getPool();
  }

  async list(): Promise<StoredScannerConfig[]> {
    const result = await this.pool.query<ScannerConfigRow>(`SELECT ${COLUMNS} FROM scanner_configs ORDER BY scanner_id`);
    return result.rows.map(rowToStoredConfig);
  }

  async get(scannerId: string): Promise<StoredScannerConfig | null> {
    const result = await this.pool.query<ScannerConfigRow>(`SELECT ${COLUMNS} FROM scanner_configs WHERE scanner_id = $1`, [scannerId]);
    return result.rows[0] ? rowToStoredConfig(result.rows[0]) : null;
  }

  /**
   * UPG-03: inserts an operator-defined scanner (built_in is always false).
   * Throws DuplicateScannerError when the id already exists.
   */
  async create(record: Omit<ScannerConfigRecord, 'builtIn'>): Promise<StoredScannerConfig> {
    try {
      const result = await this.pool.query<ScannerConfigRow>(
        `INSERT INTO scanner_configs (scanner_id, scanner_type, display_name, enabled, schedule, config, built_in)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, false)
         RETURNING ${COLUMNS}`,
        [record.scannerId, record.kind, record.displayName, record.enabled, record.schedule, JSON.stringify(record.config)]
      );
      return rowToStoredConfig(result.rows[0]);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new DuplicateScannerError(record.scannerId);
      throw error;
    }
  }

  /** UPG-03: replaces the mutable config fields. Returns null when the id does not exist. */
  async update(
    scannerId: string,
    fields: Pick<ScannerConfigRecord, 'displayName' | 'enabled' | 'schedule' | 'config'>
  ): Promise<StoredScannerConfig | null> {
    const result = await this.pool.query<ScannerConfigRow>(
      `UPDATE scanner_configs
       SET display_name = $2, enabled = $3, schedule = $4, config = $5::jsonb
       WHERE scanner_id = $1
       RETURNING ${COLUMNS}`,
      [scannerId, fields.displayName, fields.enabled, fields.schedule, JSON.stringify(fields.config)]
    );
    return result.rows[0] ? rowToStoredConfig(result.rows[0]) : null;
  }

  /**
   * UPG-03: deletes an operator-defined scanner. Built-in rows are never
   * deleted (the WHERE clause enforces it even if a caller skips the check).
   */
  async delete(scannerId: string): Promise<'deleted' | 'not_found' | 'built_in'> {
    const result = await this.pool.query<{ built_in: boolean }>(
      `WITH target AS (SELECT built_in FROM scanner_configs WHERE scanner_id = $1),
            removed AS (DELETE FROM scanner_configs WHERE scanner_id = $1 AND built_in = false RETURNING 1)
       SELECT target.built_in, (SELECT COUNT(*) FROM removed)::int AS removed FROM target`,
      [scannerId]
    );
    const row = result.rows[0] as { built_in: boolean; removed: number } | undefined;
    if (!row) return 'not_found';
    return row.removed > 0 ? 'deleted' : 'built_in';
  }

  /** Records the outcome of a scheduled or manual run. Does not bump updated_at (see migration trigger). */
  async recordRun(scannerId: string, outcome: { status: 'success' | 'failure'; error: string | null; health: HealthStatus }): Promise<void> {
    await this.pool.query(
      `UPDATE scanner_configs
       SET last_run_at = NOW(), last_run_status = $2, last_run_error = $3, last_health = $4::jsonb
       WHERE scanner_id = $1`,
      [scannerId, outcome.status, outcome.error, JSON.stringify(outcome.health)]
    );
  }

  /** Records a health check result (e.g. from a dry-run test). */
  async recordHealth(scannerId: string, health: HealthStatus): Promise<void> {
    await this.pool.query(`UPDATE scanner_configs SET last_health = $2::jsonb WHERE scanner_id = $1`, [scannerId, JSON.stringify(health)]);
  }
}

export class DuplicateScannerError extends Error {
  constructor(readonly scannerId: string) {
    super(`Scanner "${scannerId}" already exists`);
    this.name = 'DuplicateScannerError';
  }
}
