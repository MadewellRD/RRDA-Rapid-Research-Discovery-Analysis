/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

// UPG-02: seed the four built-in scanners with the exact configuration that
// was hardcoded in src/scheduler/index.ts before UPG-02. These values are a
// point-in-time snapshot and intentionally duplicate the *DefaultRecord
// constants in src/scanners/*Scanner.ts: a migration must not import
// application code, which keeps changing after the migration has run.
// ON CONFLICT DO NOTHING keeps the seed idempotent and never overwrites an
// operator's edits.
const BUILT_INS = [
  {
    scanner_id: 'github',
    display_name: 'GitHub Trending',
    schedule: '*/15 * * * *',
    config: { languages: ['typescript', 'javascript', 'python'], since: 'daily', keywords: [], minStars: 10 },
  },
  {
    scanner_id: 'hackernews',
    display_name: 'Hacker News',
    schedule: '0 * * * *',
    config: { frontPageMinScore: 100, includeShowHN: true, showHNMinScore: 20, keywords: [], keywordMinScore: 10 },
  },
  {
    scanner_id: 'reddit',
    display_name: 'Reddit',
    schedule: '0 */6 * * *',
    config: {
      subreddits: ['programming', 'machinelearning', 'devops', 'webdev', 'LocalLLaMA', 'artificial', 'learnprogramming', 'softwaredevelopment'],
      minScore: 150,
      timeFilter: 'day',
      keywords: [],
      keywordMinScore: 10,
    },
  },
  {
    scanner_id: 'arxiv',
    display_name: 'ArXiv',
    schedule: '0 0 * * *',
    config: { categories: ['cs.AI', 'cs.LG', 'cs.SE', 'cs.CL'], maxResults: 20, keywords: [] },
  },
];

exports.BUILT_INS = BUILT_INS;

exports.up = (pgm) => {
  for (const row of BUILT_INS) {
    pgm.sql(
      `INSERT INTO scanner_configs (scanner_id, scanner_type, display_name, enabled, schedule, config, built_in)
       VALUES ('${row.scanner_id}', '${row.scanner_id}', '${row.display_name}', true, '${row.schedule}', '${JSON.stringify(row.config)}'::jsonb, true)
       ON CONFLICT (scanner_id) DO NOTHING;`
    );
  }
};

exports.down = (pgm) => {
  pgm.sql(`DELETE FROM scanner_configs WHERE built_in = true AND scanner_id IN ('github', 'hackernews', 'reddit', 'arxiv');`);
};
