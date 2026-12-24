/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Capability gap G-04: proposals referred to their evidence only as free text
// in inspiration_sources. This table records which discoveries the Innovation
// Agent was shown, under which cluster theme, when it wrote the proposal. It
// is the evidence the agent had in front of it, not a claim about which of
// them the model leaned on. Proposals written before this migration have no
// rows and keep the free text. Additive: no existing table changes.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE proposal_discoveries (
      proposal_id INT NOT NULL REFERENCES innovation_proposals(id),
      discovery_id INT NOT NULL REFERENCES discoveries(id),
      cluster_theme VARCHAR(200),
      PRIMARY KEY (proposal_id, discovery_id)
    );
    CREATE INDEX idx_proposal_discoveries_discovery ON proposal_discoveries (discovery_id);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS proposal_discoveries;`);
};
