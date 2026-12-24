import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

/**
 * G-09: the Docker images must be able to run every documented CLI command and
 * deep analysis. These are static checks (no Docker daemon in unit tests); the
 * behavioural proof is scripts/docker-smoke.sh, run by the "Docker smoke"
 * workflow. Files are read with line endings normalised so a CRLF checkout
 * behaves like an LF one.
 */
const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string> };
const dockerfile = read('Dockerfile');
const compose = parse(read('docker-compose.yml')) as {
  services: Record<string, { build?: { target?: string }; profiles?: string[]; entrypoint?: string[]; command?: string[]; environment?: Record<string, string>; volumes?: string[] }>;
  volumes: Record<string, unknown>;
};

/** Dockerfile text of one stage, from its FROM line to the next FROM. */
function stage(name: string): string {
  const parts = dockerfile.split(/^FROM /m).slice(1);
  const found = parts.find((p) => new RegExp(`\\bAS ${name}\\b`).test(p.split('\n')[0]));
  if (!found) throw new Error(`no stage ${name}`);
  // Comments between stages describe the next stage; only instructions count.
  return found.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
}

const tsxScripts = Object.entries(pkg.scripts).filter(([, cmd]) => /^tsx\s/.test(cmd) && !/src\/(server|scheduler)\/index\.ts/.test(cmd));

describe('CLI scripts compile into the image (G-09 item 1)', () => {
  it('no package script runs inline code through tsx', () => {
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      expect(cmd, `${name} runs inline code`).not.toMatch(/tsx\s+-e/);
    }
  });

  it.each(tsxScripts)('%s points at a TypeScript file inside src/, so tsc compiles it into dist/', (_name, cmd) => {
    const target = cmd.split(/\s+/)[1];
    expect(target.startsWith('src/'), `${target} is outside src/`).toBe(true);
    expect(fs.existsSync(path.join(root, target)), `${target} does not exist`).toBe(true);
  });

  it('the smoke script checks the compiled form of every CLI script', () => {
    const smoke = read('scripts/docker-smoke.sh');
    for (const [name, cmd] of tsxScripts) {
      const compiled = cmd.split(/\s+/)[1].replace(/^src\//, '').replace(/\.ts$/, '.js');
      expect(smoke, `${name}: dist/${compiled} is not checked by docker-smoke.sh`).toContain(compiled);
    }
  });
});

describe('Dockerfile worker stage (G-09 item 2)', () => {
  it('has git, a clones directory owned by node, a volume, and runs as node', () => {
    const worker = stage('worker');
    expect(worker).toMatch(/FROM runtime|^runtime AS worker/m);
    expect(worker).toMatch(/apt-get install[^\n]*\bgit\b/);
    expect(worker).toMatch(/chown node:node \/app\/clones/);
    expect(worker).toMatch(/VOLUME \["\/app\/clones"\]/);
    expect(worker).toMatch(/CLONES_DIRECTORY=\/app\/clones/);
    const users = [...worker.matchAll(/^USER (\S+)/gm)].map((m) => m[1]);
    expect(users[users.length - 1]).toBe('node');
  });

  it('keeps the api (runtime) image free of git and of the clones directory', () => {
    const runtime = stage('runtime');
    expect(runtime).not.toMatch(/\bgit\b/);
    expect(runtime).not.toMatch(/clones/);
    expect(runtime).not.toMatch(/npm ci(?![^\n]*--omit=dev)/);
  });
});

describe('docker-compose worker and cli services (G-09 item 3)', () => {
  it('api uses the lean runtime target; scheduler and cli use the worker target', () => {
    expect(compose.services.api.build?.target).toBe('runtime');
    expect(compose.services.scheduler.build?.target).toBe('worker');
    expect(compose.services.cli.build?.target).toBe('worker');
  });

  it('cli is a tools-profile service that starts node, so `compose run --rm cli dist/...js` works', () => {
    expect(compose.services.cli.profiles).toEqual(['tools']);
    expect(compose.services.cli.entrypoint).toEqual(['node']);
  });

  it('cli sees exactly the scheduler environment, and both mount the clones volume', () => {
    expect(compose.services.cli.environment).toEqual(compose.services.scheduler.environment);
    expect(compose.services.cli.environment?.CLONES_DIRECTORY).toBe('/app/clones');
    for (const service of ['scheduler', 'cli']) {
      expect(compose.services[service].volumes).toContain('clones:/app/clones');
    }
    expect(compose.volumes).toHaveProperty('clones');
  });

  it('the scheduler starts through node, not npm, so it does not need a writable home directory', () => {
    expect(compose.services.scheduler.command).toEqual(['node', 'dist/scheduler/index.js']);
  });
});
