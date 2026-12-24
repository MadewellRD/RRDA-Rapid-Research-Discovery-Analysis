/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// G-18 (DEC-20261223-026): the built-in Reddit scanner is retired.
//
// Basis: Reddit ended self-service API keys on 2025-11-11, stopped taking new
// public API access requests on 2026-10-31, requires apps to register by
// 2027-01-12, and ends the public API in March 2027 (AI/ML use needs
// permission). The unauthenticated JSON endpoint the scanner uses returns
// HTTP 403, including to plain curl (Gate 1 evidence, DEC-20261223-003).
//
// Reversible by design: the row and the scanner code stay, only `enabled` is
// flipped. `down` turns the built-in row back on. Discoveries already stored
// from Reddit are not touched. Operator-defined scanners are not touched
// (built_in = true and the id are both required).
exports.up = (pgm) => {
  pgm.sql(`UPDATE scanner_configs SET enabled = false WHERE built_in = true AND scanner_id = 'reddit';`);
};

exports.down = (pgm) => {
  pgm.sql(`UPDATE scanner_configs SET enabled = true WHERE built_in = true AND scanner_id = 'reddit';`);
};
