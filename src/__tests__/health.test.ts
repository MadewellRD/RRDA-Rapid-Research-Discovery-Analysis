import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

const mockQuery = vi.fn();

vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

describe('GET /health (src/server/app.ts)', () => {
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

  it('returns 200 with status and a timestamp when the database is reachable', async () => {
    mockQuery.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    process.env.OPENAI_API_KEY = 'test-key';

    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('status');
    expect(res.body).toHaveProperty('timestamp');
    expect(res.body.checks).toHaveProperty('database', 'ready');
  });

  it('is also reachable at /api/v1/health', async () => {
    mockQuery.mockResolvedValue({ rows: [{ '?column?': 1 }] });
    process.env.OPENAI_API_KEY = 'test-key';

    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('timestamp');
  });

  it('returns 503 when the database check fails', async () => {
    mockQuery.mockRejectedValue(new Error('connection refused'));

    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty('error');
  });
});
