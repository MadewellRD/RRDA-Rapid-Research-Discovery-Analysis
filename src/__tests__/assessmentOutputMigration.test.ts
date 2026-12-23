import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const migration = require('../../migrations/1796300000000_assessment-output.cjs');

function captureSql(fn: (pgm: { sql: (s: string) => void }) => void): string {
  const statements: string[] = [];
  fn({ sql: (s: string) => statements.push(s) });
  return statements.join('\n');
}

describe('assessment output migration (G-05)', () => {
  it('adds nullable, additive columns for the stored assessment', () => {
    const sql = captureSql(migration.up);
    for (const column of [
      'reasoning TEXT',
      'recommended_action TEXT',
      'should_analyze_deep BOOLEAN',
      'assessed_model VARCHAR(100)',
      'assessed_at TIMESTAMPTZ',
    ]) {
      expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${column}`);
    }
    // No NOT NULL or DEFAULT: adding the columns must not rewrite the table or break old writers.
    expect(sql).not.toMatch(/NOT NULL|DEFAULT/i);
  });

  it('down() drops exactly the added columns', () => {
    const sql = captureSql(migration.down);
    for (const column of ['reasoning', 'recommended_action', 'should_analyze_deep', 'assessed_model', 'assessed_at']) {
      expect(sql).toContain(`DROP COLUMN IF EXISTS ${column}`);
    }
  });
});
