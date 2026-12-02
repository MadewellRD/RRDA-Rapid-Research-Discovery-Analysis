/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Enables the pgvector extension (GL-04). Must run before
// 1796187300000_initial-schema, whose schema.sql mirror declares
// innovation_proposals.concept_embedding as type vector(1536) -- that column
// type does not exist until this extension is created, so without this
// migration running first, the initial-schema migration fails outright on
// any database that has not had the extension enabled manually beforehand.
//
// The companion IVFFlat index on concept_embedding lives in a separate,
// later migration (1796270000000_enable-pgvector-index.cjs) because the
// innovation_proposals table itself does not exist until after
// initial-schema runs.
exports.up = (pgm) => {
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS vector;`);
};

// Intentionally a no-op. Dropping the extension would cascade-drop the
// vector column type still in use by innovation_proposals, which this
// migration does not own tearing down.
exports.down = () => {};
