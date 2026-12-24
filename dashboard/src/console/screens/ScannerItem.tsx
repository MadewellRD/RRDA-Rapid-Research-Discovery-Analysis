import { useEffect, useState } from 'react';
import { ScannerApi, ScannerDetail, ScannerKindInfo, ScannerSummary, TestResult } from '../../scanners/api';
import { SchemaForm } from '../../scanners/SchemaForm';
import { failureOf, healthWords, lastRunWords, scheduleWords } from '../scanners/logic';
import { Failure, ScheduleField, TestOutcome } from './ScannerParts';

type Busy = '' | 'toggle' | 'schedule' | 'test' | 'delete' | 'config';

type ItemProps = {
  scanner: ScannerSummary;
  kind: ScannerKindInfo | undefined;
  api: ScannerApi;
  now: number;
  onChanged: () => void;
};

/** One configured scanner: how it is doing, and every change the API allows. */
export function ScannerItem({ scanner, kind, api, now, onChanged }: ItemProps) {
  const [busy, setBusy] = useState<Busy>('');
  const [failure, setFailure] = useState<{ text: string; lines: string[] } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [test, setTest] = useState<TestResult | null>(null);
  const [scheduleDraft, setScheduleDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState<ScannerDetail | null>(null);
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => setScheduleDraft(null), [scanner.schedule]);

  const run = async (what: Busy, fn: () => Promise<void>, fallback: string) => {
    setBusy(what);
    setFailure(null);
    setSaved(null);
    try {
      await fn();
    } catch (cause) {
      setFailure(failureOf(cause, fallback));
      setConfirmDelete(false);
    } finally {
      setBusy('');
    }
  };

  const health = healthWords(scanner.health, now);
  const lastRun = lastRunWords(scanner, now);
  const idle = busy === '';

  return (
    <li className="sc-row" data-testid={`scanner-${scanner.id}`}>
      <div className="set-head">
        <h3 className="set-label">{scanner.name}</h3>
        <code className="set-key">{scanner.id}</code>
        <span className="quiet">{scanner.kind === scanner.type ? scanner.kind : `${scanner.kind}, ${scanner.type}`}{scanner.builtIn ? ', built in' : ''}</span>
      </div>

      <p className={scanner.enabled ? 'sc-state' : 'sc-state off'}>
        {scanner.enabled ? 'Enabled' : 'Disabled. The scheduler skips it.'}
      </p>
      <p className={health.failing ? 'fail-text' : 'quiet'}>{health.text}</p>
      <p className={lastRun.failing ? 'fail-text' : 'quiet'}>{lastRun.text}</p>

      {scheduleDraft === null ? (
        <p className="quiet">
          Runs {scheduleWords(scanner.schedule)}.{' '}
          <button type="button" className="link quiet" disabled={!idle} onClick={() => setScheduleDraft(scanner.schedule)}>Change schedule</button>
        </p>
      ) : (
        <form
          className="actions sc-form"
          onSubmit={(e) => {
            e.preventDefault();
            void run('schedule', async () => {
              await api.update(scanner.id, { schedule: scheduleDraft.trim() });
              setSaved('Schedule saved. The scheduler picks it up within 60 seconds.');
              onChanged();
            }, 'Could not save the schedule');
          }}
        >
          <ScheduleField value={scheduleDraft} onChange={setScheduleDraft} />
          <div className="inline">
            <button type="submit" className="link" disabled={!idle || scheduleDraft.trim() === '' || scheduleDraft.trim() === scanner.schedule}>{busy === 'schedule' ? 'Saving' : 'Save schedule'}</button>
            <button type="button" className="link quiet" disabled={!idle} onClick={() => setScheduleDraft(null)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="inline set-actions">
        <button
          type="button"
          className="link"
          disabled={!idle}
          onClick={() =>
            void run('toggle', async () => {
              await api.update(scanner.id, { enabled: !scanner.enabled });
              setSaved(scanner.enabled ? 'Disabled. The scheduler stops it within 60 seconds.' : 'Enabled. The scheduler starts it within 60 seconds.');
              onChanged();
            }, 'Could not change the scanner')
          }
        >
          {busy === 'toggle' ? 'Saving' : scanner.enabled ? 'Disable' : 'Enable'}
        </button>
        <button
          type="button"
          className="link"
          disabled={!idle}
          onClick={() => void run('test', async () => setTest(await api.testSaved(scanner.id)), 'The test could not run')}
        >
          {busy === 'test' ? 'Testing' : 'Test now'}
        </button>
        <button
          type="button"
          className="link"
          disabled={!idle || !kind}
          onClick={() =>
            editing
              ? setEditing(null)
              : void run('config', async () => {
                  const detail = await api.get(scanner.id);
                  setEditing(detail);
                  setDraft(detail.config);
                }, 'Could not load the configuration')
          }
        >
          {editing ? 'Close configuration' : 'Edit configuration'}
        </button>
        {scanner.builtIn ? null : confirmDelete ? (
          <>
            <button
              type="button"
              className="link danger"
              disabled={!idle}
              onClick={() => void run('delete', async () => { await api.remove(scanner.id); onChanged(); }, 'Could not delete the scanner')}
            >
              {busy === 'delete' ? 'Deleting' : `Delete ${scanner.name} for good`}
            </button>
            <button type="button" className="link quiet" disabled={!idle} onClick={() => setConfirmDelete(false)}>Keep it</button>
          </>
        ) : (
          <button type="button" className="link quiet" disabled={!idle} onClick={() => setConfirmDelete(true)}>Delete</button>
        )}
      </div>
      {scanner.builtIn ? <p className="quiet">A built-in scanner cannot be deleted. Disable it instead.</p> : null}
      {confirmDelete ? <p className="quiet">Deleting removes its configuration. Discoveries it already stored stay.</p> : null}
      {!kind ? <p className="quiet">This build has no definition for the kind "{scanner.kind}", so its configuration cannot be edited here.</p> : null}

      {saved ? <p className="quiet" role="status">{saved}</p> : null}
      {failure ? <Failure {...failure} /> : null}
      {test ? <TestOutcome result={test} /> : null}

      {editing && kind ? (
        <div className="sc-config">
          {editing.lastRunError ? <p className="fail-text">Last error: {editing.lastRunError}</p> : null}
          <p className="quiet">A masked value keeps its stored secret when saved unchanged.</p>
          <SchemaForm schema={kind.configSchema} value={draft} onChange={setDraft} />
          <div className="inline">
            <button
              type="button"
              className="link"
              disabled={!idle}
              onClick={() =>
                void run('config', async () => {
                  await api.update(scanner.id, { config: draft });
                  setEditing(null);
                  setSaved('Configuration saved. The scheduler picks it up within 60 seconds.');
                  onChanged();
                }, 'Could not save the configuration')
              }
            >
              {busy === 'config' ? 'Saving' : 'Save configuration'}
            </button>
            <button type="button" className="link quiet" disabled={!idle} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
