import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../api/client';
import { Proposal, ProposalStatus } from '../api/types';
import { errorText } from '../app/text';
import { formatAge } from '../app/time';
import { useCapability } from '../hooks/useCapability';
import { usePolling } from '../hooks/usePolling';
import { ProposalCard } from './ProposalCard';

const REFRESH_MS = 60_000;
const LIST_LIMIT = 100;

type Filter = 'proposed' | 'in_review' | 'accepted' | 'archived' | 'all';

const FILTERS: ReadonlyArray<{ id: Filter; label: string; empty: string }> = [
  { id: 'proposed', label: 'Waiting', empty: 'Nothing is waiting for a first look.' },
  { id: 'in_review', label: 'Kept for review', empty: 'Nothing is kept for review.' },
  { id: 'accepted', label: 'Accepted', empty: 'Nothing has been accepted yet.' },
  { id: 'archived', label: 'Rejected', empty: 'Nothing has been rejected.' },
  { id: 'all', label: 'All', empty: 'The Innovation Agent has not written a proposal yet.' },
];

type HistoryRow = { previousStatus: ProposalStatus; newStatus: ProposalStatus; note: string | null; createdAt: string };

const MOVE_WORDS: Record<ProposalStatus, string> = { proposed: 'proposed', in_review: 'kept for review', accepted: 'accepted', archived: 'rejected' };

/** Every recorded verdict on one proposal, with the note given. Read on demand from the detail endpoint. */
function History({ id, now }: { id: number; now: number }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    apiGet<{ events: HistoryRow[] }>(`/api/v1/proposals/${id}`, { signal: controller.signal }).then(
      (d) => setRows(d.events),
      (cause) => { if (!controller.signal.aborted) setFailure(errorText(cause)); }
    );
    return () => controller.abort();
  }, [id]);
  if (failure) return <p className="fail-text" role="alert">History could not load. {failure}</p>;
  if (!rows) return <p className="quiet">Loading history.</p>;
  if (rows.length === 0) return <p className="quiet">No verdict has been recorded on this proposal.</p>;
  return (
    <ul className="set-history" aria-label="Verdict history">
      {rows.map((r, i) => (
        <li key={`${r.createdAt}-${i}`}>
          <span>{r.previousStatus === r.newStatus ? `Noted` : `${MOVE_WORDS[r.previousStatus][0].toUpperCase()}${MOVE_WORDS[r.previousStatus].slice(1)}, then ${MOVE_WORDS[r.newStatus]}`}{r.note ? `: ${r.note}` : ''}</span>
          <span className="quiet">{formatAge(r.createdAt, now)}</span>
        </li>
      ))}
    </ul>
  );
}

export type ProposalsProps = { apiKey: string; onCaption: (caption: string) => void };

export function Proposals({ apiKey, onCaption }: ProposalsProps) {
  const [filter, setFilter] = useState<Filter>('proposed');
  const [historyOpen, setHistoryOpen] = useState<ReadonlySet<number>>(new Set());
  const lifecycle = useCapability('/api/v1/proposals/0');
  const list = usePolling<Proposal[]>(
    (signal) => apiGet(`/api/v1/proposals?limit=${LIST_LIMIT}${filter === 'all' ? '' : `&status=${filter}`}`, { signal }),
    REFRESH_MS,
    `proposals:${filter}`
  );
  const now = Date.now();
  const items = useMemo(() => (list.data ?? []).filter((p) => filter === 'all' || p.status === filter), [list.data, filter]);
  const current = FILTERS.find((f) => f.id === filter)!;

  useEffect(() => {
    onCaption(list.data ? `${items.length}${list.data.length >= LIST_LIMIT ? ' or more' : ''} ${items.length === 1 ? 'proposal' : 'proposals'}, ${current.label.toLowerCase()}.` : '');
  }, [list.data, items.length, current.label, onCaption]);

  return (
    <div className="proposals">
      <div className="pr-main">
        <h1 className="b-title">Proposals</h1>
        <div className="segmented pr-filter" role="group" aria-label="Show proposals">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={f.id === filter} onClick={() => setFilter(f.id)}>{f.label}</button>
          ))}
        </div>
        {list.error && !list.data ? (
          <div className="state" role="alert">
            <p>Proposals could not load. {errorText(list.error)}</p>
            <button type="button" className="link" onClick={list.reload}>Try again</button>
          </div>
        ) : !list.data ? (
          <p className="quiet">Loading proposals.</p>
        ) : items.length === 0 ? (
          <p className="quiet">{current.empty}</p>
        ) : (
          <>
            {items.map((p) => (
              <div key={p.id}>
                <ProposalCard proposal={p} apiKey={apiKey} lifecycle={lifecycle} now={now} onMoved={list.reload} />
                <div className="pr-history">
                  <button
                    type="button"
                    className="link quiet"
                    aria-expanded={historyOpen.has(p.id)}
                    onClick={() => setHistoryOpen((prev) => { const next = new Set(prev); if (next.has(p.id)) next.delete(p.id); else next.add(p.id); return next; })}
                  >
                    {historyOpen.has(p.id) ? 'Hide verdict history' : 'Verdict history'}
                  </button>
                  {historyOpen.has(p.id) ? <History id={p.id} now={now} /> : null}
                </div>
              </div>
            ))}
            {list.data.length >= LIST_LIMIT ? (
              <p className="quiet">This read returns the newest {LIST_LIMIT} at most. Older proposals are not paged yet.</p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
