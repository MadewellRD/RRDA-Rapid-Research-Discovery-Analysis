import { useEffect, useMemo, useState } from 'react';
import { apiGet } from '../api/client';
import { DiscoveryPage, Overview, Proposal } from '../api/types';
import { formatAge } from '../app/time';
import { errorText, score } from '../app/text';
import { usePolling } from '../hooks/usePolling';
import { useCapability } from '../hooks/useCapability';
import { Sentence, agentSentences, proposalsInLastDay, scannerSentences, scoringSentences, verdictSentence } from '../briefing/health';
import { newSince, readLastSeen, windowStart, writeLastSeen, FIRST_VISIT_HOURS } from '../briefing/since';
import { ArchiveControl, MarkControl } from './DiscoveryActions';
import { ProposalCard } from './ProposalCard';

const REFRESH_MS = 60_000;
const NEW_PAGE = 100;
const RECENT_LIST = 100;

export type BriefingProps = {
  apiKey: string;
  onCaption: (caption: string) => void;
};

function Lines({ sentences }: { sentences: Sentence[] }) {
  return (
    <>
      {sentences.map((s) => (
        <p key={s.text} className={s.failing ? 'b-line fail' : s.gap ? 'b-line gap' : 'b-line'}>{s.text}</p>
      ))}
    </>
  );
}

