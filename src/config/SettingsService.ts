import type { SettingDefinition } from './registry.js';
import { getDefinition, isWritable, readOnlyReason, SETTINGS, validateValue } from './registry.js';
import { readStoredOverrides, snapshotApplied, processStartedAt, RuntimeEntry, SettingSource } from './settings.js';
import { SecretBox } from './secretBox.js';

interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
}
interface TxDb extends Db {
  connect?: () => Promise<{ query: Db['query']; release: () => void }>;
}

export type SettingErrorCode = 'unknown_key' | 'env_only' | 'invalid_value' | 'master_key_missing';
export interface SettingError {
  key: string;
  code: SettingErrorCode;
  message: string;
}

/** The request was understood and refused; nothing was written. */
export class SettingsRejectedError extends Error {
  constructor(public readonly errors: SettingError[]) {
    super(`settings rejected: ${errors.map((e) => `${e.key} (${e.code})`).join(', ')}`);
  }
}

export interface ProcessRuntime extends RuntimeEntry {
  /** The database holds a different value (or none) than this process applied; a restart picks it up. */
  pendingRestart: boolean;
  reportedAt: string;
}

export interface EffectiveSetting {
  key: string;
  group: string;
  /** Short user-facing name. */
  label: string;
  /** Help text. */
  description: string;
  /** Processes whose code reads this key. */
  readBy: readonly string[];
  type: SettingDefinition['type'];
  options?: readonly string[];
  min?: number;
  max?: number;
  secret: boolean;
  apply: SettingDefinition['apply'];
  writable: boolean;
  /** Plain-words reason the key cannot be edited, null when it can. */
  readOnlyReason: string | null;
  /** Where the console edits this key: the database, or only the environment. */
  controlledBy: 'database' | 'environment';
  default: string | null;
  /**
   * What the API process is running now and where that came from. A secret's value
   * is never included, only isSet. Per-process truth is in `runtime`; `stored` may
   * differ from `effective` while a restart is pending.
   */
  effective: { value: string | null; isSet: boolean; source: SettingSource; updatedAt: string | null };
  /** The database row, if any. A secret's value is never included, only that it is set. */
  stored: { value?: string; updatedAt: string } | null;
  /** What each reporting process is actually running, and where that value came from. */
  runtime: Record<string, ProcessRuntime>;
}

export interface SettingsView {
  generatedAt: string;
  encryption: { configured: boolean; activeKeyVersion: number | null; keyVersionsInUse: number[] };
  processes: Record<string, { startedAt: string; reportedAt: string }>;
  settings: EffectiveSetting[];
}

export interface HistoryEntry {
  id: number;
  key: string;
  action: 'set' | 'reset';
  secret: boolean;
  oldValue: string | null;
  newValue: string | null;
  changedAt: string;
  actor: string;
}

export interface UpdateResult {
  changed: Array<{ key: string; apply: SettingDefinition['apply']; secret: boolean }>;
  unchanged: string[];
  /** New state of every key in the request, changed or not, in request order. */
  settings?: EffectiveSetting[];
}

/**
 * Reads and writes database-authoritative settings. Reads join the stored rows
 * with the runtime snapshot each process publishes, so the console shows what
 * the system is running and where each value came from. Writes accept only
 * writable registry keys, validate every value, apply all-or-nothing, encrypt
 * secrets before they reach the database, and append an audit row per change.
 */
export class SettingsService {
  constructor(
    private readonly db: TxDb,
    private readonly box: SecretBox | null = SecretBox.fromEnv(),
  ) {}

  async view(): Promise<SettingsView> {
    const [stored, runtimeRows] = await Promise.all([
      readStoredOverrides(this.db),
      this.db.query('SELECT process, applied, started_at, updated_at FROM config_runtime ORDER BY process'),
    ]);

    const processes: SettingsView['processes'] = {};
    const snapshots = new Map<string, { applied: Record<string, RuntimeEntry>; reportedAt: string }>();
    for (const row of runtimeRows.rows) {
      const name = String(row.process);
      const reportedAt = new Date(row.updated_at as Date).toISOString();
      processes[name] = { startedAt: new Date(row.started_at as Date).toISOString(), reportedAt };
      snapshots.set(name, { applied: row.applied as Record<string, RuntimeEntry>, reportedAt });
    }

    const own = snapshotApplied();
    const settings = SETTINGS.map((def): EffectiveSetting => {
      const row = stored.get(def.key);
      const storedIso = row ? row.updatedAt.toISOString() : null;
      const runtime: Record<string, ProcessRuntime> = {};
      for (const [name, snap] of snapshots) {
        const entry = snap.applied[def.key];
        if (!entry) continue;
        runtime[name] = { ...entry, pendingRestart: entry.appliedUpdatedAt !== storedIso, reportedAt: snap.reportedAt };
      }
      return {
        key: def.key,
        group: def.group,
        label: def.label,
        description: def.description,
        readBy: def.readBy,
        type: def.type,
        ...(def.options ? { options: def.options } : {}),
        ...(def.min !== undefined ? { min: def.min } : {}),
        ...(def.max !== undefined ? { max: def.max } : {}),
        secret: def.secret,
        apply: def.apply,
        writable: isWritable(def),
        readOnlyReason: readOnlyReason(def),
        controlledBy: isWritable(def) ? 'database' : 'environment',
        default: def.secret ? null : def.default ?? null,
        effective: {
          value: def.secret ? null : own[def.key].value,
          isSet: own[def.key].set,
          source: own[def.key].source,
          updatedAt: own[def.key].appliedUpdatedAt,
        },
        stored: row ? { ...(row.secret || row.value === null ? {} : { value: row.value }), updatedAt: storedIso! } : null,
        runtime,
      };
    });

    const versions = new Set<number>();
    for (const row of stored.values()) if (row.enc) versions.add(row.enc.kv);
    return {
      generatedAt: new Date().toISOString(),
      encryption: { configured: this.box !== null, activeKeyVersion: this.box?.activeVersion ?? null, keyVersionsInUse: [...versions].sort((a, b) => a - b) },
      processes,
      settings,
    };
  }

