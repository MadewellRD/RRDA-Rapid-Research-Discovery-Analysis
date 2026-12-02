'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// GL-33: discoveries.status previously had no enforced state machine -- the
// column defaulted to 'discovered' and no code path ever wrote to it (see
// decision log DEC-20261202-016, DEC-20261202-018). RDACore.storeDiscovery()
// now writes 'analyzed' once assessment completes, and a new archive
// endpoint writes 'archived'. This migration enforces those three values at
// the database level so a typo or a future write path can't silently widen
// the state space.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE discoveries
      ADD CONSTRAINT discoveries_status_check
      CHECK (status IN ('discovered', 'analyzed', 'archived'));
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE discoveries
      DROP CONSTRAINT IF EXISTS discoveries_status_check;
  `);
};
