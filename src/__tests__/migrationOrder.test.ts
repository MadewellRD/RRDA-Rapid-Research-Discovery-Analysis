import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// Parallel branches that each add a migration can pick the same timestamp
// prefix. node-pg-migrate then sorts the pair by name, and refuses to run
// (checkOrder) on any database that already applied the later-named one.
// A unique prefix per file removes the ambiguity, so CI fails the second PR
// to merge instead of failing a deployed database.
describe('migration filenames', () => {
  const files = fs
    .readdirSync(path.join(process.cwd(), 'migrations'))
    .filter((f) => f.endsWith('.cjs'))
    .sort();

  it('every file starts with a numeric timestamp prefix', () => {
    for (const f of files) expect(f).toMatch(/^\d+_[a-z0-9-]+\.cjs$/);
  });

  it('no two migrations share a timestamp prefix', () => {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const f of files) {
      const prefix = f.split('_')[0];
      const first = seen.get(prefix);
      if (first) clashes.push(`${first} and ${f}`);
      else seen.set(prefix, f);
    }
    expect(clashes, `duplicate migration prefixes: ${clashes.join('; ')}`).toEqual([]);
  });

  it('the discovery marks migration sorts after every migration a deployed database had already applied', () => {
    // A database that applied settings-overrides and assessment-output before
    // discovery-marks-and-events existed must see it as a new, later migration.
    // node-pg-migrate refuses to run when a not-yet-run migration sorts before
    // one that already ran.
    const marks = files.indexOf('1796350000000_discovery-marks-and-events.cjs');
    expect(marks).toBeGreaterThanOrEqual(0);
    for (const applied of ['1796300000000_settings-overrides.cjs', '1796310000000_assessment-output.cjs']) {
      expect(files.indexOf(applied)).toBeGreaterThanOrEqual(0);
      expect(marks).toBeGreaterThan(files.indexOf(applied));
    }
  });
});
