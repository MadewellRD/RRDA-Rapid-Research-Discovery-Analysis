/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// DEC-20261223-007 (DEF-20261222-001): the `config` table seeded 27 keys that no
// runtime code read. Its seed rows held defaults ('openai', localhost URLs) that
// would silently override a working .env if it were ever read, so it is retired
// rather than reused. It is renamed, never dropped, so nothing an operator saved
// there is lost; nothing reads it. Replacement tables:
//   config_overrides  database-authoritative settings. A secret is stored only as
//                     authenticated ciphertext in `enc` (value is then NULL); a
//                     plain setting only in `value` (enc is then NULL).
//   config_audit      append-only history of changes; never holds secret values.
//   config_runtime    what each process reports it is running (no secret values).
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE config RENAME TO config_legacy;

    CREATE TABLE config_overrides (
      key VARCHAR(100) PRIMARY KEY,
      value TEXT,
      enc JSONB,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT config_overrides_value_xor_enc CHECK ((value IS NULL) <> (enc IS NULL))
    );

    CREATE TABLE config_audit (
      id BIGSERIAL PRIMARY KEY,
      key VARCHAR(100) NOT NULL,
      action VARCHAR(10) NOT NULL CHECK (action IN ('set', 'reset')),
      secret BOOLEAN NOT NULL DEFAULT FALSE,
      old_value TEXT,
      new_value TEXT,
      actor VARCHAR(100) NOT NULL,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT config_audit_no_secret_values CHECK (NOT secret OR (old_value IS NULL AND new_value IS NULL))
    );
    CREATE INDEX idx_config_audit_key ON config_audit(key, id DESC);

    CREATE TABLE config_runtime (
      process VARCHAR(50) PRIMARY KEY,
      applied JSONB NOT NULL,
      started_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE config_runtime;
    DROP TABLE config_audit;
    DROP TABLE config_overrides;
    ALTER TABLE config_legacy RENAME TO config;
  `);
};
