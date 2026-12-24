import { useEffect, useState } from 'react';
import { apiPatch } from '../api/client';
import { Proposal, ProposalMove, ProposalStatus } from '../api/types';
import { formatAge } from '../app/time';
import { writeFailure } from '../app/text';
import { Capability } from '../api/probe';
import { score } from '../app/text';

const STATUS_WORDS: Record<ProposalStatus, string> = {
  proposed: 'New',
  in_review: 'Kept for review',
  accepted: 'Accepted',
  archived: 'Rejected',
};

type Verdict = { to: ProposalStatus; label: string; done: string };

/** The moves the lifecycle allows, as the person would say them. accepted can only follow in_review. */
export function verdictsFor(status: ProposalStatus): Verdict[] {
  if (status === 'proposed') {
    return [
      { to: 'in_review', label: 'Keep for review', done: 'Kept for review.' },
      { to: 'archived', label: 'Reject', done: 'Rejected.' },
    ];
  }
  if (status === 'in_review') {
    return [
      { to: 'accepted', label: 'Accept', done: 'Accepted.' },
      { to: 'archived', label: 'Reject', done: 'Rejected.' },
    ];
  }
  return [];
}

type Props = {
  proposal: Proposal;
  apiKey: string;
  /** Whether this server has the proposal lifecycle (C-12). */
  lifecycle: Capability | null;
  now: number;
  onMoved: () => void;
};

export function ProposalCard({ proposal, apiKey, lifecycle, now, onMoved }: Props) {
  const [note, setNote] = useState('');
  const [confirmReject, setConfirmReject] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const verdicts = verdictsFor(proposal.status);

  useEffect(() => {
    setNote('');
    setConfirmReject(false);
    setFailure(null);
  }, [proposal.id, proposal.status]);

  const move = async (to: ProposalStatus) => {
    setBusy(true);
    setFailure(null);
    try {
      await apiPatch<ProposalMove>(
        `/api/v1/admin/proposals/${proposal.id}`,
        note.trim() ? { status: to, note: note.trim() } : { status: to },
        { apiKey }
      );
      onMoved();
    } catch (cause) {
      setFailure(writeFailure(cause, 'record the verdict'));
      setConfirmReject(false);
    } finally {
      setBusy(false);
    }
  };

  const sources = (proposal.inspiration_sources ?? []).filter((s) => typeof s === 'string' && s.trim() !== '');
  const linked = proposal.evidence ?? [];
  const themes = [...new Set(linked.map((e) => e.theme).filter(Boolean))];

  return (
    <article className="proposal" aria-label={proposal.name}>
      <div className="proposal-head">
        <div>
          <p className="meta">
            {STATUS_WORDS[proposal.status]}, proposed {formatAge(proposal.created_at, now)}
          </p>
          <h3 className="proposal-name">{proposal.name}</h3>
        </div>
        {proposal.novelty_score !== null ? (
          <div className="numeral-block" aria-label={`Novelty ${proposal.novelty_score} out of 10`}>
            <b>{proposal.novelty_score}</b>
            <span>novelty of 10</span>
          </div>
        ) : null}
      </div>
      <p className="proposal-concept">{proposal.concept}</p>
      {proposal.problem_statement ? (
        <p className="proposal-field"><span className="quiet">The problem</span> {proposal.problem_statement}</p>
      ) : null}
      {proposal.target_users ? (
        <p className="proposal-field"><span className="quiet">For</span> {proposal.target_users}</p>
      ) : null}
      {proposal.reasoning ? (
        <p className="proposal-field"><span className="quiet">Why the agent proposed it</span> {proposal.reasoning}</p>
      ) : null}
      {linked.length > 0 ? (
        <div className="proposal-field">
          <p className="quiet">
            The signals the agent was shown when it wrote this{themes.length > 1 ? `, grouped by the cluster it put them in` : ''}.
            {proposal.evidence_count !== undefined && proposal.evidence_count > linked.length
              ? ` ${linked.length} of ${proposal.evidence_count} shown, highest threat first.`
              : ''}
          </p>
          <ul className="evidence">
            {linked.map((e) => (
              <li key={e.id}>
                <a href={e.url} target="_blank" rel="noreferrer noopener">{e.title}</a>
                <span className="quiet">
                  {' '}{e.source}{e.theme ? `, ${e.theme}` : ''}, threat {score(e.threat)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {sources.length > 0 ? (
        <div className="proposal-field">
          <p className="quiet">
            {linked.length > 0
              ? 'What the agent wrote as its inspiration, in its own words.'
              : 'What the agent says inspired it. Free text. This proposal predates the recorded link to discoveries.'}
          </p>
          <ul className="evidence">
            {sources.map((s, i) => (
              <li key={`${i}-${s}`}>{s}</li>
            ))}
          </ul>
        </div>
      ) : linked.length === 0 ? (
        <p className="quiet">The agent cited no inspiration for this one.</p>
      ) : null}

      {verdicts.length === 0 ? null : lifecycle === 'absent' ? (
        <p className="quiet">Giving a verdict needs the proposal lifecycle API (C-12), which this server does not have yet.</p>
      ) : lifecycle === 'unreachable' ? (
        <p className="quiet">The API could not be reached, so a verdict cannot be recorded now.</p>
      ) : (
        !apiKey ? (
        <p className="quiet">Giving a verdict needs the admin key. Set it at the top right.</p>
      ) : (
        <div className="verdicts">
          <label className="quiet" htmlFor={`note-${proposal.id}`}>Note, optional, up to 500 characters</label>
          <input
            id={`note-${proposal.id}`}
            className="note-input"
            value={note}
            maxLength={500}
            disabled={busy}
            onChange={(e) => setNote(e.target.value)}
          />
          {confirmReject ? (
            <div className="inline">
              <button type="button" className="link danger" disabled={busy} onClick={() => void move('archived')}>
                {busy ? 'Rejecting' : 'Reject for good'}
              </button>
              <button type="button" className="link quiet" disabled={busy} onClick={() => setConfirmReject(false)}>Cancel</button>
              <span className="quiet">A rejected proposal cannot be brought back.</span>
            </div>
          ) : (
            <div className="inline">
              {verdicts.map((v) => (
                <button
                  key={v.to}
                  type="button"
                  className="link"
                  disabled={busy || lifecycle === null}
                  onClick={() => (v.to === 'archived' ? setConfirmReject(true) : void move(v.to))}
                >
                  {busy && v.to !== 'archived' ? 'Saving' : v.label}
                </button>
              ))}
            </div>
          )}
          {failure ? <p className="fail-text" role="alert">{failure}</p> : null}
        </div>
      ))}
    </article>
  );
}
