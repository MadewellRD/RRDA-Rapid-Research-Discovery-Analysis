import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse } from 'yaml';

/**
 * DEF-20261222-003: scans driven from the API process (scanner test, manual
 * scan, dashboard Run) build the GitHub scanner in the API container, so the
 * api service needs the same GitHub credentials as the scheduler. If they
 * drift apart the console reports the scanner disabled whatever .env says.
 */
const GITHUB_CREDENTIAL_VARS = ['GITHUB_TOKEN_1', 'GITHUB_TOKEN_2', 'GITHUB_USERNAME_1', 'GITHUB_USERNAME_2'];

const composePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docker-compose.yml');
const compose = parse(readFileSync(composePath, 'utf8')) as {
  services: Record<string, { environment?: Record<string, string> }>;
};

describe('docker-compose GitHub credentials (DEF-20261222-003)', () => {
  it.each(['api', 'scheduler'])('passes every GitHub credential variable to the %s service', (service) => {
    const env = compose.services[service].environment ?? {};
    for (const name of GITHUB_CREDENTIAL_VARS) {
      expect(env, `${service} is missing ${name}`).toHaveProperty(name);
      expect(env[name]).toBe(`\${${name}:-}`);
    }
  });

  it('gives the api and scheduler services identical GitHub credential wiring', () => {
    const pick = (service: string) =>
      Object.fromEntries(GITHUB_CREDENTIAL_VARS.map((name) => [name, compose.services[service].environment?.[name]]));
    expect(pick('api')).toEqual(pick('scheduler'));
  });
});
