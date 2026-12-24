import { useId, useState } from 'react';
import { TestResult } from '../../scanners/api';
import { SCHEDULE_PRESETS, testWords } from '../scanners/logic';

/** A cron expression with presets. The API validates the expression. */
export function ScheduleField({ value, onChange, label = 'Schedule (cron)' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const id = useId();
  return (
    <div className="sc-field">
      <label className="quiet" htmlFor={id}>{label}</label>
      <div className="inline">
        <input id={id} className="note-input sc-mono" value={value} onChange={(e) => onChange(e.target.value)} placeholder="*/15 * * * *" spellCheck={false} />
        <select aria-label="Schedule preset" className="note-input sc-preset" value="" onChange={(e) => e.target.value && onChange(e.target.value)}>
          <option value="">Presets</option>
          {SCHEDULE_PRESETS.map((p) => (
            <option key={p.cron} value={p.cron}>{p.label}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function Failure({ text, lines }: { text: string; lines: string[] }) {
  return (
    <div className="fail-text" role="alert">
      <p>{text}</p>
      {lines.length > 0 ? <ul className="sc-issues">{lines.map((l) => <li key={l}>{l}</li>)}</ul> : null}
    </div>
  );
}

/** What a dry run found. It stores nothing; the sample is the first few items. */
export function TestOutcome({ result }: { result: TestResult }) {
  const { passed, headline } = testWords(result);
  const [open, setOpen] = useState(true);
  return (
    <div className="sc-test" data-testid="test-result">
      <p className={passed ? 'sc-test-ok' : 'fail-text'} role="status">{headline}</p>
      {result.health.message ? <p className="quiet">{result.health.message}</p> : null}
      {result.error ? <p className="fail-text">Scan error: {result.error}</p> : null}
      {result.sample.length > 0 ? (
        <>
          <button type="button" className="link quiet" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Hide the sample' : `Show the sample (${result.sample.length})`}
          </button>
          {open ? (
            <ul className="sc-sample">
              {result.sample.map((d) => (
                <li key={d.url}>
                  <a href={d.url} target="_blank" rel="noreferrer noopener">{d.title}</a>
                  <span className="quiet"> {d.source}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
