import { useEffect, useMemo, useState } from 'react';
import { ApiError, apiGet, apiPatch, apiPut } from '../api/client';
import { BulkArchiveResult, DiscoveryPage, DiscoverySummary, MarkResult, Overview, Plate, ScanJob } from '../api/types';
import { formatAge, windowLabel } from '../app/time';
import { useCapability } from '../hooks/useCapability';
import { useElementWidth } from '../hooks/useElementWidth';
import { usePolling } from '../hooks/usePolling';
import { Box, compose, pointsInBox } from '../plate/brush';
import { BASELINE_DAYS, RECENT_HOURS, baselineSpanDays, splitByTime } from '../plate/change';
import { PlateView } from '../plate/Plate';
import { BrushPanel } from './BrushPanel';

const WINDOWS = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 d' },
  { days: 30, label: '30 d' },
  { days: 90, label: '90 d' },
] as const;
const REFRESH_MS = 60_000;
const PLATE_CAP = 5000;

type View = 'density' | 'change';

export type HomeProps = {
  apiKey: string;
  /** Lets the shell show the summary line for the loaded window. */
  onCaption: (caption: string) => void;
};

function score(value: string | number | null | undefined): string {
  const n = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n.toFixed(1) : 'none';
}

function errorText(error: Error): string {
  return error instanceof ApiError && error.status === 0 ? error.message : `The API answered: ${error.message}`;
}

function scannerLine(job: ScanJob, now: number): { text: string; failing: boolean } {
  if (job.status === 'failed') {
    return { text: `failing: ${job.error ?? 'no error text recorded'}`, failing: true };
  }
  if (job.status === 'running') return { text: 'running now', failing: false };
  if (job.status === 'queued') return { text: 'queued', failing: false };
  const stored = job.storedCount === null ? '' : `, ${job.storedCount} stored`;
  return { text: `ok, ${formatAge(job.completedAt ?? job.startedAt, now)}${stored}`, failing: false };
}