export function Briefing({ apiKey, onCaption }: BriefingProps) {
  const [lastSeen, setLastSeen] = useState<number | null>(() => readLastSeen());
  const [rememberFailed, setRememberFailed] = useState(false);
  const queue = useCapability('/api/v1/admin/queue/stats');
  // /api/v1/proposals/0 is a 400 where the lifecycle exists and a 404 where it does not.
  const lifecycle = useCapability('/api/v1/proposals/0');

  const overview = usePolling<Overview>((signal) => apiGet('/api/v1/overview?days=1', { signal }), REFRESH_MS, 'b-overview');
  const waiting = usePolling<Proposal[]>((signal) => apiGet('/api/v1/proposals?status=proposed&limit=50', { signal }), REFRESH_MS, 'b-proposed');
  const reviewing = usePolling<Proposal[]>((signal) => apiGet('/api/v1/proposals?status=in_review&limit=50', { signal }), REFRESH_MS, 'b-review');
  const recent = usePolling<Proposal[]>((signal) => apiGet(`/api/v1/proposals?limit=${RECENT_LIST}`, { signal }), REFRESH_MS, 'b-recent');
  const critical = usePolling<DiscoveryPage>(
    (signal) => apiGet(`/api/v1/discoveries?level=CRITICAL&sort=discovered_at&dir=desc&limit=${NEW_PAGE}`, { signal }),
    REFRESH_MS,
    'b-critical'
  );
  const high = usePolling<DiscoveryPage>(
    (signal) => apiGet(`/api/v1/discoveries?level=HIGH&sort=discovered_at&dir=desc&limit=${NEW_PAGE}`, { signal }),
    REFRESH_MS,
    'b-high'
  );

  const now = Date.now();
  const ov = overview.data;
  const proposedList = useMemo(() => (waiting.data ?? []).filter((p) => p.status === 'proposed'), [waiting.data]);
  const reviewList = useMemo(() => (reviewing.data ?? []).filter((p) => p.status === 'in_review'), [reviewing.data]);
  const since = windowStart(lastSeen, now);
  const fresh = useMemo(
    () =>
      critical.data && high.data
        ? newSince(
            [
              { items: critical.data.items, limit: NEW_PAGE },
              { items: high.data.items, limit: NEW_PAGE },
            ],
            since
          )
        : null,
    [critical.data, high.data, since]
  );

  const failingJobs = (ov?.latestJobs ?? []).filter((j) => j.status === 'failed');
  const verdictsOpen = proposedList.length + reviewList.length;

  useEffect(() => {
    if (!ov) return;
    onCaption(
      `${failingJobs.length === 0 ? 'Scanners are running.' : `${failingJobs.length} failing.`} ${verdictsOpen} waiting for a verdict.`
    );
  }, [ov, failingJobs.length, verdictsOpen, onCaption]);

  const reloadProposals = () => {
    waiting.reload();
    reviewing.reload();
    recent.reload();
  };
  const reloadDiscoveries = () => {
    critical.reload();
    high.reload();
    overview.reload();
  };

  const caughtUp = () => {
    const at = Date.now();
    setRememberFailed(!writeLastSeen(at));
    setLastSeen(at);
  };

  const day = ov
    ? {
        scored: Object.entries(ov.window.byLevel).reduce((sum, [level, n]) => (level === 'UNSCORED' ? sum : sum + n), 0),
        urgent: ov.window.byLevel.CRITICAL + ov.window.byLevel.HIGH,
      }
    : null;
  const made = recent.data ? proposalsInLastDay(recent.data, now, RECENT_LIST) : null;

  const needs: string[] = [];
  for (const j of failingJobs) needs.push(`${j.source} is failing`);
  if (verdictsOpen > 0) needs.push(`${verdictsOpen} ${verdictsOpen === 1 ? 'proposal waits' : 'proposals wait'} for a verdict`);
  if (fresh && fresh.items.length > 0) needs.push(`${fresh.items.length} critical or high ${fresh.items.length === 1 ? 'discovery is' : 'discoveries are'} new since you last looked`);
  if (ov?.agent?.lastCycle?.outcome === 'failed') needs.push('The last Innovation Agent cycle failed');
  if (ov?.agent && ov.agent.cycles === 0 && ov.agent.lastCycle) needs.push('The Innovation Agent has not run in the last 24 hours');
  if (ov?.totals.markedForReview) needs.push(`${ov.totals.markedForReview} marked for review`);
  if (apiKey === '') needs.push('The admin key is not set, so verdicts, marks and archiving are off');

  const loadFailed = [overview, waiting, reviewing].find((p) => p.error && !p.data);

  return (
    <div className="briefing">
      <div className="b-main">
        <h1 className="visually-hidden">Briefing</h1>

        <section className="b-health" aria-label="How the system is doing">
          {loadFailed?.error ? (
            <p className="b-line fail" role="alert">The briefing could not load. {errorText(loadFailed.error)}</p>
          ) : !ov ? (
            <p className="b-line">Reading the system.</p>
          ) : (
            <>
              <Lines sentences={scannerSentences(ov.latestJobs, now)} />
              <Lines sentences={scoringSentences(ov, queue !== 'absent')} />
              <Lines sentences={[verdictSentence(proposedList.length, reviewList.length), ...agentSentences(ov, now)]} />
            </>
          )}
        </section>

        <section aria-labelledby="b-verdicts" id="verdicts">
          <h2 id="b-verdicts" className="b-title">Waiting for your verdict</h2>
          {waiting.error && !waiting.data ? (
            <p className="quiet" role="alert">Proposals could not load. {errorText(waiting.error)}</p>
          ) : !waiting.data || !reviewing.data ? (
            <p className="quiet">Loading proposals.</p>
          ) : verdictsOpen === 0 ? (
            <p className="quiet">
              Nothing is waiting. The Innovation Agent writes at most one proposal every 20 minutes, and only when the new signals cluster into something it has not proposed before.
            </p>
          ) : (
            <>
              {[...proposedList, ...reviewList].map((p) => (
                <ProposalCard key={p.id} proposal={p} apiKey={apiKey} lifecycle={lifecycle} now={now} onMoved={reloadProposals} />
              ))}
            </>
          )}
        </section>

        <section aria-labelledby="b-new">
          <div className="b-title-row">
            <h2 id="b-new" className="b-title">New since you last looked</h2>
            <button type="button" className="link" onClick={caughtUp}>I am caught up</button>
          </div>
          <p className="quiet">
            {lastSeen === null
              ? `You have not marked yourself caught up in this browser, so this shows the last ${FIRST_VISIT_HOURS} hours.`
              : `Since ${new Date(lastSeen).toLocaleString()}.`}{' '}
            Critical and high only.
            {rememberFailed ? ' This browser would not store the time, so it will forget it on reload.' : ''}
          </p>
          {(critical.error && !critical.data) || (high.error && !high.data) ? (
            <p className="quiet" role="alert">Could not load discoveries. {errorText((critical.error ?? high.error)!)}</p>
          ) : !fresh ? (
            <p className="quiet">Loading discoveries.</p>
          ) : fresh.items.length === 0 ? (
            <p className="quiet">No critical or high discovery has arrived since then.</p>
          ) : (
            <ul className="signals">
              {fresh.items.map((d) => (
                <li key={d.id}>
                  <p className="meta">
                    {d.intelligence_level?.toLowerCase()}, {d.source}, {formatAge(d.discovered_at, now)}
                  </p>
                  <h3 className="signal-title">
                    <a href={d.url} target="_blank" rel="noreferrer noopener">{d.title}</a>
                  </h3>
                  <div className="numerals">
                    <div><b>{score(d.threat_score)}</b><span>threat</span></div>
                    <div><b>{score(d.opportunity_score)}</b><span>opportunity</span></div>
                  </div>
                  {d.reasoning ? (
                    <p className="signal-reason"><span className="quiet">Why it scored this</span> {d.reasoning}</p>
                  ) : (
                    <p className="quiet">The model's reason was not kept for this one. It was scored before reasons were stored.</p>
                  )}
                  {d.recommended_action ? (
                    <p className="signal-reason"><span className="quiet">What the model suggests</span> {d.recommended_action}</p>
                  ) : null}
                  {d.description ? <p className="blurb">{d.description}</p> : null}
                  {apiKey === '' ? (
                    <p className="quiet">Marking and archiving need the admin key. Set it at the top right.</p>
                  ) : (
                    <div className="signal-actions">
                      <MarkControl item={d} apiKey={apiKey} onMarked={reloadDiscoveries} />
                      <ArchiveControl item={d} apiKey={apiKey} onArchived={reloadDiscoveries} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {fresh?.truncated ? (
            <p className="quiet">More arrived than fit in one read. The newest {NEW_PAGE} of each level are shown. Everything is on the Discoveries screen.</p>
          ) : null}
        </section>
      </div>

      <aside className="b-rail" aria-label="What needs you, and the last 24 hours">
        <h2 className="rail-title">Needs you</h2>
        {!ov ? (
          <p className="quiet">Loading.</p>
        ) : needs.length === 0 ? (
          <p className="quiet">Nothing needs you.</p>
        ) : (
          <ul className="needs">
            {needs.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}

        <h2 className="rail-title">Last 24 hours</h2>
        {day ? (
          <ul className="funnel">
            <li><span>Scored</span><b>{day.scored}</b></li>
            <li><span>Critical or high</span><b>{day.urgent}</b></li>
            {ov?.filter ? <li><span>Dropped by the keyword filter</span><b>{ov.filter.dropped}</b></li> : null}
            <li>
              <span>Proposals written</span>
              <b>{made ? `${made.atLeast ? 'at least ' : ''}${made.count}` : '...'}</b>
            </li>
          </ul>
        ) : (
          <p className="quiet">Loading.</p>
        )}
        <p className="quiet">
          {ov?.filter
            ? 'Distinct items the keyword filter dropped. How many items the scanners looked at in total is not counted yet.'
            : 'How many items the scanners looked at, and how many the keyword filter dropped, is not counted on this server yet.'}
        </p>

        <h2 className="rail-title">Scanners</h2>
        <ul className="status">
          {(ov?.latestJobs ?? []).map((job) => (
            <li key={job.source} className={job.status === 'failed' ? 'fail' : undefined}>
              <span>{job.source}</span>
              <span>
                {job.status === 'failed'
                  ? `failing ${formatAge(job.completedAt ?? job.startedAt, now)}`
                  : job.status === 'completed'
                    ? `ok, ${formatAge(job.completedAt ?? job.startedAt, now)}`
                    : job.status}
              </span>
            </li>
          ))}
          {ov && ov.latestJobs.length === 0 ? <li className="quiet">No scans have run yet.</li> : null}
        </ul>

        <p className="quiet rail-note">
          The map of everything scored, with what changed and the tools to archive in bulk, is on the <a href="#/discoveries" className="plain-link">Discoveries</a> screen.
        </p>
      </aside>
    </div>
  );
}
