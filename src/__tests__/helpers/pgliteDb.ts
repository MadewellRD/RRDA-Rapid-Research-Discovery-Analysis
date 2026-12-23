import { createRequire } from 'module';
import { readdirSync } from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';

/**
 * A real in-process Postgres (PGlite, WASM) with the repository's actual
 * migrations applied, so SQL in the API is tested for what it returns, not
 * for the strings it sends. Used where an endpoint's value is its query
 * (aggregates, filters, ordering, state transitions).
 *
 * pgvector is not part of PGlite, so the migrations are applied with exactly
 * three substitutions, all about the `vector` type and nothing else: the
 * CREATE EXTENSION statement and the vector index statements are skipped, and
 * `vector(n)` columns become `text`. No other migration SQL is altered.
 */
const require = createRequire(import.meta.url);
const MIGRATIONS_DIR = path.join(process.cwd(), 'migrations');

function adaptForPglite(statement: string): string | null {
  const sql = statement.replace(/^\s*--.*$/gm, '').trim();
  if (/^CREATE\s+EXTENSION\b[^;]*\bvector\b/i.test(sql) && !/;\s*\S/.test(sql)) return null;
  if (/^CREATE\s+INDEX\b[^;]*\bUSING\s+(ivfflat|hnsw)\b/i.test(sql) && !/;\s*\S/.test(sql))
    return null;
  return sql.replace(/\bvector\(\d+\)/gi, 'text');
}

export async function createMigratedDb(): Promise<PGlite> {
  const db = new PGlite();
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.cjs'))
    .sort();
  for (const file of files) {
    const migration = require(path.join(MIGRATIONS_DIR, file)) as {
      up: (pgm: { sql: (s: string) => void }) => void;
    };
    const statements: string[] = [];
    migration.up({ sql: (s: string) => statements.push(s) });
    for (const statement of statements) {
      const adapted = adaptForPglite(statement);
      if (adapted) await db.exec(adapted);
    }
  }
  return db;
}

/** Shape of a pg query result as the route handlers consume it. */
export async function runQuery(db: PGlite, text: string, params?: unknown[]) {
  const result = await db.query(text, params as never);
  return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
}
