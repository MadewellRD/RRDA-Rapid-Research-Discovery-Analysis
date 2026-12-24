import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../api/client';
import { Setting, SettingsView } from '../api/types';
import { errorText } from '../app/text';
import { formatAge } from '../app/time';
import { usePolling } from '../hooks/usePolling';
import { groupSummary, pendingProcesses, sectionsOf, slotOfGroup } from '../settings/logic';
import { SettingRow } from './SettingRow';
import { SlotTest } from './SlotTest';

const REFRESH_MS = 60_000;

export type SettingsProps = { apiKey: string; onCaption: (caption: string) => void };

export function Settings({ apiKey, onCaption }: SettingsProps) {
  const view = usePolling<SettingsView>((signal) => (apiKey === '' ? Promise.reject(new Error('no admin key')) : apiGet('/api/v1/admin/settings', { apiKey, signal })), REFRESH_MS, `settings:${apiKey}`);
  const [patched, setPatched] = useState<Record<string, Setting>>({});
  const [chosen, setChosen] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const now = Date.now();

  // A fresh read replaces anything patched from a save response.
  useEffect(() => setPatched({}), [view.updatedAt]);

  const settings = useMemo(() => (view.data?.settings ?? []).map((s) => patched[s.key] ?? s), [view.data, patched]);
  const sections = useMemo(() => sectionsOf(settings), [settings]);
  const section = sections.find((s) => s.name === chosen) ?? sections[0];

  const savedCount = settings.filter((s) => s.stored !== null).length;
  const waiting = settings.filter((s) => pendingProcesses(s).length > 0).length;

  useEffect(() => {
    if (!view.data) onCaption('');
    else onCaption(`${settings.length} settings, ${savedCount} saved in the console${waiting > 0 ? `, ${waiting} waiting for a restart` : ''}.`);
  }, [view.data, settings.length, savedCount, waiting, onCaption]);

  const onSaved = (updated: Setting[]) => setPatched((prev) => ({ ...prev, ...Object.fromEntries(updated.map((s) => [s.key, s])) }));

  if (apiKey === '') {
    return (
      <div className="state">
        <h1 className="b-title">Settings</h1>
        <p>Settings are behind the admin key. Set it at the top right to read and change them.</p>
        <p className="quiet">The key stays in this browser tab and is forgotten when the tab closes.</p>
      </div>
    );
  }
  if (view.error && !view.data) {
    const status = (view.error as { status?: number }).status;
    return (
      <div className="state" role="alert">
        <h1 className="b-title">Settings</h1>
        <p>{status === 401 || status === 403 ? 'The admin key was refused. Set the right key and try again.' : `Settings could not load. ${errorText(view.error)}`}</p>
        {status === 404 ? <p className="quiet">This server does not have the settings API. Update it, or use the classic console.</p> : null}
        <button type="button" className="link" onClick={view.reload}>Try again</button>
      </div>
    );
  }
  if (!view.data || !section) return <div className="state"><h1 className="b-title">Settings</h1><p className="quiet">Reading the settings.</p></div>;

  const { encryption, processes } = view.data;
  const processNames = ['api', 'scheduler'];

  return (
    <div className="settings">
      <nav className="set-nav" aria-label="Settings sections">
        <h1 className="b-title">Settings</h1>
        <ul>
          {sections.map((sec) => {
            const waits = sec.groups.some((g) => g.settings.some((s) => pendingProcesses(s).length > 0));
            return (
              <li key={sec.name}>
                <button type="button" aria-pressed={sec.name === section.name} onClick={() => setChosen(sec.name)}>
                  {sec.name}
                  {waits ? <span className="set-dot" role="img" aria-label="waiting for a restart" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="set-main">
        <section aria-label="State of the processes" className="set-procs">
          {processNames.map((name) => {
            const p = processes[name];
            return p ? (
              <p key={name} className="quiet">
                <b>{name}</b> started {formatAge(p.startedAt, now)}, last reported {formatAge(p.reportedAt, now)}.
              </p>
            ) : (
              <p key={name} className="quiet">
                <b>{name}</b> has not reported yet, so what it is running is unknown.
              </p>
            );
          })}
          <p className={encryption.configured ? 'quiet' : 'fail-text'}>
            {encryption.configured
              ? `Secrets are encrypted at rest, key version ${encryption.activeKeyVersion}. Nothing here ever shows one.`
              : 'SETTINGS_MASTER_KEY is not configured on the API, so secrets cannot be saved.'}
          </p>
          {view.error ? <p className="fail-text" role="alert">The last refresh failed. {errorText(view.error)}</p> : null}
        </section>

        {section.groups.map((group) => {
          const slot = slotOfGroup(group.name);
          const several = section.groups.length > 1;
          const open = !several || opened.has(group.name);
          const summary = several ? groupSummary(group.name, group.settings) : null;
          const waits = group.settings.some((x) => pendingProcesses(x).length > 0);
          return (
            <section key={group.name} className="set-group" aria-label={group.name}>
              {several ? (
                <div className="set-group-head">
                  <h2 className="set-group-title">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpened((prev) => { const next = new Set(prev); if (next.has(group.name)) next.delete(group.name); else next.add(group.name); return next; })}
                    >
                      {group.name}
                      {waits ? <span className="set-dot" role="img" aria-label="waiting for a restart" /> : null}
                    </button>
                  </h2>
                  {summary ? <p className="quiet">{summary}</p> : null}
                </div>
              ) : (
                <h2 className="b-title">{section.name}</h2>
              )}
              {slot ? <SlotTest slot={slot} apiKey={apiKey} /> : null}
              {open ? (
                <ul className="set-list">
                  {group.settings.map((s) => (
                    <SettingRow key={s.key} setting={s} apiKey={apiKey} encryptionOn={encryption.configured} now={now} onSaved={onSaved} />
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
