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
}