  /**
   * Applies { KEY: value | null }. null removes the stored value so the key
   * falls back to the environment, then the default. Rejects the whole request,
   * writing nothing, if any key is unknown, environment-only or invalid, or if
   * a secret is written while no master key is configured.
   */
  async update(changes: Record<string, unknown>, actor = 'admin'): Promise<UpdateResult> {
    const errors: SettingError[] = [];
    const planned: Array<{ def: SettingDefinition; value: string | null }> = [];

    for (const [key, raw] of Object.entries(changes)) {
      const def = getDefinition(key);
      if (!def) {
        errors.push({ key, code: 'unknown_key', message: 'not a registered setting' });
        continue;
      }
      if (!isWritable(def)) {
        errors.push({ key, code: 'env_only', message: 'controlled by the environment and cannot be changed through the API' });
        continue;
      }
      if (raw === null) {
        planned.push({ def, value: null });
        continue;
      }
      const checked = validateValue(def, raw);
      if (!checked.ok) {
        errors.push({ key, code: 'invalid_value', message: checked.message });
        continue;
      }
      if (def.secret && !this.box) {
        errors.push({ key, code: 'master_key_missing', message: 'SETTINGS_MASTER_KEY is not configured, so secrets cannot be stored. Set it in the environment and restart the API.' });
        continue;
      }
      planned.push({ def, value: checked.value });
    }
    if (errors.length > 0) throw new SettingsRejectedError(errors);

    const stored = await readStoredOverrides(this.db);
    const result: UpdateResult = { changed: [], unchanged: [] };

    const client = this.db.connect ? await this.db.connect() : null;
    const q = client ? client.query.bind(client) : this.db.query.bind(this.db);
    try {
      await q('BEGIN');
      for (const { def, value } of planned) {
        const before = stored.get(def.key);
        if (value === null) {
          if (!before) {
            result.unchanged.push(def.key);
            continue;
          }
          await q('DELETE FROM config_overrides WHERE key = $1', [def.key]);
          await q('INSERT INTO config_audit (key, action, secret, old_value, new_value, actor) VALUES ($1, $2, $3, $4, NULL, $5)', [def.key, 'reset', def.secret, def.secret ? null : before.value, actor]);
        } else if (!def.secret && before?.value === value) {
          result.unchanged.push(def.key);
          continue;
        } else {
          // A secret is always re-sealed: a fresh salt and nonce, under the active key version.
          const enc = def.secret ? JSON.stringify(this.box!.seal(def.key, value)) : null;
          await q(
            `INSERT INTO config_overrides (key, value, enc, updated_at) VALUES ($1, $2, $3::jsonb, NOW())
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, enc = EXCLUDED.enc, updated_at = NOW()`,
            [def.key, def.secret ? null : value, enc],
          );
          await q('INSERT INTO config_audit (key, action, secret, old_value, new_value, actor) VALUES ($1, $2, $3, $4, $5, $6)', [
            def.key,
            'set',
            def.secret,
            def.secret ? null : before?.value ?? null,
            def.secret ? null : value,
            actor,
          ]);
        }
        result.changed.push({ key: def.key, apply: def.apply, secret: def.secret });
      }
      await q('COMMIT');
    } catch (error) {
      await q('ROLLBACK');
      throw error;
    } finally {
      client?.release();
    }
    const touched = new Set(planned.map((p) => p.def.key));
    result.settings = (await this.view()).settings.filter((s) => touched.has(s.key));
    return result;
  }

  async history(key: string | undefined, limit: number): Promise<HistoryEntry[]> {
    const capped = Math.min(Math.max(limit, 1), 500);
    const columns = 'id, key, action, secret, old_value, new_value, changed_at, actor';
    const result = key
      ? await this.db.query(`SELECT ${columns} FROM config_audit WHERE key = $1 ORDER BY id DESC LIMIT $2`, [key, capped])
      : await this.db.query(`SELECT ${columns} FROM config_audit ORDER BY id DESC LIMIT $1`, [capped]);
    return result.rows.map((r) => ({
      id: Number(r.id),
      key: String(r.key),
      action: r.action as 'set' | 'reset',
      secret: Boolean(r.secret),
      oldValue: r.old_value === null ? null : String(r.old_value),
      newValue: r.new_value === null ? null : String(r.new_value),
      changedAt: new Date(r.changed_at as Date).toISOString(),
      actor: String(r.actor),
    }));
  }
}

/** Publishes what this process is running so the console can show it. Secrets are reported as set or unset only. */
export async function publishRuntime(db: Db, processName: string): Promise<void> {
  await db.query(
    `INSERT INTO config_runtime (process, applied, started_at, updated_at) VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (process) DO UPDATE SET applied = EXCLUDED.applied, started_at = EXCLUDED.started_at, updated_at = NOW()`,
    [processName, JSON.stringify(snapshotApplied()), processStartedAt()],
  );
}
