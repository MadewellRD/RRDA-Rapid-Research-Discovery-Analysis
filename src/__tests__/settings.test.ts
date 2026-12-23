import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { SecretBox } from '../config/secretBox.js';
import { SETTINGS, getDefinition, validateValue } from '../config/registry.js';
import { SettingsRejectedError, SettingsService, publishRuntime } from '../config/SettingsService.js';
import { getSetting, loadSettings, refreshLiveSettings, resetSettingsForTests, resolveSetting, SettingsStartupError } from '../config/settings.js';
import { createFakeSettingsDb } from './settingsFakeDb.js';

const masterKey = randomBytes(32);
const box = () => new SecretBox(new Map([[1, masterKey]]), 1);

beforeEach(() => resetSettingsForTests());
afterEach(() => {
  vi.unstubAllEnvs();
  resetSettingsForTests();
});

describe('registry validation', () => {
  it('validates by type and rejects bad values with a reason', () => {
    expect(validateValue(getDefinition('LLM_PROVIDER')!, 'bitnet')).toEqual({ ok: true, value: 'bitnet' });
    expect(validateValue(getDefinition('LLM_PROVIDER')!, 'gemini')).toMatchObject({ ok: false });
    expect(validateValue(getDefinition('SMTP_PORT')!, '0')).toMatchObject({ ok: false });
    expect(validateValue(getDefinition('SMTP_PORT')!, '587')).toEqual({ ok: true, value: '587' });
    expect(validateValue(getDefinition('BITNET_BASE_URL')!, 'ftp://x')).toMatchObject({ ok: false });
    expect(validateValue(getDefinition('ALERT_EMAIL')!, 'not-an-email')).toMatchObject({ ok: false });
    expect(validateValue(getDefinition('ALERT_EMAIL')!, '')).toMatchObject({ ok: false });
    expect(validateValue(getDefinition('ALERT_EMAIL')!, 42)).toMatchObject({ ok: false });
  });

  it('every environment-only key is non-writable and every secret is registered as secret', () => {
    expect(SETTINGS.filter((s) => s.apply === 'env-only').map((s) => s.key).sort()).toEqual(['API_KEY', 'CORS_ORIGINS', 'ENABLE_SCHEDULER', 'SETTINGS_MASTER_KEY']);
    for (const key of ['OPENAI_API_KEY', 'SMTP_PASSWORD', 'SLACK_WEBHOOK_URL', 'GITHUB_TOKEN_1', 'GITHUB_TOKEN_2', 'SETTINGS_MASTER_KEY', 'API_KEY']) {
      expect(getDefinition(key)!.secret).toBe(true);
    }
  });
});

