import { Discovery } from '../types/index.js';

/**
 * UPG-01: scanner plugin contract.
 *
 * Every scanner (built-in or operator-defined) implements ScannerPlugin and is
 * constructed from a ScannerConfigRecord, the in-memory form of one
 * scanner_configs row. The frozen contract for Sprint 1 and Sprint 2 lives in
 * docs/engineering-spec/scanner-plugin-contract.md.
 */
export const SCANNER_TYPES = ['rss', 'api', 'scraper', 'webhook', 'custom'] as const;
export type ScannerType = (typeof SCANNER_TYPES)[number];

/** Scanner ids are URL-safe so they can appear in /api/v1/scanners/:id. */
export const SCANNER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,99}$/;

export interface HealthStatus {
  healthy: boolean;
  /** ISO 8601 timestamp of when the check completed. */
  checkedAt: string;
  latencyMs?: number;
  message?: string;
}

export interface ScannerConfigRecord {
  /** scanner_configs.scanner_id */
  scannerId: string;
  /** scanner_configs.scanner_type: the factory key, e.g. 'github' or 'rss'. */
  kind: string;
  displayName: string;
  enabled: boolean;
  /** Five-field cron expression. */
  schedule: string;
  config: Record<string, unknown>;
  builtIn: boolean;
}

export interface ScannerPlugin {
  readonly id: string;
  readonly name: string;
  readonly type: ScannerType;
  enabled: boolean;
  schedule: string;
  config: Record<string, unknown>;
  /** Runs one scan pass and returns the raw (unassessed) discoveries. */
  scan(): Promise<Discovery[]>;
  /** Offline validation of config and schedule. Must not touch the network. */
  validate(): Promise<boolean>;
  /** Live reachability check against the upstream source. */
  healthCheck(): Promise<HealthStatus>;
}
