/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// Console C-10 and C-11 (DEC-20261223-008). An operator mark is a small piece
// of state on a discovery; every change to a mark, and every archive, appends
// one row to discovery_events. The event table is append-only by construction:
// a trigger refuses UPDATE and DELETE, so the trail cannot be edited through
// the application or by an operator's stray statement. No rows are ever
// deleted. 'none' is a stored state, not a missing row, so a cleared mark
// keeps its history.
exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE discovery_marks (
      discovery_id INT PRIMARY KEY REFERENCES discoveries(id),
      state VARCHAR(10) NOT NULL CHECK (state IN ('review', 'none')),
      note TEXT CHECK (note IS NULL OR char_length(note) <= 500),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX idx_discovery_marks_review ON discovery_marks (updated_at DESC) WHERE state = 'review';

    CREATE TABLE discovery_events (
      id BIGSERIAL PRIMARY KEY,
      discovery_id INT NOT NULL REFERENCES discoveries(id),
      event_type VARCHAR(20) NOT NULL CHECK (event_type IN ('mark', 'archive')),
      previous_state VARCHAR(20),
      new_state VARCHAR(20) NOT NULL,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX idx_discovery_events_discovery ON discovery_events (discovery_id, id DESC);
    CREATE INDEX idx_discovery_events_created ON discovery_events (created_at DESC, id DESC);

    CREATE FUNCTION discovery_events_refuse_change() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'discovery_events is append-only';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER discovery_events_append_only
      BEFORE UPDATE OR DELETE ON discovery_events
      FOR EACH ROW EXECUTE FUNCTION discovery_events_refuse_change();
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS discovery_events_append_only ON discovery_events;
    DROP FUNCTION IF EXISTS discovery_events_refuse_change();
    DROP TABLE IF EXISTS discovery_events;
    DROP TABLE IF EXISTS discovery_marks;
  `);
};
