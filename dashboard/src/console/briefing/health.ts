import { CYCLE_OUTCOMES, CycleOutcome, Overview, Proposal, ScanJob } from '../api/types';
import { formatAge } from '../app/time';

/**
 * The health of the system as sentences, built only from what the API
 * reports. Anything the system does not record is said to be unrecorded, so
 * a quiet part is never mistaken for a healthy one.
 */

export type Sentence = {
  text: string;
  /** True when the sentence reports something broken. */
  failing?: boolean;
  /** True when the sentence names information the system does not record yet. */
  gap?: boolean;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function scannerSentences(jobs: ScanJob[], now: number): Sentence[] {
  if (jobs.length === 0) return [{ text: 'No scan has run yet.' }];
  const failed = jobs.filter((j) => j.status === 'failed');
  const sentences: Sentence[] = [];
  if (failed.length === 0) {
    sentences.push({ text: `${jobs.length === 1 ? 'The scanner' : `All ${jobs.length} scanners`} finished the last run without an error.` });
  } else {
    const ok = jobs.length - failed.length;
    sentences.push({
      text: ok === 0 ? `Every scanner failed its last run.` : `${ok} of ${jobs.length} scanners finished the last run without an error.`,
      failing: ok === 0,
    });
    for (const job of failed) {
      sentences.push({ text: `${job.source} failed ${formatAge(job.completedAt ?? job.startedAt, now)}: ${job.error ?? 'no error text was recorded'}.`, failing: true });
    }
  }
  return sentences;
}

export function scoringSentences(overview: Overview, queueKnown: boolean): Sentence[] {
  const sentences: Sentence[] = [];
  const unscored = overview.totals.unscored;
  sentences.push({
    text: unscored === 0 ? 'Every stored discovery has a score.' : `${plural(unscored, 'stored discovery has', 'stored discoveries have')} no score.`,
  });
  if (!queueKnown) {
    sentences.push({ text: 'How many are waiting for the model is not reported yet. That needs the assessment queue (UPG-08).', gap: true });
  }
  return sentences;
}

export function verdictSentence(waiting: number, inReview: number): Sentence {
  if (waiting === 0 && inReview === 0) return { text: 'No proposal is waiting for your verdict.' };
  const parts = [] as string[];
  if (waiting > 0) parts.push(`${plural(waiting, 'proposal is', 'proposals are')} waiting for a first look`);
  if (inReview > 0) parts.push(`${plural(inReview, 'is', 'are')} kept for review`);
  return { text: `${parts.join(' and ')}.` };
}

/** Said when the server does not record agent cycles at all (before stage 4). */
export const AGENT_GAP: Sentence = {
  text: 'This server does not record what the Innovation Agent did in each cycle, so a quiet agent and a broken one look the same here.',
  gap: true,
};

const OUTCOME_PHRASE: Record<CycleOutcome, string> = {
  proposed: 'wrote a proposal',
  insufficient_signals: 'had too few signals',
  no_concept: 'found nothing new',
  duplicate: 'repeated an earlier proposal',
  failed: 'failed',
};

const windowPhrase = (days: number) => (days === 1 ? 'last 24 hours' : `last ${days} days`);

/** What the Innovation Agent did, from the cycles the server recorded. */
export function agentSentences(overview: Overview, now: number): Sentence[] {
  const agent = overview.agent;
  if (!agent) return [AGENT_GAP];
  const span = windowPhrase(overview.windowDays);
  const last = agent.lastCycle;
  if (agent.cycles === 0) {
    return [
      last
        ? { text: `The Innovation Agent recorded no cycle in the ${span}. Its last one was ${formatAge(last.finishedAt, now)}: ${OUTCOME_PHRASE[last.outcome]}.`, failing: true }
        : { text: 'No Innovation Agent cycle has been recorded yet. It records one after every 20 minute run.' },
    ];
  }
  const parts = CYCLE_OUTCOMES.filter((o) => agent.byOutcome[o] > 0).map((o) => `${agent.byOutcome[o]} ${OUTCOME_PHRASE[o]}`);
  const sentences: Sentence[] = [
    { text: `The Innovation Agent ran ${plural(agent.cycles, 'cycle', 'cycles')} in the ${span}: ${parts.join(', ')}.`, failing: agent.byOutcome.failed === agent.cycles },
  ];
  if (last && last.outcome === 'failed') {
    sentences.push({ text: `Its last cycle failed ${formatAge(last.finishedAt, now)}: ${last.error ?? 'no error text was recorded'}.`, failing: true });
  } else if (last && last.outcome !== 'proposed' && last.reason) {
    sentences.push({ text: `Its last cycle ${OUTCOME_PHRASE[last.outcome]} ${formatAge(last.finishedAt, now)}: ${last.reason}.` });
  }
  return sentences;
}

/** Proposals created in the last 24 hours, and whether the list may have been cut off before it reached back that far. */
export function proposalsInLastDay(proposals: Proposal[], now: number, listLimit: number): { count: number; atLeast: boolean } {
  const cutoff = now - 24 * 3_600_000;
  const count = proposals.filter((p) => Date.parse(p.created_at) >= cutoff).length;
  const oldest = proposals.length ? Date.parse(proposals[proposals.length - 1].created_at) : Infinity;
  return { count, atLeast: proposals.length >= listLimit && oldest >= cutoff };
}
