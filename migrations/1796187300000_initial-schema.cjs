/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const fs = require('fs');
const path = require('path');

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Initial migration. Mirrors src/database/schema.sql verbatim: that file
// was the authority before this migration existed, and is kept as a
// historical reference. From this migration forward, migrations/ is the
// authority over schema state -- schema.sql is no longer applied directly
// and is not updated for future schema changes (GL-12).
const schemaPath = path.join(__dirname, '..', 'src', 'database', 'schema.sql');
const schemaSql = fs.readFileSync(schemaPath, 'utf8');

exports.up = (pgm) => {
  pgm.sql(schemaSql);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS config;
    DROP TABLE IF EXISTS innovation_proposals;
    DROP TABLE IF EXISTS scan_jobs;
    DROP TABLE IF EXISTS metrics;
    DROP TABLE IF EXISTS alerts;
    DROP TABLE IF EXISTS sources;
    DROP TABLE IF EXISTS opportunities;
    DROP TABLE IF EXISTS correlations;
    DROP TABLE IF EXISTS deep_analyses;
    DROP TABLE IF EXISTS discoveries;
  `);
};
