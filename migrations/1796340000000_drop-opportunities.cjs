/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Capability gap G-26 (DEC-20261224-006): the opportunities table has had no
// reader and no writer since it was created in the initial schema. Will ruled
// on 2026-12-24 that a purpose-built table later beats keeping the empty one.
//
// Guarded: if anyone has put rows in it, this migration stops instead of
// discarding them, so it can never delete data. down() recreates the empty
// table exactly as the initial schema defined it; rows are not recoverable.
exports.up = (pgm) => {
  pgm.sql(`
    DO $$
    BEGIN
      IF to_regclass('opportunities') IS NOT NULL AND EXISTS (SELECT 1 FROM opportunities) THEN
        RAISE EXCEPTION 'opportunities has rows; refusing to drop it. Export them, then drop the table by hand.';
      END IF;
    END
    $$;
    DROP TABLE IF EXISTS opportunities;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
CREATE TABLE IF NOT EXISTS opportunities (
    id SERIAL PRIMARY KEY,
    discovered_from INT REFERENCES discoveries(id),

    opportunity_name TEXT NOT NULL,
    opportunity_type VARCHAR(50),

    market_size BIGINT,
    competition_level VARCHAR(20),
    development_time TEXT,
    development_cost DECIMAL(10,2),
    revenue_potential BIGINT,
    opportunity_score DECIMAL(5,2),

    business_case TEXT,

    status VARCHAR(20) DEFAULT 'evaluating',
    created_at TIMESTAMP DEFAULT NOW(),
    decided_at TIMESTAMP
);
  `);
};
