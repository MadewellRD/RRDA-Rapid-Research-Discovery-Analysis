import { useEffect, useMemo, useState } from 'react';
import { ScannerKindInfo, ScannerSummary, scannerApi } from '../../scanners/api';
import { usePolling } from '../hooks/usePolling';
import { failureOf, summarySentence } from '../scanners/logic';
import { AddScanner } from './AddScanner';
import { ScannerItem } from './ScannerItem';

const REFRESH_MS = 60_000;

export type ScannersProps = { apiKey: string; onCaption: (caption: string) => void };

export function Scanners({ apiKey, onCaption }: ScannersProps) {
  const api = useMemo(() => scannerApi(apiKey), [apiKey]);
  const list = usePolling<ScannerSummary[]>(() => (apiKey === '' ? Promise.reject(new Error('no admin key')) : api.list()), REFRESH_MS, `scanners:${apiKey}`);
  const [kinds, setKinds] = useState<ScannerKindInfo[]>([]);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (apiKey === '') return;
    let cancelled = false;
    api.kinds().then((k) => { if (!cancelled) setKinds(k); }, () => undefined);
    return () => { cancelled = true; };
  }, [api, apiKey]);

  const now = Date.now();
  const scanners = list.data ?? [];
  const existingIds = useMemo(() => new Set(scanners.map((s) => s.id)), [scanners]);

  useEffect(() => {
    onCaption(list.data ? summarySentence(list.data) : '');
  }, [list.data, onCaption]);

  if (apiKey === '') {
    return (
      <div className="state">
        <h1 className="b-title">Scanners</h1>
        <p>Scanner configuration is behind the admin key. Set it at the top right to read and change it.</p>
      </div>
    );
  }
  if (list.error && !list.data) {
    const failure = failureOf(list.error, 'Scanners could not load');
    return (
      <div className="state" role="alert">
        <h1 className="b-title">Scanners</h1>
        <p>{failure.text === list.error.message ? `Scanners could not load. ${failure.text}` : failure.text}</p>
        <button type="button" className="link" onClick={list.reload}>Try again</button>
      </div>
    );
  }
  if (!list.data) return <div className="state"><h1 className="b-title">Scanners</h1><p className="quiet">Reading the scanners.</p></div>;

  return (
    <div className="scanners">
      <div className="sc-main">
        <h1 className="b-title">Scanners</h1>
        <p className="b-line sc-summary">{summarySentence(list.data)}</p>
        <p className="quiet">Changes reach the scheduler within 60 seconds. No restart is needed.</p>
        {list.error ? <p className="fail-text" role="alert">The last refresh failed. {list.error.message}</p> : null}
        {notice ? <p className="quiet" role="status">{notice}</p> : null}

        {adding ? (
          <AddScanner
            kinds={kinds}
            api={api}
            existingIds={existingIds}
            onCancel={() => setAdding(false)}
            onCreated={(created) => {
              setAdding(false);
              setNotice(`Scanner ${created.name} created.`);
              list.reload();
            }}
          />
        ) : (
          <div className="inline set-actions">
            <button type="button" className="link" disabled={kinds.length === 0} onClick={() => { setNotice(null); setAdding(true); }}>Add a scanner</button>
            <button type="button" className="link quiet" onClick={list.reload}>Refresh</button>
          </div>
        )}

        {scanners.length === 0 ? <p className="quiet">No scanners are configured.</p> : null}
        <ul className="sc-list">
          {scanners.map((s) => (
            <ScannerItem
              key={s.id}
              scanner={s}
              kind={kinds.find((k) => k.kind === s.kind)}
              api={api}
              now={now}
              onChanged={() => { setNotice(null); list.reload(); }}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}
