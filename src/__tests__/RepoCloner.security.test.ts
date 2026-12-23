import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * S-1: RepoCloner used to build `git clone "<url>" "<path>"` as a shell string
 * from discoveries.url. This test feeds a benign payload that breaks out of the
 * quoting in both sh and cmd.exe and, if it is ever executed, writes a marker
 * file. On the vulnerable code the marker appears; on the fixed code the URL
 * is refused before any process is spawned.
 */
describe('RepoCloner shell safety (S-1)', () => {
  let tmp: string;
  let marker: string;
  const originalClonesDir = process.env.CLONES_DIRECTORY;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rrda-s1-'));
    marker = path.join(tmp, 'marker').replace(/\\/g, '/');
    process.env.CLONES_DIRECTORY = path.join(tmp, 'clones');
  });

  afterEach(() => {
    if (originalClonesDir === undefined) delete process.env.CLONES_DIRECTORY;
    else process.env.CLONES_DIRECTORY = originalClonesDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  async function markerAppears(waitMs: number): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      if (fs.existsSync(marker)) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return fs.existsSync(marker);
  }

  it('does not execute a payload smuggled through the URL (quote break-out)', async () => {
    const { RepoCloner } = await import('../analyzers/RepoCloner.js');
    const node = process.execPath.replace(/\\/g, '/');
    // Closes the quote, runs node to create the marker, reopens a quote. Works as
    // a command separator in sh and in cmd.exe. Contains 'github.com' so it also
    // passes the old substring check.
    const url = `https://example.test/github.com" & "${node}" -e "require('fs').writeFileSync('${marker}','')" & echo "`;

    const result = await new RepoCloner().clone(url);

    expect(result.success).toBe(false);
    expect(await markerAppears(2000)).toBe(false);
  });

  it('does not execute a payload smuggled through the URL (command substitution)', async () => {
    const { RepoCloner } = await import('../analyzers/RepoCloner.js');
    const node = process.execPath.replace(/\\/g, '/');
    const url = `https://example.test/?r=github.com$("${node}" -e "require('fs').writeFileSync('${marker}','')")`;

    const result = await new RepoCloner().clone(url);

    expect(result.success).toBe(false);
    expect(await markerAppears(2000)).toBe(false);
  });

  it.each([
    ['a non-GitHub host', 'https://example.com/octocat/hello-world'],
    ['a look-alike host', 'https://github.com.evil.test/octocat/hello-world'],
    ['a git transport helper', 'ext::sh -c id'],
    ['a local path', '/etc/passwd'],
  ])('refuses %s without creating a clone directory', async (_label, url) => {
    const { RepoCloner } = await import('../analyzers/RepoCloner.js');
    const result = await new RepoCloner().clone(url);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Unsupported repository URL/);
    expect(fs.readdirSync(process.env.CLONES_DIRECTORY as string)).toEqual([]);
  });
});
