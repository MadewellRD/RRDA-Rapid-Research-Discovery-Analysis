import { useEffect, useId, useState } from 'react';
import { ApiError, apiGet, apiPatch } from '../api/client';
import { Setting, SettingHistoryEntry, SettingsUpdate } from '../api/types';
import { errorText, writeFailure } from '../app/text';
import { formatAge } from '../app/time';
import { applyWords, currentValue, draftProblem, historyLine, pendingProcesses, rejectionText, rejectionsFrom, SOURCE_WORDS } from '../settings/logic';

type RowProps = {
  setting: Setting;
  apiKey: string;
  /** False while the API cannot encrypt: a secret cannot be saved then. */
  encryptionOn: boolean;
  now: number;
  onSaved: (settings: Setting[]) => void;
};

function Field({ setting, id, draft, onChange }: { setting: Setting; id: string; draft: string; onChange: (v: string) => void }) {
  if (setting.type === 'bool') {
    return (
      <select id={id} className="note-input" value={draft} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose</option>
        <option value="true">On (true)</option>
        <option value="false">Off (false)</option>
      </select>
    );
  }
  if (setting.type === 'enum') {
    return (
      <select id={id} className="note-input" value={draft} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose</option>
        {(setting.options ?? []).map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    );
  }
  return (
    <input
      id={id}
      className="note-input"
      type={setting.secret ? 'password' : setting.type === 'int' ? 'number' : 'text'}
      inputMode={setting.type === 'int' ? 'numeric' : undefined}
      autoComplete="off"
      spellCheck={false}
      min={setting.min}
      max={setting.max}
      value={draft}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function History({ settingKey, apiKey, now }: { settingKey: string; apiKey: string; now: number }) {
  const [rows, setRows] = useState<SettingHistoryEntry[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<SettingHistoryEntry[]>(`/api/v1/admin/settings/history?key=${encodeURIComponent(settingKey)}&limit=10`, { apiKey, signal: controller.signal }).then(
      setRows,
      (cause) => {
        if (!controller.signal.aborted) setFailure(errorText(cause as ApiError));
      }
    );
    return () => controller.abort();
  }, [settingKey, apiKey]);
  if (failure) return <p className="fail-text" role="alert">History could not load. {failure}</p>;
  if (!rows) return <p className="quiet">Loading history.</p>;
  if (rows.length === 0) return <p className="quiet">This setting has never been changed in the console.</p>;
  return (
    <ul className="set-history" aria-label={`History of ${settingKey}`}>
      {rows.map((h) => (
        <li key={h.id}>
          <span>{historyLine(h)}</span>
          <span className="quiet">{formatAge(h.changedAt, now)}, by {h.actor}</span>
        </li>
      ))}
    </ul>
  );
}

/** One setting: what it is now, where that came from, and the ways to change it. */
export function SettingRow({ setting: s, apiKey, encryptionOn, now, onSaved }: RowProps) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const pending = pendingProcesses(s);
  const canWrite = s.writable && apiKey !== '';
  const blockedSecret = s.secret && !encryptionOn;

  const write = async (value: string | null) => {
    setBusy(true);
    setFailure(null);
    try {
      const result = await apiPatch<SettingsUpdate>('/api/v1/admin/settings', { [s.key]: value }, { apiKey });
      onSaved(result.settings);
      setEditing(false);
      setConfirmRemove(false);
      const change = result.changed.find((c) => c.key === s.key);
      setSavedNote(!change ? 'Nothing changed.' : change.apply === 'restart' ? 'Saved. It applies when the process restarts.' : 'Saved. It applies within about 30 seconds.');
    } catch (cause) {
      const mine = rejectionsFrom((cause as ApiError).body).find((r) => r.key === s.key);
      setFailure(mine ? rejectionText(mine) : writeFailure(cause, 'save this setting'));
      setConfirmRemove(false);
    } finally {
      setBusy(false);
    }
  };

  const problem = editing ? draftProblem(s, draft) : null;
  const start = () => {
    setSavedNote(null);
    setFailure(null);
    setDraft(s.secret ? '' : (s.stored?.value ?? s.effective.value ?? ''));
    setEditing(true);
  };

  return (
    <li className="set-row">
      <div className="set-head">
        <h4 className="set-label">{s.label}</h4>
        <code className="set-key">{s.key}</code>
      </div>
      <p className="quiet set-help">{s.description}</p>

      <div className="set-state">
        <span className={s.secret ? 'set-value secret' : 'set-value'}>{currentValue(s)}</span>
        {s.effective.source !== 'unset' ? (
          <span className="quiet">{SOURCE_WORDS[s.effective.source]}{s.effective.updatedAt ? `, ${formatAge(s.effective.updatedAt, now)}` : ''}</span>
        ) : null}
        <span className="quiet">{applyWords(s)}. Used by {s.readBy.join(' and ')}.</span>
      </div>
      {s.default !== null && !s.secret ? <p className="quiet">Default: {s.default}</p> : null}

      {pending.length > 0 ? (
        <p className="set-pending" role="status">
          Saved, but {pending.join(' and ')} {pending.length === 1 ? 'is' : 'are'} still running the old value until {pending.length === 1 ? 'it restarts' : 'they restart'}.
        </p>
      ) : null}
      {savedNote ? <p className="quiet" role="status">{savedNote}</p> : null}

      {!s.writable ? (
        <p className="quiet set-readonly">
          Read only here. {s.readOnlyReason ?? 'This value is controlled outside the console.'}
        </p>
      ) : editing ? (
        <form
          className="actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) void write(draft.trim());
          }}
        >
          <label className="quiet" htmlFor={id}>
            {s.secret ? 'New value. It is encrypted and never shown again.' : 'New value'}
            {s.type === 'int' && s.min !== undefined && s.max !== undefined ? ` (${s.min} to ${s.max})` : ''}
          </label>
          <Field setting={s} id={id} draft={draft} onChange={setDraft} />
          {problem && draft !== '' ? <p className="fail-text" role="alert">{problem}</p> : null}
          <div className="inline">
            <button type="submit" className="link" disabled={busy || problem !== null}>{busy ? 'Saving' : 'Save'}</button>
            <button type="button" className="link quiet" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="inline set-actions">
          <button type="button" className="link" disabled={!canWrite || blockedSecret || busy} onClick={start}>
            {s.secret && s.effective.isSet ? 'Replace' : 'Change'}
          </button>
          {s.stored && !confirmRemove ? (
            <button type="button" className="link quiet" disabled={!canWrite || busy} onClick={() => setConfirmRemove(true)}>Remove saved value</button>
          ) : null}
          {s.stored && confirmRemove ? (
            <>
              <button type="button" className="link danger" disabled={busy} onClick={() => void write(null)}>{busy ? 'Removing' : 'Remove it'}</button>
              <button type="button" className="link quiet" disabled={busy} onClick={() => setConfirmRemove(false)}>Keep it</button>
            </>
          ) : null}
          <button type="button" className="link quiet" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? 'Hide history' : 'History'}
          </button>
        </div>
      )}
      {confirmRemove ? (
        <p className="quiet">
          The setting falls back to the environment, then to the default{s.secret ? '. A removed secret cannot be recovered.' : '.'}
        </p>
      ) : null}
      {s.writable && apiKey === '' ? <p className="quiet">Changing settings needs the admin key. Set it at the top right.</p> : null}
      {blockedSecret && s.writable ? <p className="quiet">Secrets cannot be saved until SETTINGS_MASTER_KEY is configured on the API.</p> : null}
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
      {showHistory ? <History settingKey={s.key} apiKey={apiKey} now={now} /> : null}
    </li>
  );
}
