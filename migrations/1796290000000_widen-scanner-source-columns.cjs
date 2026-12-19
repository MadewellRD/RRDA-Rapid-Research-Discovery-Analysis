/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// UPG-03: manual scans (POST /api/v1/admin/scans) now accept any configured
// scanner id, which scanner_configs allows up to 100 characters. The columns
// that carry a scanner id or a derived discovery source were sized for the
// four built-in names (VARCHAR(50)), and scan_jobs.id is `${scannerId}-${epochMs}`
// (up to 114 characters). Widening a VARCHAR is a catalog-only change in
// Postgres: no table rewrite, existing indexes stay valid.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE scan_jobs ALTER COLUMN id TYPE VARCHAR(150);
    ALTER TABLE scan_jobs ALTER COLUMN source TYPE VARCHAR(100);
    ALTER TABLE sources ALTER COLUMN name TYPE VARCHAR(100);
    ALTER TABLE discoveries ALTER COLUMN source TYPE VARCHAR(100);
  `);
};

// Narrowing fails if any row holds a value longer than the old limit; that is
// the correct outcome (it refuses to truncate data) rather than a defect.
exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE discoveries ALTER COLUMN source TYPE VARCHAR(50);
    ALTER TABLE sources ALTER COLUMN name TYPE VARCHAR(50);
    ALTER TABLE scan_jobs ALTER COLUMN source TYPE VARCHAR(50);
    ALTER TABLE scan_jobs ALTER COLUMN id TYPE VARCHAR(100);
  `);
};
