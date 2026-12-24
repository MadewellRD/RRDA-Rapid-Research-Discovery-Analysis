import { LedgerEvent, ScanJob, SourceStatus } from '../api/types';
import { formatAge } from '../app/time';

const PROPOSAL_WORDS: Record<string, string> = { proposed: 'waiting', in_review: 'kept for review', accepted: 'accepted', archived: 'rejected' };
const OUTCOME_WORDS: Record<string, string> = {
  proposed: 'wrote a proposal',
  insufficient_signals: 'had too few signals',
  no_concept: 'found nothing new',
  duplicate: 'repeated an earlier proposal',
  failed: 'failed',
};

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const withNote = (line: string, note: unknown) => (text(note) ? `${line}: ${text(note)}` : `${line}.`);

/** One ledger line in words. Secrets are never shown: the API already nulls their values. */
export function eventLine(e: LedgerEvent): { text: string; failing: boolean } {
  const d = e.detail;
  switch (e.type) {
    case 'discovery.mark': {
      const to = text(d.newState);
      return { text: withNote(to === 'review' ? `Discovery ${e.subjectId} marked for review` : `Review mark cleared on discovery ${e.subjectId}`, d.note), failing: false };
    }
    case 'discovery.archive':
      return { text: withNote(`Discovery ${e.subjectId} archived`, d.note), failing: false };
    case 'proposal.status': {
      const from = PROPOSAL_WORDS[String(d.previousStatus)] ?? String(d.previousStatus);
      const to = PROPOSAL_WORDS[String(d.newStatus)] ?? String(d.newStatus);
      return { text: withNote(`Proposal ${e.subjectId} moved from ${from} to ${to}`, d.note), failing: false };
    }
    case 'config.change': {
      const actor = text(d.actor) ?? 'someone';
      if (d.secret === true) return { text: `Secret ${e.subjectId} ${d.action === 'reset' ? 'removed' : 'replaced'} by ${actor}.`, failing: false };
      if (d.action === 'reset') return { text: `Setting ${e.subjectId} reset by ${actor} (was ${text(d.oldValue) ?? 'not set'}).`, failing: false };
      return { text: `Setting ${e.subjectId} changed by ${actor} from ${text(d.oldValue) ?? 'not set'} to ${text(d.newValue) ?? 'not set'}.`, failing: false };
    }
    case 'agent.cycle': {
      const outcome = String(d.outcome);
      const failed = outcome === 'failed';
      const tail = failed ? text(d.error) : text(d.reason);
      const counts = typeof d.considered === 'number' ? ` (${d.considered} considered, ${d.clusters ?? 0} clusters)` : '';
      return { text: `The Innovation Agent ${OUTCOME_WORDS[outcome] ?? outcome}${counts}${tail ? `: ${tail}` : '.'}`, failing: failed };
    }
  }
}

/** Where a ledger subject lives in the console, or null when it has no screen. */
export function subjectHref(e: LedgerEvent): string | null {
  if (e.subjectKind === 'proposal') return '#/proposals';
  if (e.subjectKind === 'setting') return '#/settings';
  if (e.subjectKind === 'discovery') return '#/discoveries';
  return null;
}

export const EVENT_FILTERS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'all', label: 'Everything' },
  { id: 'discovery', label: 'Discoveries' },
  { id: 'proposal', label: 'Proposals' },
  { id: 'config', label: 'Settings' },
  { id: 'agent', label: 'Agent' },
];

export function jobIsActive(job: Pick<ScanJob, 'status'>): boolean {
  return job.status === 'queued' || job.status === 'running';
}

const STATUS_WORDS: Record<ScanJob['status'], string> = { queued: 'queued', running: 'running', completed: 'finished', failed: 'failed' };

export function jobLine(job: ScanJob, now: number): { text: string; failing: boolean; active: boolean } {
  const when = formatAge(job.startedAt, now);
  const counts = job.storedCount !== null && job.discoveredCount !== null ? `, stored ${job.storedCount} of ${job.discoveredCount} found` : job.storedCount !== null ? `, stored ${job.storedCount}` : '';
  const tail = job.status === 'failed' ? `: ${job.error ?? 'no reason was recorded'}` : '.';
  return { text: `${STATUS_WORDS[job.status]} ${when}${counts}${tail}`, failing: job.status === 'failed', active: jobIsActive(job) };
}

/** The sentence at the top: what is running now, else when the last job finished. */
export function opsSummary(jobs: ScanJob[], now: number): string {
  const active = jobs.filter(jobIsActive);
  if (active.length > 0) return `${active.length === 1 ? '1 scan is' : `${active.length} scans are`} running or queued: ${[...new Set(active.map((j) => j.source))].join(', ')}.`;
  const last = jobs[0];
  if (!last) return 'No scan has run yet.';
  return `Nothing is running. The last scan was ${last.source}, ${last.status === 'failed' ? 'failed' : 'finished'} ${formatAge(last.completedAt ?? last.startedAt, now)}.`;
}

/** What is stored from one scanner, in words. Counts are rows in `discoveries`, not items scanned. */
export function storedWords(s: Pick<SourceStatus, 'total_discoveries' | 'recent_discoveries'>): string {
  if (s.total_discoveries === 0) return 'Nothing stored yet.';
  return `${s.total_discoveries.toLocaleString('en-US')} stored, ${s.recent_discoveries.toLocaleString('en-US')} in the last 7 days.`;
}
