import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';

describe('security headers via helmet (src/server/app.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('sets a restrictive Content-Security-Policy header', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/');
    const csp = res.headers['content-security-policy'];
    expect(csp).toBeDefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('sets X-Frame-Options to deny framing', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it('sets X-Content-Type-Options to nosniff', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('applies headers across routes, not just one path', async () => {
    const { createApp } = await import('../server/app.js');
    const app = createApp();

    const res = await request(app).get('/api/v1/admin/config');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
  });
});
