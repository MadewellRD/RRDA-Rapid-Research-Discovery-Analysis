/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// UPG-02: DB-backed scanner configuration. One row per scanner instance.
// scanner_type holds the scanner kind (factory key in src/scanners/kinds.ts),
// not the five-value ScannerPlugin.type category. Columns beyond the roadmap
// spec (built_in, last_run_*, last_health) carry the built-in delete guard and
// the run/health state the API reports across the API and scheduler processes
// (Sprint 1 audit UA-01, DEC-20261219-001).
//
// updated_at is maintained by a trigger so the scheduler's change watcher sees
// every config edit, including ones made outside the API. Run bookkeeping
// (last_run_*, last_health) does not bump updated_at: it is not a config
// change and must not trigger a scheduler reload.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE scanner_configs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      scanner_id VARCHAR(100) UNIQUE NOT NULL,
      scanner_type VARCHAR(50) NOT NULL,
      display_name VARCHAR(200) NOT NULL,
      enabled BOOLEAN DEFAULT true,
      schedule VARCHAR(100) NOT NULL,
      config JSONB NOT NULL DEFAULT '{}',
      built_in BOOLEAN NOT NULL DEFAULT false,
      last_run_at TIMESTAMPTZ,
      last_run_status VARCHAR(20),
      last_run_error TEXT,
      last_health JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      CONSTRAINT scanner_configs_scanner_id_format CHECK (scanner_id ~ '^[a-z0-9][a-z0-9_-]{1,99}$'),
      CONSTRAINT scanner_configs_config_is_object CHECK (jsonb_typeof(config) = 'object'),
      CONSTRAINT scanner_configs_last_run_status_check CHECK (last_run_status IS NULL OR last_run_status IN ('success', 'failure'))
    );

    CREATE OR REPLACE FUNCTION scanner_configs_touch_updated_at() RETURNS trigger AS $$
    BEGIN
      IF (NEW.scanner_type, NEW.display_name, NEW.enabled, NEW.schedule, NEW.config)
         IS DISTINCT FROM
         (OLD.scanner_type, OLD.display_name, OLD.enabled, OLD.schedule, OLD.config) THEN
        NEW.updated_at := NOW();
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER scanner_configs_updated_at
      BEFORE UPDATE ON scanner_configs
      FOR EACH ROW EXECUTE FUNCTION scanner_configs_touch_updated_at();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS scanner_configs_updated_at ON scanner_configs;
    DROP FUNCTION IF EXISTS scanner_configs_touch_updated_at();
    DROP TABLE IF EXISTS scanner_configs;
  `);
};
