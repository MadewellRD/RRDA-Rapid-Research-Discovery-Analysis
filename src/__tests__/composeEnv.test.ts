import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';

/**
 * G-08: docker-compose forwards a fixed list of environment variables into each
 * container, so a setting documented in .env.example but missing from that list
 * is silently ignored in Docker. This keeps the two in step.
 */

const root = process.cwd();
const compose = YAML.parse(fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8')) as {
  services: Record<string, { environment?: Record<string, unknown> }>;
};
const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');

/** Every NAME= in .env.example, active or commented out. */
const documented = [...new Set([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]))];

const names = (service: string): string[] => Object.keys(compose.services[service]?.environment ?? {});

/** Documented names that no API or worker process receives, each with the reason. */
const NOT_FORWARDED: Record<string, string> = {
  PGHOST: 'commented alternative to DATABASE_URL; compose uses DATABASE_URL',
  PGPORT: 'commented alternative to DATABASE_URL; compose uses DATABASE_URL',
  PGUSER: 'commented alternative to DATABASE_URL; compose uses DATABASE_URL',
  PGPASSWORD: 'commented alternative to DATABASE_URL; compose uses DATABASE_URL',
  PGDATABASE: 'commented alternative to DATABASE_URL; compose uses DATABASE_URL',
  VITE_RRDA_API_URL: 'build-time dashboard setting, passed to the web service',
  ACME_API_TOKEN: 'example name for a Generic API scanner header, not a setting',
  CLONES_DIRECTORY: 'fixed to the worker image volume path (/app/clones) in compose',
};

describe('docker-compose forwards every documented environment setting (G-08)', () => {
  it('every name in .env.example reaches the api or the worker, or is excused with a reason', () => {
    const reached = new Set([...names('api'), ...names('scheduler'), ...names('web')]);
    const missing = documented.filter((n) => !reached.has(n) && !NOT_FORWARDED[n]);
    expect(missing).toEqual([]);
  });

  it('the excuses are all still real, so the list cannot go stale', () => {
    for (const n of Object.keys(NOT_FORWARDED)) expect(documented).toContain(n);
  });

  it('the scheduler and the cli service receive the same environment', () => {
    expect(compose.services.cli.environment).toEqual(compose.services.scheduler.environment);
  });

  it.each([
    ['api', ['LLM_TIMEOUT_SECONDS', 'INNOVATION_MODEL', 'INNOVATION_CREATIVE_MODEL', 'SCANNER_TEST_TIMEOUT_MS', 'SCANNER_PRIVATE_HOST_ALLOWLIST', 'NODE_ENV', 'LOG_LEVEL']],
    ['scheduler', ['LLM_TIMEOUT_SECONDS', 'INNOVATION_MODEL', 'INNOVATION_CREATIVE_MODEL', 'SMTP_SECURE', 'SCANNER_CONFIG_POLL_MS', 'SCHEDULER_SHUTDOWN_GRACE_MS', 'SCANNER_PRIVATE_HOST_ALLOWLIST', 'NODE_ENV', 'LOG_LEVEL']],
  ])('the %s service receives the settings it reads', (service, required) => {
    expect(names(service)).toEqual(expect.arrayContaining(required));
  });

  it('NODE_ENV defaults to empty, so an unset value changes nothing from before', () => {
    expect(compose.services.api.environment?.NODE_ENV).toBe('${NODE_ENV:-}');
    expect(compose.services.scheduler.environment?.NODE_ENV).toBe('${NODE_ENV:-}');
  });
});
