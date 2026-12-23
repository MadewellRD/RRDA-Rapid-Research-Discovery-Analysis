import { useEffect, useMemo, useState } from 'react';
import { ApiError, apiGet, apiPatch } from '../api/client';
import { DiscoveryPage, DiscoverySummary, Overview, Plate, ScanJob } from '../api/types';
import { formatAge, windowLabel } from '../app/time';
import { useCapability } from '../hooks/useCapability';
import { useElementWidth } from '../hooks/useElementWidth';
import { usePolling } from '../hooks/usePolling';
import { PlateView } from '../plate/Plate';

const WINDOWS = [
  { days: 1, label: '24 h' },
  { days: 7, label: '7 d' },
  { days: 30, label: '30 d' },
  { days: 90, label: '90 d' },
] as const;
const REFRESH_MS = 60_000;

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

  const reloadAll = () => {
    overview.reload();
    plate.reload();
    top.reload();
    detail.reload();
  };

  return (
    <div className="home">
      <section className="home-plate" aria-label="Scored discoveries">
        <div className="home-toolbar">
          <div className="segmented" role="group" aria-label="Time window">
            {WINDOWS.map((w) => (
              <button
                key={w.days}
                type="button"
                aria-pressed={days === w.days}
                onClick={() => {
                  setDays(w.days);
                  setPicked(null);
                }}
              >
                {w.label}
              </button>
            ))}
          </div>
          <span className="quiet">
            {plate.updatedAt ? `Updated ${plate.updatedAt.toLocaleTimeString()}. Refreshes every minute.` : 'Loading'}
          </span>
          <button type="button" className="link" onClick={reloadAll}>Refresh now</button>
        </div>
        <div ref={ref} className="plate-frame">
          {plate.error && !plate.data ? (
            <div className="state" role="alert">
              <p>The plate could not load. {errorText(plate.error)}</p>
              <button type="button" className="link" onClick={plate.reload}>Try again</button>
            </div>
          ) : !plate.data ? (
            <div className="state"><p>Loading the plate.</p></div>
          ) : plate.data.count === 0 ? (
            <div className="state">
              <p>No scored discoveries in the {windowLabel(days)}. Widen the window, or check the scanner status on the right.</p>
            </div>
          ) : (
            <PlateView plate={plate.data} width={width} selectedId={selectedId} failingSources={failing} onSelect={setPicked} />
          )}
        </div>
        <p className="plate-foot quiet">
          {plate.data?.truncated ? `Showing the newest ${plate.data.count} of ${plate.data.total} scored discoveries. ` : ''}
          {ov && ov.totals.unscored > 0 ? `${ov.totals.unscored} discoveries have no score yet. ` : ''}
          {queue === 'absent'
            ? 'How many are waiting for the model is not reported yet: it needs the assessment queue (UPG-08).'
            : ''}
          {plate.error && plate.data ? ` Last refresh failed: ${errorText(plate.error)}` : ''}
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
          now={now}
        />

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
  now: number;
};

function Selected({ item, loading, error, apiKey, onArchived, now }: SelectedProps) {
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
