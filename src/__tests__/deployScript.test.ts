import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '..', '..');
// The CI runner checks files out with CRLF on Windows; normalize so the checks do not depend on it.
const read = (...parts: string[]) => fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n');
const deploy = read('scripts', 'deploy.sh');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };

function unit(name: string): string {
  return read('scripts', 'systemd', name);
}

function execStart(text: string): string {
  const line = text.split('\n').find((l) => l.startsWith('ExecStart='));
  if (!line) throw new Error('no ExecStart');
  return line.replace('ExecStart=', '').trim();
}

describe('deploy script and reference systemd units (G-20)', () => {
  it('has balanced shell blocks (platform independent)', () => {
    const lines = deploy.split('\n').map((l) => l.trim()).filter((l) => !l.startsWith('#'));
    const count = (re: RegExp) => lines.filter((l) => re.test(l)).length;
    expect(count(/^if\b/)).toBe(count(/^fi\b/));
    expect(count(/^(for|while)\b/)).toBe(count(/^done\b/));
    expect(count(/^case\b/)).toBe(count(/^esac\b/));
  });

  it('is valid bash where a working bash is available', () => {
    // The Windows CI runner has no usable POSIX bash on PATH. The probe skips only the
    // case where bash itself cannot parse a trivial script; a real syntax error still fails.
    let usable = true;
    try {
      execFileSync('bash', ['-n'], { input: 'true\n', stdio: ['pipe', 'ignore', 'ignore'] });
    } catch {
      usable = false;
    }
    if (usable) {
      expect(() => execFileSync('bash', ['-n'], { input: deploy })).not.toThrow();
    }
  });

  it('manages the scheduler as well as the API', () => {
    expect(deploy).toMatch(/SERVICES=\(rrda rrda-scheduler\)/);
  });

  it('restarts and health-checks through the one service list, in the deploy and rollback paths', () => {
    // No hardcoded per-service restart is left outside restart_services().
    const hardcoded = deploy.split('\n').filter((l) => /^\s*sudo systemctl restart\s+rrda/.test(l));
    expect(hardcoded).toEqual([]);
    expect(deploy.match(/^restart_services$/gm)).toHaveLength(2);
    expect(deploy).toContain('all_services_ok');
  });

  it('treats a scheduler that exited cleanly (ENABLE_SCHEDULER=false) as healthy', () => {
    expect(deploy).toMatch(/ActiveState --value\)" = "inactive"/);
    expect(deploy).toMatch(/Result --value\)" = "success"/);
  });

  it('applies migrations after the build and before dependencies are pruned and services restart', () => {
    const migrate = deploy.indexOf('npm run db:migrate');
    expect(migrate).toBeGreaterThan(deploy.indexOf('npm run build'));
    expect(migrate).toBeLessThan(deploy.indexOf('npm prune'));
    expect(migrate).toBeLessThan(deploy.indexOf('restart_services\n\necho "🏥'));
  });

  it('ships unit files whose ExecStart matches the package start scripts', () => {
    const api = execStart(unit('rrda.service'));
    const scheduler = execStart(unit('rrda-scheduler.service'));
    expect(api.endsWith(pkg.scripts['start:api'].replace(/^node /, ''))).toBe(true);
    expect(scheduler.endsWith(pkg.scripts['start:scheduler'].replace(/^node /, ''))).toBe(true);
  });

  it('gives the scheduler a stop timeout longer than its shutdown grace', () => {
    expect(unit('rrda-scheduler.service')).toMatch(/TimeoutStopSec=(\d+)/);
    const seconds = Number(/TimeoutStopSec=(\d+)/.exec(unit('rrda-scheduler.service'))![1]);
    expect(seconds).toBeGreaterThan(30);
  });
});
