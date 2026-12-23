import logger from '../logger.js';
import { getDefinition, isWritable, SETTINGS } from './registry.js';
import { SecretBox, SecretBoxError, SealedSecret } from './secretBox.js';

/**
 * Process-local view of the effective settings (DEC-20261223-007).
 *
 * Resolution order for every key: database, then the process environment, then
 * the registry default. Readers call getSetting() at the point of use. A
 * `restart` key keeps the value its process started with; a `live` key follows
 * the database on every refresh.
 *
 * Fail closed: a stored secret that cannot be decrypted (no master key, an
 * unknown key version, a failed authentication tag) aborts startup with a
 * SettingsStartupError. It is never replaced by the environment value or an
 * empty string.
 */

export type SettingSource = 'database' | 'environment' | 'default' | 'unset';

export interface DbReader {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface StoredOverride {
  key: string;
  /** Plain value, or null for a secret. */
  value: string | null;
  secret: boolean;
  enc: SealedSecret | null;
  updatedAt: Date;
}

export class SettingsStartupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingsStartupError';
  }
}

interface AppliedEntry {
  value: string;
  updatedAt: string;
}

const applied = new Map<string, AppliedEntry>();
let startedAt = new Date();

export function resolveSetting(key: string): { value: string | undefined; source: SettingSource } {
  const db = applied.get(key);
  if (db !== undefined) return { value: db.value, source: 'database' };
  const fromEnv = process.env[key];
  if (fromEnv !== undefined && fromEnv !== '') return { value: fromEnv, source: 'environment' };
  const def = getDefinition(key);
  if (def?.default !== undefined) return { value: def.default, source: 'default' };
  return { value: undefined, source: 'unset' };
}

export function getSetting(key: string): string | undefined {
  return resolveSetting(key).value;
}

export function getIntSetting(key: string, fallback: number): number {
  const parsed = Number.parseInt(getSetting(key) ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Raw stored rows for writable registry keys. Rows for keys no longer in the registry are ignored. */
export async function readStoredOverrides(db: DbReader): Promise<Map<string, StoredOverride>> {
  const result = await db.query('SELECT key, value, enc, updated_at FROM config_overrides');
  const out = new Map<string, StoredOverride>();
  for (const row of result.rows) {
    const def = getDefinition(String(row.key));
    if (!def || !isWritable(def)) continue;
    const enc = (row.enc as SealedSecret | null) ?? null;
    out.set(def.key, {
      key: def.key,
      value: row.value === null || row.value === undefined ? null : String(row.value),
      secret: enc !== null,
      enc,
      updatedAt: new Date(row.updated_at as Date),
    });
  }
  return out;
}

function decrypt(row: StoredOverride, box: SecretBox | null): string {
  if (!row.enc) return row.value ?? '';
  if (!box) {
    throw new SettingsStartupError(`stored secret ${row.key} cannot be read: SETTINGS_MASTER_KEY is not set. Restore the master key; refusing to fall back to the environment value.`);
  }
  try {
    return box.open(row.key, row.enc);
  } catch (error) {
    const reason = error instanceof SecretBoxError ? `${error.code}: ${error.message}` : String(error);
    throw new SettingsStartupError(`stored secret ${row.key} cannot be read (${reason}). Refusing to start rather than run on a different value.`);
  }
}

/** Applies every stored override at process start. Throws SettingsStartupError on any secret that cannot be opened. */
export async function loadSettings(db: DbReader, box: SecretBox | null = SecretBox.fromEnv()): Promise<void> {
  const stored = await readStoredOverrides(db);
  const next = new Map<string, AppliedEntry>();
  for (const row of stored.values()) next.set(row.key, { value: decrypt(row, box), updatedAt: row.updatedAt.toISOString() });
  applied.clear();
  for (const [key, entry] of next) applied.set(key, entry);
  startedAt = new Date();
  logger.info(`[SETTINGS] loaded ${stored.size} database setting(s); encryption ${box ? `key version ${box.activeVersion}` : 'not configured'}`);
}

/** Re-reads the database and updates only `live` keys. Restart keys wait for a restart. */
export async function refreshLiveSettings(db: DbReader): Promise<void> {
  const stored = await readStoredOverrides(db);
  for (const def of SETTINGS) {
    if (def.apply !== 'live') continue;
    const row = stored.get(def.key);
    if (!row) applied.delete(def.key);
    else if (row.value !== null) applied.set(def.key, { value: row.value, updatedAt: row.updatedAt.toISOString() });
  }
}

export interface RuntimeEntry {
  /** Plain value, null for secrets. */
  value: string | null;
  set: boolean;
  source: SettingSource;
  /** updatedAt of the database row this process applied, null when it is not running on one. */
  appliedUpdatedAt: string | null;
}

/** What this process is running, per key. Secrets are reported as set or unset only. */
export function snapshotApplied(): Record<string, RuntimeEntry> {
  const out: Record<string, RuntimeEntry> = {};
  for (const def of SETTINGS) {
    const { value, source } = resolveSetting(def.key);
    out[def.key] = {
      value: def.secret ? null : value ?? null,
      set: value !== undefined && value !== '',
      source,
      appliedUpdatedAt: applied.get(def.key)?.updatedAt ?? null,
    };
  }
  return out;
}

export function processStartedAt(): Date {
  return startedAt;
}

/** Test hook: forget every applied value. */
export function resetSettingsForTests(): void {
  applied.clear();
  startedAt = new Date();
}

export const SECRET_MASK = '••••••••';
