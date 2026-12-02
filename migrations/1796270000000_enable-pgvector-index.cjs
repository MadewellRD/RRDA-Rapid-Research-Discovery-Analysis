/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Adds the cosine-similarity index on innovation_proposals.concept_embedding
// (GL-04). Runs after initial-schema, since the table does not exist before
// that. The extension itself is enabled earlier, in
// 1796187299000_enable-pgvector.cjs, because that has to happen before
// initial-schema creates the vector(1536) column.
//
// Uses HNSW, not the IVFFlat variant schema.sql's historical comment
// sketches. IVFFlat trains its lists (k-means clusters) once, at CREATE
// INDEX time; building it against an empty table -- which is exactly what
// happens here, since this migration always runs before any proposals
// exist -- produces degenerate/empty lists. The result is not an error: an
// IVFFlat index built this way silently returns zero rows for a query that
// should match, even once real data exists, until it is rebuilt (REINDEX)
// against a populated table. Verified directly: with the IVFFlat index in
// place, InnovationAgent's cosine-similarity query returned 0 rows against
// a seeded row it should have matched; with the index scan disabled
// (forcing a seq scan) the identical query correctly returned it. HNSW has
// no training phase -- it builds incrementally as rows are inserted -- so it
// does not carry this empty-table failure mode. pgvector 0.8.7 (the version
// in pgvector/pgvector:pg16, per GL-04's docker-compose change) supports
// HNSW; it has been available since 0.5.0.
//
// Idempotent (IF NOT EXISTS), so safe to re-run regardless of prior DB
// state, including a database that already had the extension enabled
// manually before this migration pair existed.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS idx_innovation_proposals_embedding
      ON innovation_proposals USING hnsw (concept_embedding vector_cosine_ops);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP INDEX IF EXISTS idx_innovation_proposals_embedding;`);
};
