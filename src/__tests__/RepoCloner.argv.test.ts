import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

// S-1: git must be spawned with an argument array and never through a shell.
const execFileMock = vi.fn();
const execMock = vi.fn();
vi.mock('child_process', () => ({
  execFile: (...args: unknown[]) => execFileMock(...args),
  exec: (...args: unknown[]) => execMock(...args),
}));

describe('RepoCloner git invocation (S-1)', () => {
  let tmp: string;
  const originalClonesDir = process.env.CLONES_DIRECTORY;

  beforeEach(() => {
    execFileMock.mockReset();
    execMock.mockReset();
    // promisify(execFile) calls the mock with a trailing node-style callback.
    execFileMock.mockImplementation((...args: unknown[]) => {
      const cb = args[args.length - 1] as (err: Error | null, out: { stdout: string; stderr: string }) => void;
      cb(null, { stdout: '', stderr: '' });
    });
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rrda-s1-argv-'));
    process.env.CLONES_DIRECTORY = path.join(tmp, 'clones');
  });

  afterEach(() => {
    if (originalClonesDir === undefined) delete process.env.CLONES_DIRECTORY;
    else process.env.CLONES_DIRECTORY = originalClonesDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('spawns git directly with an argument array and a rebuilt canonical URL', async () => {
    const { RepoCloner } = await import('../analyzers/RepoCloner.js');
    const result = await new RepoCloner().clone('https://www.github.com/Octocat/Hello-World/tree/main?x=1#y');

    expect(result.success).toBe(true);
    expect(execMock).not.toHaveBeenCalled();
    expect(execFileMock).toHaveBeenCalledTimes(1);
    const [file, args, options] = execFileMock.mock.calls[0];
    expect(file).toBe('git');
    expect(Array.isArray(args)).toBe(true);
    expect(args.slice(0, 5)).toEqual(['clone', '--depth', '1', '--single-branch', '--']);
    expect(args[5]).toBe('https://github.com/Octocat/Hello-World.git');
    expect(args[6]).toBe(path.join(process.env.CLONES_DIRECTORY as string, 'octocat-hello-world'));
    expect(options).toMatchObject({ timeout: 120000 });
    expect(options.shell).toBeUndefined();
    expect(options.env.GIT_TERMINAL_PROMPT).toBe('0');
  });

  it('never spawns a process for an unsupported URL', async () => {
    const { RepoCloner } = await import('../analyzers/RepoCloner.js');
    const result = await new RepoCloner().clone('https://example.test/github.com$(id)');

    expect(result.success).toBe(false);
    expect(execFileMock).not.toHaveBeenCalled();
    expect(execMock).not.toHaveBeenCalled();
  });
});
