import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';

const mockQuery = vi.fn();

vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

describe('GET /api/v1/docs (src/server/app.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    process.env = { ...ORIGINAL_ENV };
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('serves Swagger UI HTML at /api/v1/docs', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/api/v1/docs/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toMatch(/swagger-ui/i);
  });

  it('openapi.yaml at repo root parses as valid OpenAPI 3.x and documents every route app.ts registers', async () => {
    const specPath = path.join(process.cwd(), 'openapi.yaml');
    const spec = YAML.parse(fs.readFileSync(specPath, 'utf8')) as {
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    };

    expect(spec.openapi).toMatch(/^3\./);

    const expected: Array<[string, string]> = [
      ['/', 'get'],
      ['/health', 'get'],
      ['/api/v1/health', 'get'],
      ['/api/v1/stats', 'get'],
      ['/api/v1/discoveries', 'get'],
      ['/api/v1/discoveries/{id}', 'get'],
      ['/api/v1/discoveries/plate', 'get'],
      ['/api/v1/discoveries/sources', 'get'],
      ['/api/v1/overview', 'get'],
      ['/api/v1/jobs/{id}', 'get'],
      ['/api/v1/reports/deep-analyses', 'get'],
      ['/api/v1/proposals', 'get'],
      ['/api/v1/proposals/{id}', 'get'],
      ['/api/v1/admin/proposals/{id}', 'patch'],
      ['/api/v1/admin/events', 'get'],
      ['/api/v1/admin/filter-drops', 'get'],
      ['/api/v1/sources', 'get'],
      ['/api/v1/jobs', 'get'],
      ['/api/v1/admin/scans', 'post'],
      ['/api/v1/admin/discoveries/{id}/archive', 'patch'],
      ['/api/v1/admin/discoveries/{id}/mark', 'put'],
      ['/api/v1/admin/discoveries/archive', 'post'],
      ['/api/v1/admin/config', 'get'],
      ['/api/v1/admin/config', 'patch'],
      ['/api/v1/admin/settings', 'get'],
      ['/api/v1/admin/settings', 'patch'],
      ['/api/v1/admin/settings/history', 'get'],
      ['/api/v1/scanners', 'get'],
      ['/api/v1/scanners/{id}', 'get'],
      ['/api/v1/scanners', 'post'],
      ['/api/v1/scanners/kinds', 'get'],
      ['/api/v1/scanners/test', 'post'],
      ['/api/v1/scanners/{id}', 'put'],
      ['/api/v1/scanners/{id}', 'delete'],
      ['/api/v1/scanners/{id}/test', 'post'],
    ];

    for (const [route, method] of expected) {
      expect(spec.paths[route], `missing path ${route}`).toBeDefined();
      expect(spec.paths[route][method], `missing ${method.toUpperCase()} ${route}`).toBeDefined();
    }
  });
});
