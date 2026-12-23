import { readdirSync, readFileSync, statSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

/**
 * The console renders what the API returns and nothing else. This guards
 * against sample content, invented numbers or random data reaching the
 * production code of the console (tests and fixtures are exempt).
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? sourceFiles(full) : /\.(ts|tsx|css)$/.test(name) ? [full] : [];
  });
}

describe('console source has no sample data', () => {
  const files = sourceFiles(path.join(__dirname, '..', '..', 'console'));

  it('finds the console source', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each([
    ['Math.random', /Math\.random\s*\(/],
    ['placeholder values', /placeholder values/i],
    ['lorem ipsum', /lorem ipsum/i],
    ['sample discovery', /sample discovery/i],
    ['hard-coded scanner status', /\b(ok, \d+ min ago)\b/],
  ])('contains no %s', (_label, pattern) => {
    const offenders = files.filter((f) => pattern.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
