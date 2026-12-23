import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';

const mockQuery = vi.fn();

vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

describe('GET /api/v1/sources reads scanner run state (G-10)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test' };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('queries scanner_configs, not the stale sources table, and returns the rows unchanged', async () => {
    const rows = [
      {
        name: 'hackernews',
        category: 'hackernews',
        enabled: true,
        scan_frequency: '0 * * * *',
        last_scan: '2026-12-23T10:00:00.000Z',
        total_discoveries: 12,
        recent_discoveries: 3,
        last_run_status: 'failure',
        last_run_error: 'HTTP 503',
        health: { healthy: false },
      },
    ];
    mockQuery.mockResolvedValueOnce({ rows });
    const { createApp } = await import('../server/app.js');
    const res = await request(createApp()).get('/api/v1/sources');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(rows);
    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toMatch(/FROM scanner_configs/);
    expect(sql).not.toMatch(/FROM sources/);
    expect(sql).toMatch(/sc\.last_run_at AS last_scan/);
  });

  it('attributes discoveries by scanner id, derived label, configured label, and built-in id prefix', async () => {
    const { SOURCE_HEALTH_SQL } = await import('../server/app.js');
    expect(SOURCE_HEALTH_SQL).toContain('d.source = sc.scanner_id');
    expect(SOURCE_HEALTH_SQL).toContain("d.source = sc.scanner_type || ':' || sc.scanner_id");
    expect(SOURCE_HEALTH_SQL).toContain("d.source = sc.config->>'source'");
    expect(SOURCE_HEALTH_SQL).toContain("sc.built_in AND starts_with(d.source, sc.scanner_id || '_')");
  });

  it('no code writes the retired sources table any more', () => {
    const app = fs.readFileSync(path.resolve(__dirname, '..', 'server', 'app.ts'), 'utf8');
    expect(app).not.toMatch(/INSERT INTO sources/);
  });
});
