import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

describe('CORS allowlist (src/server/app.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
    delete process.env.CORS_ORIGINS;
    delete process.env.NODE_ENV;
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('reflects an allowed origin in Access-Control-Allow-Origin', async () => {
    process.env.CORS_ORIGINS = 'https://allowed.example.com';
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/').set('Origin', 'https://allowed.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://allowed.example.com');
  });

  it('omits Access-Control-Allow-Origin for a disallowed origin', async () => {
    process.env.CORS_ORIGINS = 'https://allowed.example.com';
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/').set('Origin', 'https://not-allowed.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('supports a comma-separated allowlist of multiple origins', async () => {
    process.env.CORS_ORIGINS = 'https://app.example.com,https://admin.example.com';
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const first = await request(app).get('/').set('Origin', 'https://app.example.com');
    expect(first.headers['access-control-allow-origin']).toBe('https://app.example.com');

    const second = await request(app).get('/').set('Origin', 'https://admin.example.com');
    expect(second.headers['access-control-allow-origin']).toBe('https://admin.example.com');

    const third = await request(app).get('/').set('Origin', 'https://evil.example.com');
    expect(third.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects all cross-origin requests in production when CORS_ORIGINS is unset (no wildcard fallback)', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.CORS_ORIGINS;
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/').set('Origin', 'https://anything.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('falls back to the localhost dev default outside production when CORS_ORIGINS is unset', async () => {
    delete process.env.NODE_ENV;
    delete process.env.CORS_ORIGINS;
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/').set('Origin', 'http://localhost:4173');
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:4173');
  });
});