describe('resolution order and loading', () => {
  it('prefers the database, then the environment, then the default', async () => {
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    vi.stubEnv('BITNET_MODEL', '');
    expect(resolveSetting('LLM_PROVIDER')).toEqual({ value: 'bitnet', source: 'environment' });
    expect(resolveSetting('BITNET_MODEL')).toEqual({ value: 'bitnet-b1.58-2B-4T', source: 'default' });
    expect(resolveSetting('GITHUB_TOKEN_1').source).toBe('unset');

    const db = createFakeSettingsDb();
    await new SettingsService(db, box()).update({ LLM_PROVIDER: 'openai' });
    await loadSettings(db, box());
    expect(resolveSetting('LLM_PROVIDER')).toEqual({ value: 'openai', source: 'database' });
  });

  it('decrypts stored secrets at load', async () => {
    const db = createFakeSettingsDb();
    await new SettingsService(db, box()).update({ OPENAI_API_KEY: 'sk-live-abc' });
    await loadSettings(db, box());
    expect(getSetting('OPENAI_API_KEY')).toBe('sk-live-abc');
  });

  it('fails closed with no master key: throws, and does not fall back to the environment value', async () => {
    const db = createFakeSettingsDb();
    await new SettingsService(db, box()).update({ OPENAI_API_KEY: 'sk-live-abc' });
    vi.stubEnv('OPENAI_API_KEY', 'sk-from-env');
    await expect(loadSettings(db, null)).rejects.toThrow(SettingsStartupError);
    await expect(loadSettings(db, null)).rejects.toThrow(/SETTINGS_MASTER_KEY is not set/);
    expect(getSetting('OPENAI_API_KEY')).toBe('sk-from-env');
    // The process does not start (callers exit); nothing was silently substituted into applied state.
    expect(resolveSetting('OPENAI_API_KEY').source).toBe('environment');
  });

  it('fails closed with the wrong key, a tampered ciphertext, or an unknown key version', async () => {
    const db = createFakeSettingsDb();
    await new SettingsService(db, box()).update({ OPENAI_API_KEY: 'sk-live-abc' });

    await expect(loadSettings(db, new SecretBox(new Map([[1, randomBytes(32)]]), 1))).rejects.toThrow(/authentication_failed/);

    const row = db.overrides.get('OPENAI_API_KEY')!;
    const enc = row.enc as { ct: string };
    row.enc = { ...enc, ct: Buffer.from(Buffer.from(enc.ct, 'base64').map((b, i) => (i === 0 ? b ^ 1 : b))).toString('base64') };
    await expect(loadSettings(db, box())).rejects.toThrow(/authentication_failed/);

    row.enc = { ...(enc as object), kv: 9 };
    await expect(loadSettings(db, box())).rejects.toThrow(/unknown_key_version/);
  });

  it('starts without a master key when no secret is stored', async () => {
    const db = createFakeSettingsDb();
    await new SettingsService(db, box()).update({ SMTP_HOST: 'smtp.internal' });
    await expect(loadSettings(db, null)).resolves.toBeUndefined();
    expect(getSetting('SMTP_HOST')).toBe('smtp.internal');
  });

  it('applies live keys on refresh and holds restart keys until the next start', async () => {
    const db = createFakeSettingsDb();
    const service = new SettingsService(db, box());
    await loadSettings(db, box());
    await service.update({ ALERT_EMAIL: 'ops@example.org', SMTP_HOST: 'smtp.internal' });
    await refreshLiveSettings(db);
    expect(getSetting('ALERT_EMAIL')).toBe('ops@example.org');
    expect(getSetting('SMTP_HOST')).toBe('smtp.example.com');
    await service.update({ ALERT_EMAIL: null });
    await refreshLiveSettings(db);
    expect(getSetting('ALERT_EMAIL')).toBe('alerts@example.com');
    await loadSettings(db, box());
    expect(getSetting('SMTP_HOST')).toBe('smtp.internal');
  });
});

describe('SettingsService writes', () => {
  it('rejects unknown, environment-only and invalid keys atomically, writing nothing', async () => {
    const db = createFakeSettingsDb();
    const service = new SettingsService(db, box());
    const attempt = service.update({ SMTP_HOST: 'ok.example', ENABLE_AUTO_ANALYSIS: 'false', CORS_ORIGINS: 'https://x', SETTINGS_MASTER_KEY: 'x', SMTP_PORT: '99999' });
    await expect(attempt).rejects.toBeInstanceOf(SettingsRejectedError);
    const error = (await attempt.catch((e) => e)) as SettingsRejectedError;
    expect(error.errors.map((e) => [e.key, e.code])).toEqual([
      ['ENABLE_AUTO_ANALYSIS', 'unknown_key'],
      ['CORS_ORIGINS', 'env_only'],
      ['SETTINGS_MASTER_KEY', 'env_only'],
      ['SMTP_PORT', 'invalid_value'],
    ]);
    expect(db.overrides.size).toBe(0);
    expect(db.audit).toHaveLength(0);
  });

  it('refuses to store a secret when no master key is configured, and says why', async () => {
    const db = createFakeSettingsDb();
    const error = await new SettingsService(db, null).update({ OPENAI_API_KEY: 'sk-1', SMTP_HOST: 'h.example' }).catch((e) => e);
    expect(error).toBeInstanceOf(SettingsRejectedError);
    expect(error.errors).toEqual([expect.objectContaining({ key: 'OPENAI_API_KEY', code: 'master_key_missing' })]);
    expect(db.overrides.size).toBe(0);
  });

  it('stores a secret only as ciphertext: the plaintext never reaches any query, row or audit entry', async () => {
    const db = createFakeSettingsDb();
    const service = new SettingsService(db, box());
    await service.update({ GITHUB_TOKEN_1: 'ghp_SUPERSECRETTOKENVALUE', SMTP_HOST: 'smtp.internal' });
    const stored = db.overrides.get('GITHUB_TOKEN_1')!;
    expect(stored.value).toBeNull();
    expect(stored.enc).toMatchObject({ v: 1, kv: 1 });
    expect(JSON.stringify([...db.log, ...db.audit, ...db.overrides])).not.toContain('ghp_SUPERSECRETTOKENVALUE');
    expect(db.audit.find((a) => a.key === 'GITHUB_TOKEN_1')).toMatchObject({ secret: true, old_value: null, new_value: null, action: 'set' });
    expect(db.audit.find((a) => a.key === 'SMTP_HOST')).toMatchObject({ secret: false, new_value: 'smtp.internal' });
  });

  it('re-sealing the same secret produces fresh ciphertext, and a reset is audited', async () => {
    const db = createFakeSettingsDb();
    const service = new SettingsService(db, box());
    await service.update({ OPENAI_API_KEY: 'sk-1' });
    const first = JSON.stringify(db.overrides.get('OPENAI_API_KEY')!.enc);
    await service.update({ OPENAI_API_KEY: 'sk-1' });
    expect(JSON.stringify(db.overrides.get('OPENAI_API_KEY')!.enc)).not.toBe(first);
    const result = await service.update({ OPENAI_API_KEY: null, SMTP_USER: null });
    expect(result.changed.map((c) => c.key)).toEqual(['OPENAI_API_KEY']);
    expect(result.unchanged).toEqual(['SMTP_USER']);
    expect(db.overrides.has('OPENAI_API_KEY')).toBe(false);
    expect((await service.history('OPENAI_API_KEY', 10)).map((h) => h.action)).toEqual(['reset', 'set', 'set']);
  });

  it('rolls back and rethrows when a write fails mid-transaction', async () => {
    const db = createFakeSettingsDb();
    const real = db.query.getMockImplementation()!;
    db.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('INSERT INTO config_audit')) throw new Error('disk full');
      return real(sql, params);
    });
    await expect(new SettingsService(db, box()).update({ SMTP_HOST: 'h.example' })).rejects.toThrow('disk full');
    expect(db.log.map((l) => l.sql.trim())).toContain('ROLLBACK');
  });
});

