import { vi } from 'vitest';

/** In-memory stand-in for the three settings tables, driven by the exact SQL the service issues. */
export function createFakeSettingsDb() {
  const overrides = new Map<string, { value: string | null; enc: unknown; updated_at: Date }>();
  const audit: Array<Record<string, unknown>> = [];
  const runtime = new Map<string, { applied: unknown; started_at: Date; updated_at: Date }>();
  const log: Array<{ sql: string; params: unknown[] }> = [];
  let clock = Date.parse('2026-12-23T05:00:00.000Z');

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    log.push({ sql, params });
    const text = sql.replace(/\s+/g, ' ').trim();
    if (text.startsWith('SELECT key, value, enc, updated_at FROM config_overrides')) {
      return { rows: [...overrides].map(([key, v]) => ({ key, ...v })) };
    }
    if (text.startsWith('SELECT process, applied, started_at, updated_at FROM config_runtime')) {
      return { rows: [...runtime].map(([process, v]) => ({ process, ...v })) };
    }
    if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
    if (text.startsWith('DELETE FROM config_overrides')) {
      overrides.delete(params[0] as string);
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO config_overrides')) {
      clock += 1000;
      overrides.set(params[0] as string, {
        value: params[1] as string | null,
        enc: params[2] === null ? null : JSON.parse(params[2] as string),
        updated_at: new Date(clock),
      });
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO config_audit')) {
      const secret = params[2] as boolean;
      audit.push({
        id: audit.length + 1,
        key: params[0],
        action: params[1],
        secret,
        old_value: params[3] ?? null,
        new_value: text.includes('NULL, $5') ? null : params[4] ?? null,
        actor: text.includes('NULL, $5') ? params[4] : params[5],
        changed_at: new Date(clock),
      });
      return { rows: [] };
    }
    if (text.startsWith('INSERT INTO config_runtime')) {
      runtime.set(params[0] as string, { applied: JSON.parse(params[1] as string), started_at: params[2] as Date, updated_at: new Date(clock) });
      return { rows: [] };
    }
    if (text.includes('FROM config_audit')) {
      const rows = [...audit].reverse();
      const filtered = text.includes('WHERE key = $1') ? rows.filter((r) => r.key === params[0]) : rows;
      return { rows: filtered };
    }
    throw new Error(`fake settings db: unexpected SQL: ${text}`);
  });

  return { query, overrides, audit, runtime, log };
}
