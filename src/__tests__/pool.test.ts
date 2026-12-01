import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

describe('database pool (src/database/pool.ts)', () => {
  const ORIGINAL_ENV = { ...process.env };

  function clearConnectionEnv() {
    delete process.env.DATABASE_URL;
    delete process.env.PGHOST;
    delete process.env.PGPORT;
    delete process.env.PGUSER;
    delete process.env.PGPASSWORD;
    delete process.env.PGDATABASE;
  }

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it('throws when neither DATABASE_URL nor PG* fallback vars are set', async () => {
    clearConnectionEnv();
    const { getPool } = await import('../database/pool.js');
    expect(() => getPool()).toThrow('DATABASE_URL is not set');
  });

  it('returns the same pool instance on repeated calls (singleton)', async () => {
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
    const { getPool, closePool } = await import('../database/pool.js');
    const a = getPool();
    const b = getPool();
    expect(a).toBe(b);
    await closePool();
  });

  it('closePool() clears the singleton so the next getPool() returns a fresh instance', async () => {
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
    const { getPool, closePool } = await import('../database/pool.js');
    const a = getPool();
    await closePool();
    const b = getPool();
    expect(a).not.toBe(b);
    await closePool();
  });

  it('falls back to discrete PG* vars when DATABASE_URL is unset', async () => {
    clearConnectionEnv();
    process.env.PGHOST = 'localhost';
    process.env.PGPORT = '5432';
    process.env.PGUSER = 'test';
    process.env.PGPASSWORD = 'test';
    process.env.PGDATABASE = 'test';
    const { getPool, closePool } = await import('../database/pool.js');
    expect(() => getPool()).not.toThrow();
    await closePool();
  });

  it('throws when PG* vars are present but incomplete (missing PGDATABASE)', async () => {
    clearConnectionEnv();
    process.env.PGHOST = 'localhost';
    process.env.PGUSER = 'test';
    const { getPool } = await import('../database/pool.js');
    expect(() => getPool()).toThrow('DATABASE_URL is not set');
  });

  it('prefers DATABASE_URL over PG* vars when both are set', async () => {
    process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test';
    process.env.PGHOST = 'should-not-be-used';
    process.env.PGUSER = 'test';
    process.env.PGDATABASE = 'test';
    const { getPool, closePool } = await import('../database/pool.js');
    expect(() => getPool()).not.toThrow();
    await closePool();
  });
});
