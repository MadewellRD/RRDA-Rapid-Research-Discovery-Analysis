/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Capability gap G-05: the scoring prompt asks the model for a reason, a
// recommended action and a deep-analysis recommendation, and RDACore used to
// throw all three away after reading the level and two scores. These columns
// keep them, with the model and time of the assessment, so a score can be
// explained after the fact. The model output cannot be regenerated cheaply
// (about 258 s per call on the local model), so nothing here is backfilled:
// rows scored before this migration keep NULL.
//
// Additive only: every column is nullable with no default, so Postgres adds
// them without rewriting the table, and existing readers are unaffected.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE discoveries ADD COLUMN IF NOT EXISTS reasoning TEXT;
    ALTER TABLE discoveries ADD COLUMN IF NOT EXISTS recommended_action TEXT;
    ALTER TABLE discoveries ADD COLUMN IF NOT EXISTS should_analyze_deep BOOLEAN;
    ALTER TABLE discoveries ADD COLUMN IF NOT EXISTS assessed_model VARCHAR(100);
    ALTER TABLE discoveries ADD COLUMN IF NOT EXISTS assessed_at TIMESTAMPTZ;
  `);
};

// Dropping the columns discards the stored assessments; that is the point of a
// down migration and nothing else reads them.
exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE discoveries DROP COLUMN IF EXISTS assessed_at;
    ALTER TABLE discoveries DROP COLUMN IF EXISTS assessed_model;
    ALTER TABLE discoveries DROP COLUMN IF EXISTS should_analyze_deep;
    ALTER TABLE discoveries DROP COLUMN IF EXISTS recommended_action;
    ALTER TABLE discoveries DROP COLUMN IF EXISTS reasoning;
  `);
};
