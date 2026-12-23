/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Console C-12 (DEC-20261223-008). Every proposal status change appends one
// row here in the same transaction as the change. The table is append-only by
// construction: a trigger refuses UPDATE and DELETE.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE proposal_events (
      id BIGSERIAL PRIMARY KEY,
      proposal_id INT NOT NULL REFERENCES innovation_proposals(id),
      previous_status VARCHAR(20) NOT NULL,
      new_status VARCHAR(20) NOT NULL CHECK (new_status IN ('proposed', 'in_review', 'accepted', 'archived')),
      note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX idx_proposal_events_proposal ON proposal_events (proposal_id, id);
    CREATE INDEX idx_proposal_events_created ON proposal_events (created_at DESC, id DESC);

    CREATE FUNCTION proposal_events_refuse_change() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'proposal_events is append-only';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER proposal_events_append_only
      BEFORE UPDATE OR DELETE ON proposal_events
      FOR EACH ROW EXECUTE FUNCTION proposal_events_refuse_change();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS proposal_events_append_only ON proposal_events;
    DROP FUNCTION IF EXISTS proposal_events_refuse_change();
    DROP TABLE IF EXISTS proposal_events;
  `);
};
