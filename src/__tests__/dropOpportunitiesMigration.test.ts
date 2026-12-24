import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'module';
import path from 'path';
import type { PGlite } from '@electric-sql/pglite';
import { createMigratedDb } from './helpers/pgliteDb.js';

/** G-26 (DEC-20261224-006): the opportunities table is dropped, and never with rows in it. */

const require = createRequire(import.meta.url);
const migration = require(path.join(process.cwd(), 'migrations', '1796340000000_drop-opportunities.cjs')) as {
  up: (pgm: { sql: (s: string) => void }) => void;
  down: (pgm: { sql: (s: string) => void }) => void;
};

async function run(db: PGlite, direction: 'up' | 'down'): Promise<void> {
  const statements: string[] = [];
  migration[direction]({ sql: (s) => statements.push(s) });
  for (const s of statements) await db.exec(s);
}

const exists = async (db: PGlite) =>
  (await db.query<{ t: string | null }>(`SELECT to_regclass('opportunities')::text AS t`)).rows[0].t !== null;

describe('drop opportunities migration (G-26)', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await createMigratedDb();
  });
  afterAll(async () => {
    await db.close();
  });

  it('leaves no opportunities table after the migrations', async () => {
    expect(await exists(db)).toBe(false);
  });

  it('down recreates the empty table with its original columns, and up drops it again', async () => {
    await run(db, 'down');
    expect(await exists(db)).toBe(true);
    const cols = (await db.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'opportunities' ORDER BY ordinal_position`)).rows.map((r) => r.column_name);
    expect(cols).toEqual([
      'id', 'discovered_from', 'opportunity_name', 'opportunity_type', 'market_size', 'competition_level',
      'development_time', 'development_cost', 'revenue_potential', 'opportunity_score', 'business_case', 'status', 'created_at', 'decided_at',
    ]);
    await run(db, 'up');
    expect(await exists(db)).toBe(false);
  });

  it('refuses to drop a table that holds rows, and keeps them', async () => {
    await run(db, 'down');
    await db.exec(`INSERT INTO opportunities (opportunity_name) VALUES ('someone put this here')`);
    await expect(run(db, 'up')).rejects.toThrow(/refusing to drop/);
    expect(await exists(db)).toBe(true);
    expect((await db.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM opportunities`)).rows[0].n).toBe(1);
  });
});
