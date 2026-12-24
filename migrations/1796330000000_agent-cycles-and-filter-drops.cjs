/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Console stage 4 (DEC-20261223-008), recording both facts the pipeline used
// to keep only in its log: what each Innovation Agent cycle did, and which
// items the keyword relevance filter dropped.
//
// agent_cycles: one row per cycle, append-only (a trigger refuses UPDATE and
// DELETE), so a quiet agent can be told from a broken one.
//
// scan_filter_drops: one row per distinct item the filter dropped, with the
// first and last time it was dropped and how many scans dropped it. A scanner
// that returns the same front-page item every run updates one row instead of
// adding one per run, so growth is bounded by distinct items. Nothing prunes
// it yet; retention belongs to UPG-36.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE agent_cycles (
      id BIGSERIAL PRIMARY KEY,
      started_at TIMESTAMPTZ NOT NULL,
      finished_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      lookback_hours INT,
      discoveries_considered INT NOT NULL DEFAULT 0,
      clusters INT NOT NULL DEFAULT 0,
      outcome VARCHAR(30) NOT NULL CHECK (outcome IN
        ('proposed', 'insufficient_signals', 'no_concept', 'duplicate', 'failed')),
      reason TEXT,
      proposal_id INT REFERENCES innovation_proposals(id),
      error TEXT
    );
    CREATE INDEX idx_agent_cycles_started ON agent_cycles (started_at DESC, id DESC);

    CREATE FUNCTION agent_cycles_refuse_change() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'agent_cycles is append-only';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER agent_cycles_append_only
      BEFORE UPDATE OR DELETE ON agent_cycles
      FOR EACH ROW EXECUTE FUNCTION agent_cycles_refuse_change();

    CREATE TABLE scan_filter_drops (
      source VARCHAR(100) NOT NULL,
      url_md5 CHAR(32) NOT NULL,
      url TEXT NOT NULL,
      title VARCHAR(300) NOT NULL,
      scanner_id VARCHAR(100) NOT NULL,
      first_dropped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_dropped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      drop_count INT NOT NULL DEFAULT 1,
      PRIMARY KEY (source, url_md5)
    );
    CREATE INDEX idx_scan_filter_drops_last ON scan_filter_drops (last_dropped_at DESC);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS scan_filter_drops;
    DROP TRIGGER IF EXISTS agent_cycles_append_only ON agent_cycles;
    DROP FUNCTION IF EXISTS agent_cycles_refuse_change();
    DROP TABLE IF EXISTS agent_cycles;
  `);
};
