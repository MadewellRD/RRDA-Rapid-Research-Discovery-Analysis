/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Capability gap G-01: deep analysis is scheduled after scoring, so a repository
// that cannot be analysed (clone refused, too large, model error) must not be
// picked again on every tick. The scheduler records each attempt here and skips
// a discovery after three failures, or for six hours after the latest one.
// deep_analyses holds only successes, so it cannot carry this.
//
// Additive: a new table, no change to an existing one.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS deep_analysis_attempts (
      id SERIAL PRIMARY KEY,
      discovery_id INT NOT NULL REFERENCES discoveries(id) ON DELETE CASCADE,
      attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      outcome VARCHAR(10) NOT NULL CHECK (outcome IN ('success', 'failed')),
      error TEXT,
      duration_ms INT
    );
    CREATE INDEX IF NOT EXISTS idx_deep_analysis_attempts_discovery
      ON deep_analysis_attempts (discovery_id, attempted_at DESC);
  `);
};

// Dropping the table discards the attempt history; nothing else reads it.
exports.down = (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_deep_analysis_attempts_discovery;
    DROP TABLE IF EXISTS deep_analysis_attempts;
  `);
};
