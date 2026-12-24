import { useEffect, useMemo, useState } from 'react';
import { ScannerSummary, scannerApi } from '../../scanners/api';
import { apiGet, apiPost } from '../api/client';
import { ScanJob, ScanQueued, SourceStatus } from '../api/types';
import { writeFailure, errorText } from '../app/text';
import { usePolling } from '../hooks/usePolling';
import { jobIsActive, jobLine, opsSummary, storedWords } from '../ops/logic';
import { Ledger } from './Ledger';

const ACTIVE_MS = 3_000;
const IDLE_MS = 30_000;
const JOB_LIMIT = 20;

export type OperationsProps = { apiKey: string; onCaption: (caption: string) => void };

export function Operations({ apiKey, onCaption }: OperationsProps) {
  const [fast, setFast] = useState(false);
  const jobs = usePolling<ScanJob[]>((signal) => apiGet<ScanJob[]>(`/api/v1/jobs?limit=${JOB_LIMIT}`, { signal }), fast ? ACTIVE_MS : IDLE_MS, `jobs:${fast}`);
  const sources = usePolling<SourceStatus[]>((signal) => apiGet<SourceStatus[]>('/api/v1/sources', { signal }), IDLE_MS, 'sources');
  const stored = useMemo(() => new Map((sources.data ?? []).map((r) => [r.name, r])), [sources.data]);
  const api = useMemo(() => scannerApi(apiKey), [apiKey]);
  const [scanners, setScanners] = useState<ScannerSummary[] | null>(null);
  const [scannersFailure, setScannersFailure] = useState<string | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [startFailure, setStartFailure] = useState<string | null>(null);
  const [queued, setQueued] = useState<string | null>(null);

  const active = (jobs.data ?? []).some(jobIsActive);
  useEffect(() => setFast(active || starting !== null), [active, starting]);

  useEffect(() => {
    if (apiKey === '') {
      setScanners(null);
      return;
    }
    let cancelled = false;
    api.list().then(
      (list) => { if (!cancelled) { setScanners(list); setScannersFailure(null); } },
      (cause) => { if (!cancelled) setScannersFailure(errorText(cause as Error)); }
    );
    return () => { cancelled = true; };
  }, [api, apiKey]);

  const now = Date.now();
  const summary = jobs.data ? opsSummary(jobs.data, now) : '';
  useEffect(() => onCaption(summary), [summary, onCaption]);

  async function scan(source: string) {
    setStarting(source);
    setStartFailure(null);
    setQueued(null);
    try {
      const job = await apiPost<ScanQueued>('/api/v1/admin/scans', { source }, { apiKey });
      setQueued(`Scan ${job.id} is queued.`);
      jobs.reload();
    } catch (cause) {
      setStartFailure(writeFailure(cause, `start a scan of ${source}`));
    } finally {
      setStarting(null);
    }
  }

  const running = new Set((jobs.data ?? []).filter(jobIsActive).map((j) => j.source));

  return (
    <div className="operations">
      <div className="ops-main">
        <h1 className="b-title">Operations</h1>
        {jobs.data ? <p className="b-line sc-summary">{summary}</p> : null}

        <section className="ops-section" aria-label="Run a scan">
          <h2 className="set-section">Run a scan</h2>
          {apiKey === '' ? (
            <p className="quiet">Starting a scan needs the admin key. Set it at the top right.</p>
          ) : scannersFailure ? (
            <p className="fail-text" role="alert">The scanner list could not load. {scannersFailure}</p>
          ) : !scanners ? (
            <p className="quiet">Reading the scanners.</p>
          ) : scanners.length === 0 ? (
            <p className="quiet">No scanners are configured. Add one on the Scanners screen.</p>
          ) : (
            <ul className="ops-scanners">
              {scanners.map((s) => (
                <li key={s.id}>
                  <span>
                    {s.name}{s.enabled ? '' : ' (disabled on schedule, a manual scan still runs)'}
                    {stored.get(s.id) ? <span className="quiet">{` ${storedWords(stored.get(s.id)!)}`}</span> : null}
                  </span>
                  <button
                    type="button"
                    className="link"
                    aria-label={`Scan ${s.name} now`}
                    disabled={starting !== null || running.has(s.id)}
                    onClick={() => void scan(s.id)}
                  >
                    {starting === s.id ? 'Starting' : running.has(s.id) ? 'Running' : 'Scan now'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {queued ? <p className="quiet" role="status">{queued}</p> : null}
          {startFailure ? <p className="fail-text" role="alert">{startFailure}</p> : null}
        </section>

        <section className="ops-section" aria-label="Recent scans">
          <h2 className="set-section">Recent scans</h2>
          {jobs.error && !jobs.data ? (
            <p className="fail-text" role="alert">Scan history could not load. {errorText(jobs.error)} <button type="button" className="link" onClick={jobs.reload}>Try again</button></p>
          ) : !jobs.data ? (
            <p className="quiet">Reading scan history.</p>
          ) : jobs.data.length === 0 ? (
            <p className="quiet">No scan has run yet.</p>
          ) : (
            <ul className="ops-jobs">
              {jobs.data.map((j) => {
                const line = jobLine(j, now);
                return (
                  <li key={j.id} className={line.failing ? 'ops-fail' : undefined}>
                    <strong>{j.source}</strong>
                    <span className={line.failing ? 'fail-text' : line.active ? 'sc-state' : 'quiet'}>{line.text}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {jobs.error && jobs.data ? <p className="fail-text" role="alert">The last refresh failed. {jobs.error.message}</p> : null}
          <p className="quiet">Totals of items scanned are not counted anywhere yet. Each row shows what that run found and stored.</p>
        </section>

        <Ledger apiKey={apiKey} />
      </div>
    </div>
  );
}
