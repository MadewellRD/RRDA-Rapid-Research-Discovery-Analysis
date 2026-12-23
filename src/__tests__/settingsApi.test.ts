import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { randomBytes } from 'node:crypto';
import { SETTINGS } from '../config/registry.js';
import { SecretBox } from '../config/secretBox.js';
import { resetSettingsForTests } from '../config/settings.js';
import { createFakeSettingsDb } from './settingsFakeDb.js';

vi.mock('pg', () => {
  class MockPool {
    query = vi.fn();
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const KEY = 'test-admin-key';
const box = new SecretBox(new Map([[1, randomBytes(32)]]), 1);

describe('/api/v1/admin/settings (DEC-20261223-007)', () => {
  const ORIGINAL_ENV = { ...process.env };
  let db: ReturnType<typeof createFakeSettingsDb>;

  async function app() {
    // Imported after resetModules so the app and the service share one module graph (instanceof checks).
    const { createApp } = await import('../server/app.js');
    const { SettingsService } = await import('../config/SettingsService.js');
    return createApp({ settings: new SettingsService(db, box) });
  }
  const auth = { 'x-api-key': KEY };

  beforeEach(() => {
    vi.resetModules();
    resetSettingsForTests();
    db = createFakeSettingsDb();
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', API_KEY: KEY };
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    resetSettingsForTests();
  });

  it('is behind the admin API key', async () => {
    const a = await app();
    expect((await request(a).get('/api/v1/admin/settings')).status).toBe(401);
    expect((await request(a).patch('/api/v1/admin/settings').send({})).status).toBe(401);
    expect((await request(a).get('/api/v1/admin/settings/history')).status).toBe(401);
  });

  it('GET returns the whole contract for every key, with no secret value anywhere', async () => {
    process.env.OPENAI_API_KEY = 'sk-from-the-environment';
    const res = await request(await app()).get('/api/v1/admin/settings').set(auth);
    expect(res.status).toBe(200);
    expect(res.body.settings).toHaveLength(SETTINGS.length);
    expect(JSON.stringify(res.body)).not.toContain('sk-from-the-environment');
    for (const s of res.body.settings) {
      expect(s).toEqual(expect.objectContaining({
        key: expect.any(String), group: expect.any(String), label: expect.any(String), description: expect.any(String),
        type: expect.stringMatching(/^(string|int|bool|url|email|enum)$/), secret: expect.any(Boolean),
        apply: expect.stringMatching(/^(live|restart|env-only)$/), writable: expect.any(Boolean), controlledBy: expect.stringMatching(/^(database|environment)$/),
        readBy: expect.arrayContaining([expect.stringMatching(/^(api|scheduler)$/)]),
        effective: expect.objectContaining({ isSet: expect.any(Boolean), source: expect.any(String) }),
      }));
      if (s.writable) expect(s.readOnlyReason).toBeNull();
      else expect(s.readOnlyReason).toContain('Environment only');
      if (s.secret) expect(s.effective.value).toBeNull();
    }
    const master = res.body.settings.find((s: { key: string }) => s.key === 'SETTINGS_MASTER_KEY');
    expect(master).toMatchObject({ writable: false, controlledBy: 'environment', readOnlyReason: expect.stringContaining('Environment only') });
    const openai = res.body.settings.find((s: { key: string }) => s.key === 'OPENAI_API_KEY');
    expect(openai.effective).toMatchObject({ isSet: true, source: 'environment', value: null });
  });

  it('PATCH saves, returns the new state of every key touched, and clears back to the environment with null', async () => {
    const a = await app();
    const saved = await request(a).patch('/api/v1/admin/settings').set(auth).send({ SMTP_HOST: 'smtp.internal', GITHUB_TOKEN_1: 'ghp_writeonlytoken', ALERT_EMAIL: null });
    expect(saved.status).toBe(200);
    expect(saved.body.changed.map((c: { key: string }) => c.key).sort()).toEqual(['GITHUB_TOKEN_1', 'SMTP_HOST']);
    expect(saved.body.unchanged).toEqual(['ALERT_EMAIL']);
    expect(saved.body.settings.map((s: { key: string }) => s.key).sort()).toEqual(['ALERT_EMAIL', 'GITHUB_TOKEN_1', 'SMTP_HOST']);
    expect(saved.body.settings.find((s: { key: string }) => s.key === 'SMTP_HOST').stored.value).toBe('smtp.internal');
    expect(JSON.stringify(saved.body)).not.toContain('ghp_writeonlytoken');

    const cleared = await request(a).patch('/api/v1/admin/settings').set(auth).send({ SMTP_HOST: null });
    expect(cleared.body.settings[0].stored).toBeNull();
    expect(cleared.body.changed).toEqual([{ key: 'SMTP_HOST', apply: 'restart', secret: false }]);

    const history = await request(a).get('/api/v1/admin/settings/history?key=SMTP_HOST&limit=5').set(auth);
    expect(history.body.map((h: { action: string }) => h.action)).toEqual(['reset', 'set']);
    const all = await request(a).get('/api/v1/admin/settings/history').set(auth);
    expect(JSON.stringify(all.body)).not.toContain('ghp_writeonlytoken');
  });

  it('PATCH returns 422 with typed per-key errors and writes nothing', async () => {
    const res = await request(await app()).patch('/api/v1/admin/settings').set(auth).send({ SMTP_PORT: 'abc', SETTINGS_MASTER_KEY: 'x', NOPE: '1', SMTP_HOST: 'fine.example' });
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([
      { key: 'SMTP_PORT', code: 'invalid_value', message: expect.any(String) },
      { key: 'SETTINGS_MASTER_KEY', code: 'env_only', message: expect.any(String) },
      { key: 'NOPE', code: 'unknown_key', message: expect.any(String) },
    ]);
    expect(db.overrides.size).toBe(0);
  });

  it('PATCH rejects a non-object body with 400', async () => {
    const res = await request(await app()).patch('/api/v1/admin/settings').set(auth).send([1, 2]);
    expect(res.status).toBe(400);
  });

  it('the deprecated /admin/config pair stays truthful: masked secrets, 422 for keys that do nothing', async () => {
    const a = await app();
    const read = await request(a).get('/api/v1/admin/config').set(auth);
    expect(read.status).toBe(200);
    expect(read.headers.deprecation).toBe('true');
    expect(read.body.map((r: { key: string }) => r.key)).not.toContain('SCAN_GITHUB');
    expect(read.body.every((r: { key: string }) => SETTINGS.some((s) => s.key === r.key))).toBe(true);

    const rejected = await request(a).patch('/api/v1/admin/config').set(auth).send({ SCAN_GITHUB: 'false' });
    expect(rejected.status).toBe(422);
    expect(rejected.body.errors[0]).toMatchObject({ key: 'SCAN_GITHUB', code: 'unknown_key' });

    const masked = await request(a).patch('/api/v1/admin/config').set(auth).send({ OPENAI_API_KEY: '••••••••' });
    expect(masked.body).toEqual({ ok: true, updated: [], skipped: ['OPENAI_API_KEY'] });

    const ok = await request(a).patch('/api/v1/admin/config').set(auth).send({ SMTP_HOST: 'smtp.internal' });
    expect(ok.body).toMatchObject({ ok: true, updated: ['SMTP_HOST'] });
  });
});

describe('registry invariants', () => {
  const root = path.join(__dirname, '..');
  function sources(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === '__tests__' ? [] : sources(p);
      return e.name.endsWith('.ts') ? [p] : [];
    });
  }

  /** How running code names a key: getSetting('KEY'), env.KEY, process.env.KEY, or a templated GITHUB_*_${n}. */
  function isRead(text: string, key: string): boolean {
    if (text.includes(`'${key}'`) || text.includes(`env.${key}`)) return true;
    const templated = /^(GITHUB_TOKEN|GITHUB_USERNAME)_\d$/.exec(key);
    return templated !== null && text.includes(`${templated[1]}_\${n}`);
  }

  it('every registered key is read by running code outside the registry itself', () => {
    const files = sources(root).filter((f) => !f.endsWith(path.join('config', 'registry.ts')));
    const text = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    const unread = SETTINGS.filter((s) => !isRead(text, s.key)).map((s) => s.key);
    expect(unread, `registered keys with no reader: ${unread.join(', ')}`).toEqual([]);
    expect(isRead(text, 'ENABLE_SCHEDULER')).toBe(false);
  });

  it('no retired key survives in the registry', () => {
    const keys = new Set(SETTINGS.map((s) => s.key));
    for (const dead of ['SCAN_GITHUB', 'SCAN_HACKERNEWS', 'SCAN_REDDIT', 'SCAN_ARXIV', 'GITHUB_SCAN_FREQUENCY', 'HACKERNEWS_SCAN_FREQUENCY', 'REDDIT_SCAN_FREQUENCY', 'ARXIV_SCAN_FREQUENCY', 'ENABLE_SCHEDULER', 'ENABLE_AUTO_ANALYSIS', 'INNOVATION_CYCLE_MINUTES', 'LLM_DEFAULT_MODEL', 'LLM_CREATIVE_MODEL', 'CORS_ORIGIN']) {
      expect(keys.has(dead), dead).toBe(false);
    }
  });
});

describe('settings migration', () => {
  const require = createRequire(import.meta.url);
  const migration = require('../../migrations/1796300000000_settings-overrides.cjs');
  const capture = (fn: (pgm: { sql: (s: string) => void }) => void) => {
    const out: string[] = [];
    fn({ sql: (s) => out.push(s) });
    return out.join('\n');
  };

  it('retires the config table by rename, never a drop, and creates the three replacement tables', () => {
    const up = capture(migration.up);
    expect(up).toMatch(/ALTER TABLE config RENAME TO config_legacy/);
    expect(up).not.toMatch(/DROP TABLE config\b/);
    for (const t of ['config_overrides', 'config_audit', 'config_runtime']) expect(up).toMatch(new RegExp(`CREATE TABLE ${t}`));
    expect(up).toMatch(/CHECK \(\(value IS NULL\) <> \(enc IS NULL\)\)/);
    expect(up).toMatch(/NOT secret OR \(old_value IS NULL AND new_value IS NULL\)/);
  });

  it('down restores the original table name', () => {
    expect(capture(migration.down)).toMatch(/ALTER TABLE config_legacy RENAME TO config/);
  });
});
