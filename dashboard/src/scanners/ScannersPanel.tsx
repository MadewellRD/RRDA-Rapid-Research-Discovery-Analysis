import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  describeDetails,
  scannerApi,
  testPassed,
  type ScannerDetail,
  type ScannerKindInfo,
  type ScannerSummary,
  type TestResult,
} from './api';
import { SchemaForm } from './SchemaForm';

/**
 * UPG-04: Scanners tab of the dashboard settings.
 * Lists every configured scanner, adds new ones (dynamic per-kind config form,
 * schedule, mandatory passing test before save), edits inline (enabled toggle,
 * schedule, config), deletes with confirmation (built-ins disable instead),
 * and runs dry-run tests that show sample results.
 */

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,99}$/;

const SCHEDULE_PRESETS: { label: string; cron: string }[] = [
  { label: 'Every 15 minutes', cron: '*/15 * * * *' },
  { label: 'Hourly', cron: '0 * * * *' },
  { label: 'Every 6 hours', cron: '0 */6 * * *' },
  { label: 'Daily (midnight)', cron: '0 0 * * *' },
];

type Notice = { kind: 'error' | 'success'; text: string; lines?: string[] };

function noticeFrom(err: unknown, fallback: string): Notice {
  if (err instanceof ApiError) return { kind: 'error', text: err.message, lines: describeDetails(err.details) };
  return { kind: 'error', text: err instanceof Error ? err.message : fallback };
}

