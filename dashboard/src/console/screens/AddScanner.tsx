import { useState } from 'react';
import { ScannerApi, ScannerDetail, ScannerKindInfo, TestResult, testPassed } from '../../scanners/api';
import { SchemaForm } from '../../scanners/SchemaForm';
import { failureOf, idProblem } from '../scanners/logic';
import { Failure, ScheduleField, TestOutcome } from './ScannerParts';

/** Adds a scanner. A passing test of exactly this configuration is required before it can be saved. */
export function AddScanner({ kinds, api, existingIds, onCreated, onCancel }: {
  kinds: ScannerKindInfo[];
  api: ScannerApi;
  existingIds: ReadonlySet<string>;
  onCreated: (created: ScannerDetail) => void;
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
  const [failure, setFailure] = useState<{ text: string; lines: string[] } | null>(null);

  const kindInfo = kinds.find((k) => k.kind === kind);
  const testKey = JSON.stringify({ kind, config });
  const current = test !== null && test.key === testKey;
  const idError = idProblem(id, existingIds);
  const canSave = id !== '' && !idError && name.trim() !== '' && schedule.trim() !== '' && current && testPassed(test.result) && !saving;

  const runTest = async () => {
    setTesting(true);
    setFailure(null);
    try {
      setTest({ key: testKey, result: await api.testUnsaved(kind, config) });
    } catch (cause) {
      setTest(null);
      setFailure(failureOf(cause, 'The test could not run'));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setFailure(null);
    try {
      onCreated(await api.create({ id, kind, name: name.trim(), enabled, schedule: schedule.trim(), config }));
    } catch (cause) {
      setFailure(failureOf(cause, 'The scanner could not be saved'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="sc-add" aria-label="Add a scanner">
      <h2 className="b-title">Add a scanner</h2>
      <div className="sc-fields">
        <div className="sc-field">
          <label className="quiet" htmlFor="sc-kind">Type</label>
          <select id="sc-kind" className="note-input" value={kind} onChange={(e) => { setKind(e.target.value); setConfig({}); setTest(null); }}>
            {kinds.map((k) => (
              <option key={k.kind} value={k.kind}>{k.displayName} ({k.kind})</option>
            ))}
          </select>
        </div>
        <div className="sc-field">
          <label className="quiet" htmlFor="sc-id">ID</label>
          <input id="sc-id" className="note-input sc-mono" value={id} onChange={(e) => setId(e.target.value.trim())} placeholder="acme-releases" spellCheck={false} />
          {idError ? <p className="fail-text" role="alert">{idError}</p> : null}
        </div>
        <div className="sc-field">
          <label className="quiet" htmlFor="sc-name">Name</label>
          <input id="sc-name" className="note-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme releases" />
        </div>
        <ScheduleField value={schedule} onChange={setSchedule} />
        <label className="sc-check">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Start it enabled</span>
        </label>
      </div>

      {kindInfo ? (
        <div className="sc-config">
          <h3 className="set-label">Configuration</h3>
          <SchemaForm key={kind} schema={kindInfo.configSchema} value={config} onChange={setConfig} />
        </div>
      ) : null}

      {test ? <TestOutcome result={test.result} /> : null}
      {test && !current ? <p className="set-pending" role="status">The configuration changed since the last test. Test again before saving.</p> : null}
      {failure ? <Failure {...failure} /> : null}

      <div className="inline set-actions">
        <button type="button" className="link" disabled={testing || !kind} onClick={() => void runTest()}>{testing ? 'Testing' : 'Test'}</button>
        <button type="button" className="link" disabled={!canSave} onClick={() => void save()}>{saving ? 'Saving' : 'Save scanner'}</button>
        <button type="button" className="link quiet" onClick={onCancel}>Cancel</button>
      </div>
      {!canSave && !saving ? <p className="quiet">Saving needs a passing test of the current configuration. The test fetches from the source and stores nothing.</p> : null}
    </section>
  );
}
