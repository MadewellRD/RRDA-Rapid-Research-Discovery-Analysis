import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { SCANNER_KINDS } from '../scanners/kinds.js';
import { githubDefaultRecord } from '../scanners/GitHubScanner.js';
import { hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { redditDefaultRecord } from '../scanners/RedditScanner.js';
import { arxivDefaultRecord } from '../scanners/ArxivScanner.js';
import { createScanner } from '../scanners/ScannerFactory.js';

const require = createRequire(import.meta.url);
const tableMigration = require('../../migrations/1796280000000_scanner-configs.cjs');
const seedMigration = require('../../migrations/1796280000001_seed-scanner-configs.cjs');

function captureSql(fn: (pgm: { sql: (s: string) => void }) => void): string {
  const statements: string[] = [];
  fn({ sql: (s: string) => statements.push(s) });
  return statements.join('\n');
}

describe('scanner_configs migration (UPG-02)', () => {
  it('creates the table with every column the roadmap specifies', () => {
    const sql = captureSql(tableMigration.up);
    expect(sql).toMatch(/CREATE TABLE scanner_configs/);
    for (const column of [
      'id UUID PRIMARY KEY DEFAULT gen_random_uuid()',
      'scanner_id VARCHAR(100) UNIQUE NOT NULL',
      'scanner_type VARCHAR(50) NOT NULL',
      'display_name VARCHAR(200) NOT NULL',
      'enabled BOOLEAN DEFAULT true',
      'schedule VARCHAR(100) NOT NULL',
      "config JSONB NOT NULL DEFAULT '{}'",
      'created_at TIMESTAMPTZ DEFAULT NOW()',
      'updated_at TIMESTAMPTZ DEFAULT NOW()',
    ]) {
      expect(sql).toContain(column);
    }
  });

  it('adds a trigger that bumps updated_at only on config changes', () => {
    const sql = captureSql(tableMigration.up);
    expect(sql).toMatch(/CREATE TRIGGER scanner_configs_updated_at\s+BEFORE UPDATE ON scanner_configs/);
    expect(sql).toMatch(/\(NEW\.scanner_type, NEW\.display_name, NEW\.enabled, NEW\.schedule, NEW\.config\)/);
    expect(sql).not.toMatch(/NEW\.last_run_at/);
  });

  it('down() drops the trigger, function and table', () => {
    const sql = captureSql(tableMigration.down);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS scanner_configs_updated_at/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS scanner_configs_touch_updated_at/);
    expect(sql).toMatch(/DROP TABLE IF EXISTS scanner_configs/);
  });
});

describe('built-in scanner seed migration (UPG-02)', () => {
  const defaults = [githubDefaultRecord, hackerNewsDefaultRecord, redditDefaultRecord, arxivDefaultRecord];

  it('seeds exactly the four built-in scanners, idempotently, flagged built_in', () => {
    const sql = captureSql(seedMigration.up);
    expect(seedMigration.BUILT_INS.map((r: { scanner_id: string }) => r.scanner_id)).toEqual(['github', 'hackernews', 'reddit', 'arxiv']);
    expect(sql.match(/ON CONFLICT \(scanner_id\) DO NOTHING/g)).toHaveLength(4);
    expect(sql.match(/::jsonb, true\)/g)).toHaveLength(4);
  });

  it.each(defaults)('seed row for $scannerId matches the code default record exactly (drift guard)', (record) => {
    const row = seedMigration.BUILT_INS.find((r: { scanner_id: string }) => r.scanner_id === record.scannerId);
    expect(row).toBeDefined();
    expect(row.display_name).toBe(record.displayName);
    expect(row.schedule).toBe(record.schedule);
    expect(row.config).toEqual(record.config);
  });

  it.each(defaults)('seed row for $scannerId builds a valid plugin', async (record) => {
    const row = seedMigration.BUILT_INS.find((r: { scanner_id: string }) => r.scanner_id === record.scannerId);
    const scanner = createScanner({
      scannerId: row.scanner_id,
      kind: row.scanner_id,
      displayName: row.display_name,
      enabled: true,
      schedule: row.schedule,
      config: row.config,
      builtIn: true,
    });
    await expect(scanner.validate()).resolves.toBe(true);
  });

  it('down() removes only the built-in seed rows', () => {
    const sql = captureSql(seedMigration.down);
    expect(sql).toMatch(/DELETE FROM scanner_configs WHERE built_in = true AND scanner_id IN \('github', 'hackernews', 'reddit', 'arxiv'\)/);
  });
});

describe('Reddit scanner retirement migration (G-18)', () => {
  const retireMigration = require('../../migrations/1796320000000_retire-reddit-scanner.cjs');

  it('disables only the built-in reddit row, never deletes it', () => {
    const sql = captureSql(retireMigration.up);
    expect(sql).toMatch(/UPDATE scanner_configs SET enabled = false WHERE built_in = true AND scanner_id = 'reddit'/);
    expect(sql).not.toMatch(/DELETE|DROP/i);
  });

  it('down() turns the same row back on, so the retirement is reversible', () => {
    const sql = captureSql(retireMigration.down);
    expect(sql).toMatch(/UPDATE scanner_configs SET enabled = true WHERE built_in = true AND scanner_id = 'reddit'/);
  });

  it('sorts after every migration that creates or seeds scanner_configs, so a fresh database ends with reddit disabled', () => {
    const files = fs.readdirSync(path.join(process.cwd(), 'migrations')).filter((f) => f.endsWith('.cjs')).sort();
    const retire = files.indexOf('1796320000000_retire-reddit-scanner.cjs');
    const seed = files.indexOf('1796280000001_seed-scanner-configs.cjs');
    expect(seed).toBeGreaterThanOrEqual(0);
    expect(retire).toBeGreaterThan(seed);
  });

  it('the scanner code and kind stay registered so the disabled row still validates', () => {
    expect(SCANNER_KINDS.map((k) => k.kind)).toContain('reddit');
  });
});