function formatTime(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export function HealthDot({ health }: { health: ScannerSummary['health'] }) {
  const state = health == null ? 'unknown' : health.healthy ? 'ok' : 'err';
  const label = health == null ? 'Health not checked yet' : `${health.healthy ? 'Healthy' : 'Unhealthy'}${health.message ? `: ${health.message}` : ''}`;
  return <span className={`dot ${state === 'unknown' ? 'mid' : state}`} role="img" aria-label={label} title={label} />;
}

export function TestResultView({ result }: { result: TestResult }) {
  const passed = testPassed(result);
  return (
    <div className={`scanner-test ${passed ? 'ok' : 'err'}`} data-testid="test-result">
      <div className="scanner-test-head">
        <HealthDot health={result.health} />
        <strong>{passed ? 'Test passed' : 'Test failed'}</strong>
        <span className="dim">
          {result.totalFound} found in {result.durationMs} ms
        </span>
      </div>
      {result.health.message && <div className="scanner-test-msg">{result.health.message}</div>}
      {result.error && <div className="scanner-test-msg">Scan error: {result.error}</div>}
      {result.sample.length > 0 && (
        <ul className="scanner-sample">
          {result.sample.map((d) => (
            <li key={d.url}>
              <a href={d.url} target="_blank" rel="noreferrer noopener">
                {d.title}
              </a>
              <span className="dim"> · {d.source}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScheduleInput({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <div className="scanner-schedule">
      <input
        id={id}
        className="config-input mono"
        aria-label="Cron schedule"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="*/15 * * * *"
      />
      <select
        className="config-input"
        aria-label="Schedule preset"
        value=""
        onChange={(e) => e.target.value && onChange(e.target.value)}
      >
        <option value="">Presets…</option>
        {SCHEDULE_PRESETS.map((p) => (
          <option key={p.cron} value={p.cron}>
            {p.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ─── Add scanner ──────────────────────────────────────────────────────────────

function AddScannerForm({
  kinds,
  api,
  existingIds,
  onCreated,
  onCancel,
}: {
  kinds: ScannerKindInfo[];
  api: ReturnType<typeof scannerApi>;
  existingIds: Set<string>;
  onCreated: (s: ScannerDetail) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState(() => kinds.find((k) => !k.builtIn)?.kind ?? kinds[0]?.kind ?? '');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [schedule, setSchedule] = useState('0 * * * *');
  const [enabled, setEnabled] = useState(true);
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [test, setTest] = useState<{ key: string; result: TestResult } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const kindInfo = kinds.find((k) => k.kind === kind);
  const testKey = JSON.stringify({ kind, config });
  const testIsCurrent = test !== null && test.key === testKey;
  const idError = id && !ID_PATTERN.test(id) ? 'Lowercase letters, digits, - and _; 2 to 100 chars' : id && existingIds.has(id) ? 'Already in use' : '';
  const canSave = !!id && !idError && !!name.trim() && !!schedule.trim() && testIsCurrent && testPassed(test.result) && !saving;

  const runTest = async () => {
    setTesting(true);
    setNotice(null);
    try {
      const result = await api.testUnsaved(kind, config);
      setTest({ key: testKey, result });
    } catch (err) {
      setTest(null);
      setNotice(noticeFrom(err, 'Test failed'));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setNotice(null);
    try {
      const created = await api.create({ id, kind, name: name.trim(), enabled, schedule: schedule.trim(), config });
      onCreated(created);
    } catch (err) {
      setNotice(noticeFrom(err, 'Save failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card scanner-add" aria-label="Add scanner">
      <div className="card-head">Add scanner</div>
      {notice && (
        <div className={`banner ${notice.kind}`} role="alert">
          {notice.text}
          {notice.lines && notice.lines.length > 0 && (
            <ul className="scanner-issues">
              {notice.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="sf-fields">
        <div className="sf-field">
          <label className="config-label" htmlFor="scanner-kind">Type</label>
          <select
            id="scanner-kind"
            className="config-input"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setConfig({});
              setTest(null);
            }}
          >
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.displayName} ({k.kind})
              </option>
            ))}
          </select>
        </div>
        <div className="sf-field">
          <label className="config-label" htmlFor="scanner-id">
            ID
            {idError && <span className="sf-error">{idError}</span>}
          </label>
          <input id="scanner-id" className="config-input mono" value={id} onChange={(e) => setId(e.target.value.trim())} placeholder="acme-releases" />
        </div>
        <div className="sf-field">
          <label className="config-label" htmlFor="scanner-name">Name</label>
          <input id="scanner-name" className="config-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme releases" />
        </div>
        <div className="sf-field">
          <label className="config-label" htmlFor="scanner-schedule">Schedule (cron)</label>
          <ScheduleInput id="scanner-schedule" value={schedule} onChange={setSchedule} />
        </div>
        <div className="sf-field sf-check">
          <input id="scanner-enabled" type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <label className="config-label" htmlFor="scanner-enabled">Enabled</label>
        </div>
      </div>

      {kindInfo && (
        <div className="scanner-config">
          <div className="card-head">Configuration</div>
          <SchemaForm key={kind} schema={kindInfo.configSchema} value={config} onChange={setConfig} />
        </div>
      )}

      {test && <TestResultView result={test.result} />}
      {test && !testIsCurrent && <div className="banner warn">Configuration changed since the last test. Test again before saving.</div>}

      <div className="config-actions">
        <button type="button" className="btn-ghost" disabled={testing || !kind} onClick={() => void runTest()}>
          <i className="ti ti-flask" aria-hidden="true" />
          {testing ? 'Testing…' : 'Test'}
        </button>
        <button type="button" className="btn-primary" disabled={!canSave} onClick={() => void save()}>
          <i className="ti ti-device-floppy" aria-hidden="true" />
          {saving ? 'Saving…' : 'Save scanner'}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          Cancel
        </button>
        {!canSave && !saving && <span className="dim">A passing test of the current configuration is required to save.</span>}
      </div>
    </div>
  );
}

// ─── Row ──────────────────────────────────────────────────────────────────────

function ScannerRow({
  scanner,
  kinds,
  api,
  onChanged,
  onRemoved,
}: {
  scanner: ScannerSummary;
  kinds: ScannerKindInfo[];
  api: ReturnType<typeof scannerApi>;
  onChanged: (s: ScannerSummary) => void;
  onRemoved: (id: string) => void;
}) {
  const [schedule, setSchedule] = useState(scanner.schedule);
  const [busy, setBusy] = useState<'' | 'toggle' | 'schedule' | 'test' | 'delete' | 'config'>('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editing, setEditing] = useState<ScannerDetail | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});

  useEffect(() => setSchedule(scanner.schedule), [scanner.schedule]);

  const kindInfo = kinds.find((k) => k.kind === scanner.kind);

  const run = async (what: typeof busy, fn: () => Promise<void>) => {
    setBusy(what);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setNotice(noticeFrom(err, 'Request failed'));
    } finally {
      setBusy('');
    }
  };

  const setEnabled = (enabled: boolean) =>
    run('toggle', async () => {
      onChanged(await api.update(scanner.id, { enabled }));
    });

  const saveSchedule = () =>
    run('schedule', async () => {
      onChanged(await api.update(scanner.id, { schedule: schedule.trim() }));
      setNotice({ kind: 'success', text: 'Schedule saved.' });
    });

  const runTest = () =>
    run('test', async () => {
      setTest(await api.testSaved(scanner.id));
    });

  const openEditor = () =>
    run('config', async () => {
      const detail = await api.get(scanner.id);
      setEditing(detail);
      setDraft(detail.config);
    });

  const saveConfig = () =>
    run('config', async () => {
      const updated = await api.update(scanner.id, { config: draft });
      onChanged(updated);
      setEditing(null);
      setNotice({ kind: 'success', text: 'Configuration saved.' });
    });

  const remove = () =>
    run('delete', async () => {
      await api.remove(scanner.id);
      onRemoved(scanner.id);
    });

  const scheduleDirty = schedule.trim() !== scanner.schedule;

  return (
    <li className="scanner-row" data-testid={`scanner-${scanner.id}`}>
      <div className="scanner-row-main">
        <div className="scanner-ident">
          <HealthDot health={scanner.health} />
          <div>
            <strong>{scanner.name}</strong>
            <div className="dim mono">{scanner.id}</div>
          </div>
        </div>
        <div className="scanner-meta">
          <span className="badge source">{scanner.kind}</span>
          <span className="badge subtle">{scanner.type}</span>
          {scanner.builtIn && <span className="badge subtle">built-in</span>}
        </div>
        <label className="scanner-toggle">
          <input
            type="checkbox"
            checked={scanner.enabled}
            disabled={busy !== ''}
            onChange={(e) => void setEnabled(e.target.checked)}
            aria-label={`Enabled ${scanner.name}`}
          />
          <span>{scanner.enabled ? 'Enabled' : 'Disabled'}</span>
        </label>
        <div className="scanner-schedule-cell">
          <ScheduleInput value={schedule} onChange={setSchedule} />
          {scheduleDirty && (
            <button type="button" className="btn-ghost btn-sm" disabled={busy !== ''} onClick={() => void saveSchedule()}>
              Save
            </button>
          )}
        </div>
        <div className="scanner-lastrun">
          <span className="dim">Last run</span>
          <span>{formatTime(scanner.lastRunAt)}</span>
          {scanner.lastRunStatus && <span className={`badge job-${scanner.lastRunStatus === 'success' ? 'ok' : 'err'}`}>{scanner.lastRunStatus}</span>}
        </div>
        <div className="scanner-actions">
          <button type="button" className="btn-ghost btn-sm" disabled={busy !== ''} onClick={() => void runTest()}>
            <i className="ti ti-flask" aria-hidden="true" /> {busy === 'test' ? 'Testing…' : 'Test'}
          </button>
          <button type="button" className="btn-ghost btn-sm" disabled={busy !== '' || !kindInfo} onClick={() => (editing ? setEditing(null) : void openEditor())}>
            <i className="ti ti-adjustments" aria-hidden="true" /> {editing ? 'Close' : 'Edit config'}
          </button>
          {scanner.builtIn ? (
            scanner.enabled && (
              <button type="button" className="btn-ghost btn-sm" disabled={busy !== ''} onClick={() => void setEnabled(false)}>
                <i className="ti ti-player-pause" aria-hidden="true" /> Disable
              </button>
            )
          ) : confirmDelete ? (
            <span className="scanner-confirm" role="group" aria-label="Confirm delete">
              <span>Delete {scanner.name}?</span>
              <button type="button" className="btn-danger btn-sm" disabled={busy !== ''} onClick={() => void remove()}>
                Confirm delete
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="btn-ghost btn-sm" disabled={busy !== ''} onClick={() => setConfirmDelete(true)}>
              <i className="ti ti-trash" aria-hidden="true" /> Delete
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className={`banner ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text}
          {notice.lines && notice.lines.length > 0 && (
            <ul className="scanner-issues">
              {notice.lines.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {test && <TestResultView result={test} />}

      {editing && kindInfo && (
        <div className="scanner-config">
          {editing.lastRunError && <div className="banner warn">Last error: {editing.lastRunError}</div>}
          <p className="dim">Masked values (••••••••) keep their stored secret when saved unchanged.</p>
          <SchemaForm schema={kindInfo.configSchema} value={draft} onChange={setDraft} />
          <div className="config-actions">
            <button type="button" className="btn-primary" disabled={busy !== ''} onClick={() => void saveConfig()}>
              <i className="ti ti-device-floppy" aria-hidden="true" /> {busy === 'config' ? 'Saving…' : 'Save configuration'}
            </button>
            <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

// ─── Panel ────────────────────────────────────────────────────────────────────

export function ScannersPanel({ apiKey }: { apiKey: string }) {
  const api = useMemo(() => scannerApi(apiKey), [apiKey]);
  const [scanners, setScanners] = useState<ScannerSummary[]>([]);
  const [kinds, setKinds] = useState<ScannerKindInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [list, kindList] = await Promise.all([api.list(), api.kinds()]);
      setScanners(list);
      setKinds(kindList);
    } catch (err) {
      setNotice(noticeFrom(err, 'Failed to load scanners'));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const existingIds = useMemo(() => new Set(scanners.map((s) => s.id)), [scanners]);

  return (
    <div className="scanners-panel">
      <div className="config-actions">
        <button type="button" className="btn-primary" disabled={adding || kinds.length === 0} onClick={() => setAdding(true)}>
          <i className="ti ti-plus" aria-hidden="true" /> Add scanner
        </button>
        <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load()}>
          <i className="ti ti-refresh" aria-hidden="true" /> Refresh
        </button>
        <span className="dim">Changes apply to the scheduler within 60 seconds, no restart needed.</span>
      </div>

      {notice && (
        <div className={`banner ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </div>
      )}
      {loading && <div className="banner">Loading scanners…</div>}

      {adding && (
        <AddScannerForm
          kinds={kinds}
          api={api}
          existingIds={existingIds}
          onCancel={() => setAdding(false)}
          onCreated={(created) => {
            setAdding(false);
            setScanners((prev) => [...prev, created]);
            setNotice({ kind: 'success', text: `Scanner ${created.name} created.` });
          }}
        />
      )}

      {!loading && scanners.length === 0 && !notice && <p className="empty">No scanners configured.</p>}
      <ul className="scanner-list">
        {scanners.map((s) => (
          <ScannerRow
            key={s.id}
            scanner={s}
            kinds={kinds}
            api={api}
            onChanged={(u) => setScanners((prev) => prev.map((p) => (p.id === u.id ? { ...p, ...u } : p)))}
            onRemoved={(id) => {
              setScanners((prev) => prev.filter((p) => p.id !== id));
              setNotice({ kind: 'success', text: `Scanner ${id} deleted.` });
            }}
          />
        ))}
      </ul>
    </div>
  );
}