export function Home({ apiKey, onCaption }: HomeProps) {
  const [days, setDays] = useState<number>(7);
  const [picked, setPicked] = useState<number | null>(null);
  const [view, setView] = useState<View>('density');
  const [brush, setBrush] = useState<Box | null>(null);
  const [archiveNote, setArchiveNote] = useState<string | null>(null);
  const { ref, width } = useElementWidth<HTMLDivElement>(900);
  const queue = useCapability('/api/v1/admin/queue/stats');

  const overview = usePolling<Overview>((signal) => apiGet(`/api/v1/overview?days=${days}`, { signal }), REFRESH_MS, `ov-${days}`);
  const plate = usePolling<Plate>(
    (signal) => {
      const since = new Date(Date.now() - days * 86_400_000).toISOString();
      return apiGet(`/api/v1/discoveries/plate?since=${encodeURIComponent(since)}`, { signal });
    },
    REFRESH_MS,
    `plate-${days}`
  );
  // The change view needs the last 24 hours and the 7 days before them. It reads one plate from 8 days back and splits it in the browser.
  const chg = usePolling<{ plate: Plate; cutoffEpoch: number } | null>(
    async (signal) => {
      if (view !== 'change') return null;
      const now = Date.now();
      const since = new Date(now - (BASELINE_DAYS * 24 + RECENT_HOURS) * 3_600_000).toISOString();
      const data = await apiGet<Plate>(`/api/v1/discoveries/plate?since=${encodeURIComponent(since)}&limit=${PLATE_CAP}`, { signal });
      return { plate: data, cutoffEpoch: Math.floor((now - RECENT_HOURS * 3_600_000) / 1000) };
    },
    REFRESH_MS,
    `chg-${view}`
  );
  const marks = usePolling<DiscoveryPage>(
    (signal) => apiGet('/api/v1/discoveries?mark=review&sort=threat&dir=desc&limit=100', { signal }),
    REFRESH_MS,
    'marks'
  );
  const top = usePolling<DiscoveryPage>(
    (signal) => apiGet('/api/v1/discoveries?sort=threat&dir=desc&limit=3&status=analyzed', { signal }),
    REFRESH_MS,
    'top'
  );

  const selectedId = picked ?? top.data?.items[0]?.id ?? null;
  const detail = usePolling<DiscoverySummary | null>(
    (signal) => (selectedId === null ? Promise.resolve(null) : apiGet(`/api/v1/discoveries/${selectedId}`, { signal })),
    10 * 60_000,
    `detail-${selectedId}`
  );

  const ov = overview.data;
  useEffect(() => {
    if (!ov) return;
    const total = Object.values(ov.window.byLevel).reduce((a, b) => a + b, 0);
    onCaption(`${windowLabel(ov.windowDays)[0].toUpperCase()}${windowLabel(ov.windowDays).slice(1)}. ${total} discoveries. ${ov.window.byLevel.CRITICAL} critical.`);
  }, [ov, onCaption]);

  const failing = useMemo(
    () => new Set((ov?.latestJobs ?? []).filter((j) => j.status === 'failed').map((j) => j.source)),
    [ov]
  );
  const now = Date.now();

  const activePlate: Plate | null = view === 'change' ? chg.data?.plate ?? null : plate.data;
  const activeError = view === 'change' ? chg.error : plate.error;
  const change = useMemo(() => {
    if (view !== 'change' || !chg.data) return undefined;
    const { baseline } = splitByTime(chg.data.plate.points, chg.data.cutoffEpoch);
    return {
      cutoffEpoch: chg.data.cutoffEpoch,
      baselineDays: baselineSpanDays(baseline, chg.data.cutoffEpoch, chg.data.plate.truncated),
    };
  }, [view, chg.data]);
  const changeCounts = useMemo(() => {
    if (!chg.data) return null;
    const { recent, baseline } = splitByTime(chg.data.plate.points, chg.data.cutoffEpoch);
    return { recent: recent.length, baseline: baseline.length };
  }, [chg.data]);

  const brushed = useMemo(() => (brush && activePlate ? pointsInBox(activePlate.points, brush) : []), [brush, activePlate]);
  const brushedIds = useMemo(() => brushed.map((p) => p[0]), [brushed]);
  const composition = useMemo(
    () => (activePlate ? compose(brushed, activePlate.sources, activePlate.levels) : null),
    [brushed, activePlate]
  );
  const markedIds = useMemo(() => new Set((marks.data?.items ?? []).map((d) => d.id)), [marks.data]);

  useEffect(() => {
    if (!brush) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBrush(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [brush]);

  const reloadAll = () => {
    overview.reload();
    plate.reload();
    chg.reload();
    marks.reload();
    top.reload();
    detail.reload();
  };

  return (
    <div className="home">
      <section className="home-plate" aria-label="Scored discoveries">
        <div className="home-toolbar">
          <div className="segmented" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'density'} onClick={() => setView('density')}>Where it piles up</button>
            <button type="button" aria-pressed={view === 'change'} onClick={() => setView('change')}>What changed</button>
          </div>
          {view === 'density' ? (
            <div className="segmented" role="group" aria-label="Time window">
              {WINDOWS.map((w) => (
                <button
                  key={w.days}
                  type="button"
                  aria-pressed={days === w.days}
                  onClick={() => {
                    setDays(w.days);
                    setPicked(null);
                    setBrush(null);
                  }}
                >
                  {w.label}
                </button>
              ))}
            </div>
          ) : null}
          <span className="quiet">
            {(view === 'change' ? chg.updatedAt : plate.updatedAt)
              ? `Updated ${(view === 'change' ? chg.updatedAt : plate.updatedAt)!.toLocaleTimeString()}. Refreshes every minute.`
              : 'Loading'}
          </span>
          <button type="button" className="link" onClick={reloadAll}>Refresh now</button>
        </div>
        <div ref={ref} className="plate-frame">
          {activeError && !activePlate ? (
            <div className="state" role="alert">
              <p>The plate could not load. {errorText(activeError)}</p>
              <button type="button" className="link" onClick={view === 'change' ? chg.reload : plate.reload}>Try again</button>
            </div>
          ) : !activePlate ? (
            <div className="state"><p>Loading the plate.</p></div>
          ) : activePlate.count === 0 ? (
            <div className="state">
              <p>
                {view === 'change'
                  ? 'No scored discoveries in the last 8 days, so there is nothing to compare.'
                  : `No scored discoveries in the ${windowLabel(days)}. Widen the window, or check the scanner status on the right.`}
              </p>
            </div>
          ) : (
            <PlateView
              plate={activePlate}
              width={width}
              selectedId={selectedId}
              failingSources={failing}
              onSelect={setPicked}
              mode={view}
              change={change}
              brush={brush}
              onBrush={setBrush}
              marked={markedIds}
            />
          )}
        </div>
        <p className="plate-foot quiet">
          {view === 'change' && changeCounts
            ? change && change.baselineDays > 0
              ? `Solid lines: busier than usual over the last ${RECENT_HOURS} hours. Dashed lines: quieter than usual. Each is scaled to its own largest change, so line spacing shows shape, not size. ${changeCounts.recent} in the last ${RECENT_HOURS} hours against ${changeCounts.baseline} in the ${change.baselineDays < BASELINE_DAYS ? `${change.baselineDays.toFixed(1)} days` : `${BASELINE_DAYS} days`} before, compared per day. Older marks are dimmed. `
              : `Nothing was scored before the last ${RECENT_HOURS} hours, so there is no usual rate to compare with. `
            : ''}
          {view === 'change' && chg.data?.plate.truncated
            ? `The plate hit its ${PLATE_CAP} row cap (${chg.data.plate.total} scored in 8 days), so the baseline only reaches back as far as the rows that arrived. `
            : ''}
          {view === 'density' && plate.data?.truncated ? `Showing the newest ${plate.data.count} of ${plate.data.total} scored discoveries. ` : ''}
          {ov && ov.totals.unscored > 0 ? `${ov.totals.unscored} discoveries have no score yet. ` : ''}
          {queue === 'absent'
            ? 'How many are waiting for the model is not reported yet: it needs the assessment queue (UPG-08). '
            : ''}
          {activeError && activePlate ? `Last refresh failed: ${errorText(activeError)} ` : ''}
          Drag on the plate to select an area with a mouse or pen. Escape clears it.
          {markedIds.size > 0 ? ' Dashed brackets are marked for review.' : ''}
        </p>
      </section>

      <aside className="home-rail" aria-label="Selected discovery and status">
        <Selected
          item={detail.data}
          loading={detail.loading && selectedId !== null}
          error={detail.error}
          apiKey={apiKey}
          onArchived={() => {
            setPicked(null);
            reloadAll();
          }}
          onMarked={() => {
            marks.reload();
            detail.reload();
            overview.reload();
          }}
          now={now}
        />

        {brush && composition && brushedIds.length > 0 ? (
          <BrushPanel
            ids={brushedIds}
            composition={composition}
            apiKey={apiKey}
            onClear={() => setBrush(null)}
            onArchived={(result: BulkArchiveResult) => {
              const done = result.archived.length;
              const rest = result.alreadyArchived.length + result.notFound.length;
              setArchiveNote(`Archived ${done}.${rest > 0 ? ` ${rest} had already been archived or no longer exist.` : ''}`);
              setBrush(null);
              setPicked(null);
              reloadAll();
            }}
          />
        ) : brush ? (
          <p className="quiet">Nothing inside that box. Draw it over some marks, or press Escape.</p>
        ) : null}
        {archiveNote ? <p className="quiet" role="status">{archiveNote}</p> : null}

        <h2 className="rail-title">Marked for review{marks.data ? `, ${marks.data.total}` : ''}</h2>
        {marks.error && !marks.data ? (
          <p className="quiet" role="alert">Could not load marks. {errorText(marks.error)}</p>
        ) : (
          <ul className="rank">
            {(marks.data?.items ?? []).slice(0, 5).map((d) => (
              <li key={d.id}>
                <button type="button" aria-pressed={d.id === selectedId} onClick={() => setPicked(d.id)}>
                  <span className="rank-title">{d.title}</span>
                  <b>{score(d.threat_score)}</b>
                </button>
              </li>
            ))}
            {marks.data && marks.data.items.length === 0 ? <li className="quiet">Nothing is marked. Select a discovery and mark it to keep it here.</li> : null}
            {marks.data && marks.data.total > 5 ? <li className="quiet">{marks.data.total - 5} more are marked.</li> : null}
          </ul>
        )}

        <h2 className="rail-title">Highest threat scored so far</h2>
        {top.error && !top.data ? (
          <p className="quiet" role="alert">Could not load the list. {errorText(top.error)}</p>
        ) : (
          <ul className="rank">
            {(top.data?.items ?? []).map((d) => (
              <li key={d.id}>
                <button type="button" aria-pressed={d.id === selectedId} onClick={() => setPicked(d.id)}>
                  <span className="rank-title">{d.title}</span>
                  <b>{score(d.threat_score)}</b>
                </button>
              </li>
            ))}
            {top.data && top.data.items.length === 0 ? <li className="quiet">Nothing has been scored yet.</li> : null}
          </ul>
        )}

        <h2 className="rail-title">Scanners</h2>
        {overview.error && !ov ? (
          <p className="quiet" role="alert">Could not load scanner status. {errorText(overview.error)}</p>
        ) : (
          <ul className="status">
            {(ov?.latestJobs ?? []).map((job) => {
              const line = scannerLine(job, now);
              return (
                <li key={job.source} className={line.failing ? 'fail' : undefined}>
                  <span>{job.source}</span>
                  <span>{line.text}</span>
                </li>
              );
            })}
            {ov && ov.latestJobs.length === 0 ? <li className="quiet">No scans have run yet.</li> : null}
          </ul>
        )}
      </aside>
    </div>
  );
}

type SelectedProps = {
  item: DiscoverySummary | null;
  loading: boolean;
  error: Error | null;
  apiKey: string;
  onArchived: () => void;
  onMarked: () => void;
  now: number;
};

function MarkControl({ item, apiKey, onMarked }: { item: DiscoverySummary; apiKey: string; onMarked: () => void }) {
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const marked = item.mark === 'review';

  useEffect(() => {
    setEditing(false);
    setNote('');
    setFailure(null);
  }, [item.id]);

  const save = async (state: 'review' | 'none', text: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await apiPut<MarkResult>(`/api/v1/admin/discoveries/${item.id}/mark`, state === 'review' && text.trim() ? { state, note: text.trim() } : { state }, { apiKey });
      setEditing(false);
      onMarked();
    } catch (cause) {
      const err = cause as ApiError;
      setFailure(err.status === 401 || err.status === 403 ? 'The admin key was refused. Set the right key and try again.' : `Could not save the mark. ${errorText(err)}`);
    } finally {
      setBusy(false);
    }
  };

  if (!apiKey) {
    return (
      <div className="actions">
        {marked ? <p className="quiet">Marked for review{item.mark_note ? `: ${item.mark_note}` : ''}.</p> : null}
        <button type="button" className="link" disabled>{marked ? 'Clear mark' : 'Mark for review'}</button>
        <p className="quiet">Marking needs the admin key. Set it at the top right.</p>
      </div>
    );
  }
  if (editing) {
    return (
      <form className="actions" onSubmit={(e) => { e.preventDefault(); void save('review', note); }}>
        <label className="quiet" htmlFor="mark-note">Note, optional, up to 500 characters</label>
        <input id="mark-note" className="note-input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <div className="inline">
          <button type="submit" className="link" disabled={busy}>{busy ? 'Saving' : 'Save mark'}</button>
          <button type="button" className="link quiet" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
        </div>
        {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
      </form>
    );
  }
  return (
    <div className="actions">
      {marked ? <p className="quiet">Marked for review{item.mark_note ? `: ${item.mark_note}` : ''}.</p> : null}
      <div className="inline">
        {marked ? (
          <button type="button" className="link" disabled={busy} onClick={() => void save('none', '')}>Clear mark</button>
        ) : null}
        <button type="button" className="link" disabled={busy} onClick={() => { setNote(item.mark_note ?? ''); setEditing(true); }}>
          {marked ? 'Edit note' : 'Mark for review'}
        </button>
      </div>
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </div>
  );
}

function Selected({ item, loading, error, apiKey, onArchived, onMarked, now }: SelectedProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    setConfirming(false);
    setFailure(null);
  }, [item?.id]);

  if (error && !item) {
    return <p className="quiet" role="alert">Could not load this discovery. {errorText(error)}</p>;
  }
  if (!item) {
    return <p className="quiet">{loading ? 'Loading the selected discovery.' : 'Select a mark on the plate to read it here.'}</p>;
  }

  const archived = item.status === 'archived';
  const archive = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await apiPatch(`/api/v1/admin/discoveries/${item.id}/archive`, {}, { apiKey });
      onArchived();
    } catch (cause) {
      const err = cause as ApiError;
      setFailure(err.status === 401 || err.status === 403 ? 'The admin key was refused. Set the right key and try again.' : `Could not archive. ${errorText(err)}`);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="selected">
      <p className="meta">
        {item.source}, {formatAge(item.discovered_at, now)}
        {item.intelligence_level ? `, ${item.intelligence_level.toLowerCase()}` : ', not scored'}
      </p>
      <h2 className="selected-title">
        <a href={item.url} target="_blank" rel="noreferrer noopener">{item.title}</a>
      </h2>
      <div className="numerals">
        <div><b>{score(item.threat_score)}</b><span>threat</span></div>
        <div><b>{score(item.opportunity_score)}</b><span>opportunity</span></div>
      </div>
      {item.description ? <p className="blurb">{item.description}</p> : null}
      {archived ? null : <MarkControl item={item} apiKey={apiKey} onMarked={onMarked} />}
      {archived ? (
        <p className="quiet">Archived. This cannot be undone.</p>
      ) : confirming ? (
        <div className="actions">
          <button type="button" className="link danger" disabled={busy} onClick={() => void archive()}>
            {busy ? 'Archiving' : 'Archive for good'}
          </button>
          <button type="button" className="link quiet" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
          <p className="quiet">Archiving is one-way. The discovery leaves the plate and cannot be restored.</p>
        </div>
      ) : (
        <div className="actions">
          <button type="button" className="link" disabled={!apiKey} onClick={() => setConfirming(true)}>Archive</button>
          {!apiKey ? <p className="quiet">Archiving needs the admin key. Set it at the top right.</p> : null}
        </div>
      )}
      {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
    </article>
  );
}
