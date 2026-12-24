import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import { DiscoveryPage, DiscoverySummary } from '../api/types';
import { errorText, score } from '../app/text';
import { formatAge } from '../app/time';
import { usePolling } from '../hooks/usePolling';
import { LEVELS, NO_FILTERS, PAGE_SIZE, SORTS, SearchFilters, SourceFamily, isFiltered, pageCount, resultsSentence, searchQuery } from '../search/logic';
import { SelectedDiscovery } from './SelectedDiscovery';

const REFRESH_MS = 120_000;
const DEBOUNCE_MS = 350;

export type SearchProps = { apiKey: string; onCaption: (caption: string) => void };

export function Search({ apiKey, onCaption }: SearchProps) {
  const [text, setText] = useState('');
  const [level, setLevel] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [typed, setTyped] = useState('');
  const [families, setFamilies] = useState<SourceFamily[] | null>(null);
  const [picked, setPicked] = useState<number | null>(null);

  // The query is sent once typing pauses. A change to any filter returns to page 1.
  useEffect(() => {
    const t = setTimeout(() => { setText(typed); setPage(1); }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [typed]);

  useEffect(() => {
    const controller = new AbortController();
    apiGet<{ families?: SourceFamily[] }>('/api/v1/discoveries/sources', { signal: controller.signal }).then(
      (r) => { if (Array.isArray(r.families)) setFamilies(r.families); },
      () => undefined
    );
    return () => controller.abort();
  }, []);

  const filters: SearchFilters = { text, level, source, sort };
  const query = searchQuery(filters, page);
  const list = usePolling<DiscoveryPage>((signal) => apiGet<DiscoveryPage>(`/api/v1/discoveries?${query}`, { signal }), REFRESH_MS, query);
  const detail = usePolling<DiscoverySummary | null>(
    (signal) => (picked === null ? Promise.resolve(null) : apiGet<DiscoverySummary>(`/api/v1/discoveries/${picked}`, { signal })),
    10 * 60_000,
    `search-detail-${picked}`
  );

  const filtered = isFiltered(filters);
  const sentence = list.data ? resultsSentence(list.data.total, list.data.page, list.data.limit, filtered) : '';
  useEffect(() => onCaption(sentence), [sentence, onCaption]);

  const now = Date.now();
  const pages = list.data ? pageCount(list.data.total, list.data.limit) : 1;
  const change = (apply: () => void) => { apply(); setPage(1); setPicked(null); };

  return (
    <div className="search">
      <section className="se-main" aria-label="Search discoveries">
        <h1 className="b-title">Search</h1>
        <form className="se-filters" role="search" onSubmit={(e) => { e.preventDefault(); setText(typed); setPage(1); }}>
          <label className="sc-field">
            <span className="quiet">Words in the title or description</span>
            <input className="note-input" type="search" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <label className="sc-field">
            <span className="quiet">Level</span>
            <select className="config-input" value={level} onChange={(e) => change(() => setLevel(e.target.value))}>
              <option value="">Any level</option>
              {LEVELS.map((l) => <option key={l} value={l}>{l[0] + l.slice(1).toLowerCase()}</option>)}
            </select>
          </label>
          <label className="sc-field">
            <span className="quiet">Source</span>
            <select className="config-input" value={source} onChange={(e) => change(() => setSource(e.target.value))} title={families === null ? 'The server could not list its sources' : undefined}>
              <option value="">Any source</option>
              {(families ?? []).map((f) =>
                f.sources.length > 1 ? (
                  <optgroup key={f.family} label={`${f.family}, ${f.count}`}>
                    <option value={f.family}>All {f.family}, {f.count}</option>
                    {f.sources.map((s) => <option key={s.source} value={s.source}>{s.source}, {s.count}</option>)}
                  </optgroup>
                ) : (
                  <option key={f.family} value={f.family}>{f.family}, {f.count}</option>
                )
              )}
            </select>
          </label>
          <label className="sc-field">
            <span className="quiet">Order</span>
            <select className="config-input" value={sort} onChange={(e) => change(() => setSort(e.target.value))}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </form>
        {filtered ? (
          <button type="button" className="link quiet" onClick={() => { setTyped(''); setText(''); setLevel(''); setSource(''); setSort(NO_FILTERS.sort); setPage(1); setPicked(null); }}>Clear filters</button>
        ) : null}

        {list.error && !list.data ? (
          <p className="fail-text" role="alert">Search could not load. {errorText(list.error)} <button type="button" className="link" onClick={list.reload}>Try again</button></p>
        ) : !list.data ? (
          <p className="quiet">Searching.</p>
        ) : (
          <>
            <p className="b-line sc-summary" role="status">{sentence}</p>
            {list.error ? <p className="fail-text" role="alert">The last refresh failed. {list.error.message}</p> : null}
            <ul className="se-list" aria-label="Results">
              {list.data.items.map((d) => (
                <li key={d.id}>
                  <button type="button" aria-pressed={d.id === picked} onClick={() => setPicked(d.id === picked ? null : d.id)}>
                    <span className="rank-title">{d.title}</span>
                    <span className="quiet">
                      {d.source}, {formatAge(d.discovered_at, now)}, {d.intelligence_level ? d.intelligence_level.toLowerCase() : 'not scored'}
                      {d.status === 'archived' ? ', archived' : ''}{d.mark === 'review' ? ', marked for review' : ''}
                    </span>
                    <b>{score(d.threat_score)}</b>
                  </button>
                  {d.id === picked ? (
                    <div className="se-detail">
                      <SelectedDiscovery
                        item={detail.data}
                        loading={detail.loading}
                        error={detail.error}
                        apiKey={apiKey}
                        onArchived={() => { setPicked(null); list.reload(); }}
                        onMarked={() => { detail.reload(); list.reload(); }}
                        now={now}
                      />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {pages > 1 ? (
              <nav className="inline set-actions" aria-label="Pages">
                <button type="button" className="link" disabled={page <= 1} onClick={() => { setPage(page - 1); setPicked(null); }}>Newer page</button>
                <span className="quiet">Page {page} of {pages}</span>
                <button type="button" className="link" disabled={page >= pages} onClick={() => { setPage(page + 1); setPicked(null); }}>Older page</button>
              </nav>
            ) : null}
            <p className="quiet">The score is threat, out of 10. Page size is {PAGE_SIZE}.</p>
          </>
        )}
      </section>
    </div>
  );
}
