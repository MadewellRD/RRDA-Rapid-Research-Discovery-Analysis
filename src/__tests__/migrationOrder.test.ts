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
});
