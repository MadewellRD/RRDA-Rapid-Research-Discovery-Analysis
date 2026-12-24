import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import { DeepReport } from '../api/types';
import { errorText } from '../app/text';
import { formatAge } from '../app/time';
import { usePolling } from '../hooks/usePolling';
import { frameworksOf, LONG_ANALYSIS, reportsSummary, sizeWords } from '../reports/logic';

const REFRESH_MS = 120_000;

function Report({ report, now }: { report: DeepReport; now: number }) {
  const [open, setOpen] = useState(false);
  const analysis = report.ai_competitive_analysis;
  const long = analysis !== null && analysis.length > LONG_ANALYSIS;
  const frameworks = frameworksOf(report.frameworks);
  const size = sizeWords(report);
  return (
    <li className="dr-row" aria-label={report.title}>
      <div className="set-head">
        <h2 className="set-label"><a href={report.url} target="_blank" rel="noreferrer">{report.title}</a></h2>
        <span className="quiet">{report.source}, analysed {formatAge(report.analyzed_at, now)}</span>
      </div>
      {report.architecture_pattern ? <p className="dr-arch">{report.architecture_pattern}</p> : <p className="quiet">No architecture pattern was recorded.</p>}
      {analysis ? (
        <p className={open || !long ? 'dr-analysis' : 'dr-analysis clamp'}>{analysis}</p>
      ) : (
        <p className="quiet">No competitive analysis was recorded for this repository.</p>
      )}
      {long ? <button type="button" className="link quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Read the full analysis'}</button> : null}
      <p className="quiet">{[size, frameworks.length ? `Frameworks: ${frameworks.join(', ')}` : null].filter(Boolean).join('. ')}{size || frameworks.length ? '.' : ''}</p>
    </li>
  );
}

export type DeepReportsProps = { onCaption: (caption: string) => void };

export function DeepReports({ onCaption }: DeepReportsProps) {
  const list = usePolling<DeepReport[]>((signal) => apiGet<DeepReport[]>('/api/v1/reports/deep-analyses', { signal }), REFRESH_MS, 'deep-reports');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => setNow(Date.now()), [list.data]);
  const summary = list.data ? reportsSummary(list.data, now) : '';
  useEffect(() => onCaption(summary), [summary, onCaption]);

  if (list.error && !list.data) {
    return (
      <div className="state" role="alert">
        <h1 className="b-title">Deep reports</h1>
        <p>Deep reports could not load. {errorText(list.error)}</p>
        <button type="button" className="link" onClick={list.reload}>Try again</button>
      </div>
    );
  }
  if (!list.data) return <div className="state"><h1 className="b-title">Deep reports</h1><p className="quiet">Reading the reports.</p></div>;

  return (
    <div className="deep-reports">
      <div className="dr-main">
        <h1 className="b-title">Deep reports</h1>
        <p className="b-line sc-summary">{summary}</p>
        <p className="quiet">The scheduler clones HIGH and CRITICAL GitHub repositories on its own, a few at a time, and the model writes the competitive read. The API returns the newest 20.</p>
        {list.error ? <p className="fail-text" role="alert">The last refresh failed. {list.error.message}</p> : null}
        <ul className="dr-list">
          {list.data.map((r) => <Report key={r.id} report={r} now={now} />)}
        </ul>
      </div>
    </div>
  );
}
