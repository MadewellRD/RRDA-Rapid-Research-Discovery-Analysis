import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

describe('admin rate limiting (src/server/app.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
    delete process.env.API_KEY;
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('allows up to 20 requests per minute to admin routes without a 429', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    for (let i = 0; i < 20; i++) {
      const res = await request(app).get('/api/v1/admin/config');
      expect(res.status).not.toBe(429);
    }
  });

  it('returns 429 with a Retry-After header once the limit is exceeded', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    for (let i = 0; i < 20; i++) {
      await request(app).get('/api/v1/admin/config');
    }

    const res = await request(app).get('/api/v1/admin/config');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(res.body).toHaveProperty('error');
  });

  it('applies the rate limit across all /api/v1/admin/* routes, not just one path', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    for (let i = 0; i < 20; i++) {
      await request(app).get('/api/v1/admin/config');
    }

    const res = await request(app).post('/api/v1/admin/scans').send({ source: 'github' });
    expect(res.status).toBe(429);
  });
});
