import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet } from '../api/client';
import { EventPage, LedgerEvent } from '../api/types';
import { errorText } from '../app/text';
import { formatAge } from '../app/time';
import { EVENT_FILTERS, eventLine, subjectHref } from '../ops/logic';

const PAGE = 30;

/** The append-only event feed, newest first, read a page at a time. Admin key required by the API. */
export function Ledger({ apiKey }: { apiKey: string }) {
  const [filter, setFilter] = useState('all');
  const [items, setItems] = useState<LedgerEvent[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const generation = useRef(0);

  const load = useCallback(
    async (before: string | null, replace: boolean) => {
      const mine = ++generation.current;
      setBusy(true);
      setFailure(null);
      const query = new URLSearchParams({ limit: String(PAGE) });
      if (filter !== 'all') query.set('type', filter);
      if (before) query.set('before', before);
      try {
        const page = await apiGet<EventPage>(`/api/v1/admin/events?${query.toString()}`, { apiKey });
        if (mine !== generation.current) return;
        setItems((prev) => (replace ? page.items : [...prev, ...page.items]));
        setNext(page.nextBefore);
        setLoaded(true);
      } catch (cause) {
        if (mine !== generation.current) return;
        setFailure(errorText(cause as Error));
      } finally {
        if (mine === generation.current) setBusy(false);
      }
    },
    [apiKey, filter]
  );

  useEffect(() => {
    if (apiKey === '') return;
    setLoaded(false);
    setItems([]);
    setNext(null);
    void load(null, true);
  }, [apiKey, load]);

  if (apiKey === '') {
    return (
      <section className="ops-section" aria-label="Ledger">
        <h2 className="set-section">Ledger</h2>
        <p className="quiet">The ledger is behind the admin key. Set it at the top right to read what has been changed and by whom.</p>
      </section>
    );
  }

  const now = Date.now();
  return (
    <section className="ops-section" aria-label="Ledger">
      <h2 className="set-section">Ledger</h2>
      <p className="quiet">Every mark, archive, verdict, setting change and agent cycle, newest first. Rows are never edited or removed.</p>
      <div className="segmented pr-filter" role="group" aria-label="Show ledger entries">
        {EVENT_FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      {failure ? (
        <p className="fail-text" role="alert">The ledger could not load. {failure} <button type="button" className="link" onClick={() => void load(null, true)}>Try again</button></p>
      ) : null}
      {!loaded && !failure ? <p className="quiet">Reading the ledger.</p> : null}
      {loaded && items.length === 0 ? <p className="quiet">Nothing has been recorded under this filter.</p> : null}
      <ul className="ops-ledger">
        {items.map((e) => {
          const line = eventLine(e);
          const href = subjectHref(e);
          return (
            <li key={e.key} className={line.failing ? 'ops-fail' : undefined}>
              <span className={line.failing ? 'fail-text' : undefined}>{line.text}</span>
              <span className="quiet">
                {formatAge(e.at, now)}
                {href ? <> · <a href={href}>Open</a></> : null}
              </span>
            </li>
          );
        })}
      </ul>
      {next ? (
        <button type="button" className="link" disabled={busy} onClick={() => void load(next, false)}>{busy ? 'Reading' : 'Show older entries'}</button>
      ) : loaded && items.length > 0 ? (
        <p className="quiet">That is the start of the record.</p>
      ) : null}
    </section>
  );
}