describe('effective view', () => {
  it('shows where each value comes from, what each process runs, and what is pending a restart', async () => {
    const db = createFakeSettingsDb();
    const service = new SettingsService(db, box());
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    vi.stubEnv('SETTINGS_MASTER_KEY', masterKey.toString('base64'));
    await loadSettings(db, box());
    await publishRuntime(db, 'api');

    await service.update({ SMTP_HOST: 'smtp.internal', OPENAI_API_KEY: 'sk-secret-value' });
    const view = await service.view();
    const by = Object.fromEntries(view.settings.map((s) => [s.key, s]));

    expect(view.encryption).toEqual({ configured: true, activeKeyVersion: 1, keyVersionsInUse: [1] });
    expect(view.processes.api).toBeDefined();

    expect(by.LLM_PROVIDER).toMatchObject({ writable: true, controlledBy: 'database', stored: null });
    expect(by.LLM_PROVIDER.runtime.api).toMatchObject({ value: 'bitnet', source: 'environment', pendingRestart: false });

    expect(by.SMTP_HOST.stored?.value).toBe('smtp.internal');
    expect(by.SMTP_HOST.runtime.api).toMatchObject({ source: 'default', pendingRestart: true });

    expect(by.OPENAI_API_KEY.stored).toEqual({ updatedAt: expect.any(String) });
    expect(JSON.stringify(view)).not.toContain('sk-secret-value');
    expect(by.OPENAI_API_KEY.runtime.api.value).toBeNull();

    for (const key of ['SETTINGS_MASTER_KEY', 'API_KEY', 'CORS_ORIGINS']) {
      expect(by[key]).toMatchObject({ writable: false, controlledBy: 'environment' });
    }
    expect(by.SETTINGS_MASTER_KEY.runtime.api).toMatchObject({ value: null, set: true, source: 'environment' });
    expect(JSON.stringify(view)).not.toContain(masterKey.toString('base64'));

    await loadSettings(db, box());
    await publishRuntime(db, 'api');
    const after = Object.fromEntries((await service.view()).settings.map((s) => [s.key, s]));
    expect(after.SMTP_HOST.runtime.api).toMatchObject({ value: 'smtp.internal', source: 'database', pendingRestart: false });
    expect(after.OPENAI_API_KEY.runtime.api).toMatchObject({ set: true, source: 'database', pendingRestart: false });
  });

  it('reports encryption as unconfigured without a master key', async () => {
    const view = await new SettingsService(createFakeSettingsDb(), null).view();
    expect(view.encryption).toEqual({ configured: false, activeKeyVersion: null, keyVersionsInUse: [] });
  });
});
