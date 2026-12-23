import { describe, expect, it } from 'vitest';
import { AGENT_GAP, agentSentences, proposalsInLastDay, scannerSentences, scoringSentences, verdictSentence } from '../../console/briefing/health';
import { FIRST_VISIT_HOURS, LAST_SEEN_KEY, newSince, readLastSeen, windowStart, writeLastSeen } from '../../console/briefing/since';
import { verdictsFor } from '../../console/screens/ProposalCard';
import type { DiscoverySummary, Overview, Proposal, ScanJob } from '../../console/api/types';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const job = (over: Partial<ScanJob>): ScanJob => ({
  id: 'j', source: 'github', status: 'completed', startedAt: '2026-12-23T11:50:00Z', completedAt: '2026-12-23T11:55:00Z',
  discoveredCount: 3, storedCount: 1, error: null, ...over,
});
const overview = (unscored: number): Overview => ({
  asOf: '', windowDays: 1, totals: { discoveries: 10, unscored },
  window: { byLevel: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NOISE: 0, UNSCORED: 0 }, byStatus: { discovered: 0, analyzed: 0, archived: 0 }, bySource: [] },
  daily: [], latestJobs: [],
});
const disc = (id: number, hoursAgo: number, threat: number, over: Partial<DiscoverySummary> = {}): DiscoverySummary => ({
  id, source: 'github', url: 'u', title: `t${id}`, description: null,
  discovered_at: new Date(NOW - hoursAgo * 3_600_000).toISOString(), intelligence_level: 'HIGH',
  threat_score: String(threat), opportunity_score: '5', status: 'analyzed', ...over,
});

describe('scanner sentences', () => {
  it('says nothing has run when there are no jobs', () => {
    expect(scannerSentences([], NOW)).toEqual([{ text: 'No scan has run yet.' }]);
  });
  it('reports all scanners ok in one sentence', () => {
    expect(scannerSentences([job({}), job({ source: 'arxiv' })], NOW)).toEqual([{ text: 'All 2 scanners finished the last run without an error.' }]);
  });
  it('names each failing scanner with its recorded error', () => {
    const s = scannerSentences([job({}), job({ source: 'reddit', status: 'failed', error: 'Reddit returned HTTP 403' })], NOW);
    expect(s[0].text).toBe('1 of 2 scanners finished the last run without an error.');
    expect(s[1]).toMatchObject({ failing: true });
    expect(s[1].text).toContain('reddit failed');
    expect(s[1].text).toContain('Reddit returned HTTP 403');
  });
  it('says so when a failed job has no error text', () => {
    expect(scannerSentences([job({ status: 'failed', error: null })], NOW).at(-1)!.text).toContain('no error text was recorded');
  });
  it('flags every scanner failing as failing', () => {
    expect(scannerSentences([job({ status: 'failed', error: 'x' })], NOW)[0].failing).toBe(true);
  });
});

describe('scoring and verdict sentences', () => {
  it('counts unscored rows and names the queue gap only when the queue is absent', () => {
    expect(scoringSentences(overview(3), false).map((s) => s.text)).toEqual([
      '3 stored discoveries have no score.',
      'How many are waiting for the model is not reported yet. That needs the assessment queue (UPG-08).',
    ]);
    expect(scoringSentences(overview(1), true).map((s) => s.text)).toEqual(['1 stored discovery has no score.']);
    expect(scoringSentences(overview(0), true)[0].text).toBe('Every stored discovery has a score.');
  });
  it('reads the verdict counts in words', () => {
    expect(verdictSentence(0, 0).text).toBe('No proposal is waiting for your verdict.');
    expect(verdictSentence(2, 1).text).toBe('2 proposals are waiting for a first look and 1 is kept for review.');
  });
  it('states the agent gap', () => {
    expect(AGENT_GAP.gap).toBe(true);
  });
});

describe('agent sentences', () => {
  const base = overview(0);
  const withAgent = (agent: NonNullable<Overview['agent']>): Overview => ({ ...base, agent });
  const zero = { proposed: 0, insufficient_signals: 0, no_concept: 0, duplicate: 0, failed: 0 };
  const cycle = (over: Record<string, unknown>) => ({ startedAt: '2026-12-23T11:00:00Z', finishedAt: '2026-12-23T11:30:00Z', outcome: 'no_concept' as const, reason: 'nothing new', error: null, proposalId: null, ...over });

  it('names the gap on a server that does not record cycles', () => {
    expect(agentSentences(base, NOW)).toEqual([AGENT_GAP]);
  });
  it('says plainly when no cycle has ever been recorded', () => {
    const s = agentSentences(withAgent({ cycles: 0, byOutcome: zero, lastCycle: null }), NOW);
    expect(s).toEqual([{ text: 'No Innovation Agent cycle has been recorded yet. It records one after every 20 minute run.' }]);
  });
  it('flags an agent that recorded nothing in the window but has run before', () => {
    const s = agentSentences(withAgent({ cycles: 0, byOutcome: zero, lastCycle: cycle({ finishedAt: '2026-12-21T12:00:00Z' }) }), NOW);
    expect(s[0]).toMatchObject({ failing: true });
    expect(s[0].text).toContain('recorded no cycle in the last 24 hours');
  });
  it('counts outcomes in a fixed order and gives the last cycle reason', () => {
    const s = agentSentences(withAgent({ cycles: 4, byOutcome: { ...zero, proposed: 1, no_concept: 3 }, lastCycle: cycle({}) }), NOW);
    expect(s[0].text).toBe('The Innovation Agent ran 4 cycles in the last 24 hours: 1 wrote a proposal, 3 found nothing new.');
    expect(s[1].text).toContain('Its last cycle found nothing new');
    expect(s[1].text).toContain('nothing new.');
  });
  it('marks a window where every cycle failed as failing, and quotes the last error', () => {
    const s = agentSentences(withAgent({ cycles: 2, byOutcome: { ...zero, failed: 2 }, lastCycle: cycle({ outcome: 'failed', reason: null, error: 'model unreachable' }) }), NOW);
    expect(s[0].failing).toBe(true);
    expect(s[1]).toMatchObject({ failing: true });
    expect(s[1].text).toContain('model unreachable');
  });
  it('uses the window length in the sentence', () => {
    const s = agentSentences({ ...withAgent({ cycles: 1, byOutcome: { ...zero, proposed: 1 }, lastCycle: cycle({ outcome: 'proposed' }) }), windowDays: 7 }, NOW);
    expect(s[0].text).toBe('The Innovation Agent ran 1 cycle in the last 7 days: 1 wrote a proposal.');
  });
});

describe('proposals in the last day', () => {
  const p = (hoursAgo: number): Proposal => ({
    id: 1, name: 'n', concept: 'c', problem_statement: null, inspiration_sources: null, target_users: null, capabilities: null,
    novelty_score: 5, reasoning: null, status: 'proposed', created_at: new Date(NOW - hoursAgo * 3_600_000).toISOString(),
  });
  it('counts those inside 24 hours', () => {
    expect(proposalsInLastDay([p(1), p(23), p(30)], NOW, 100)).toEqual({ count: 2, atLeast: false });
  });
  it('says at least when a full list is still inside the window at its end', () => {
    expect(proposalsInLastDay([p(1), p(2)], NOW, 2)).toEqual({ count: 2, atLeast: true });
    expect(proposalsInLastDay([p(1), p(30)], NOW, 2)).toEqual({ count: 1, atLeast: false });
  });
});

describe('new since last look', () => {
  it('keeps rows after the cutoff, drops archived, orders by threat then id', () => {
    const since = NOW - 3 * 3_600_000;
    const r = newSince(
      [
        { items: [disc(1, 1, 9), disc(2, 2, 7), disc(3, 5, 9.5)], limit: 100 },
        { items: [disc(4, 1, 7), disc(5, 2, 8, { status: 'archived' })], limit: 100 },
      ],
      since
    );
    expect(r.items.map((d) => d.id)).toEqual([1, 4, 2]);
    expect(r.truncated).toBe(false);
  });
  it('flags truncation only when a full page still reaches inside the window', () => {
    const since = NOW - 10 * 3_600_000;
    expect(newSince([{ items: [disc(1, 1, 5), disc(2, 2, 5)], limit: 2 }], since).truncated).toBe(true);
    expect(newSince([{ items: [disc(1, 1, 5), disc(2, 20, 5)], limit: 2 }], since).truncated).toBe(false);
  });
  it('looks back 24 hours when nothing is stored', () => {
    expect(windowStart(null, NOW)).toBe(NOW - FIRST_VISIT_HOURS * 3_600_000);
    expect(windowStart(123, NOW)).toBe(123);
  });
  it('reads and writes the stored moment, and survives a storage that throws', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(readLastSeen(storage)).toBeNull();
    expect(writeLastSeen(1234, storage)).toBe(true);
    expect(store.get(LAST_SEEN_KEY)).toBe('1234');
    expect(readLastSeen(storage)).toBe(1234);
    store.set(LAST_SEEN_KEY, 'garbage');
    expect(readLastSeen(storage)).toBeNull();
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(readLastSeen(broken)).toBeNull();
    expect(writeLastSeen(1, broken)).toBe(false);
  });
});

describe('verdicts follow the state machine', () => {
  it('offers only legal moves, and accept only after review', () => {
    expect(verdictsFor('proposed').map((v) => v.to)).toEqual(['in_review', 'archived']);
    expect(verdictsFor('in_review').map((v) => v.to)).toEqual(['accepted', 'archived']);
    expect(verdictsFor('accepted')).toEqual([]);
    expect(verdictsFor('archived')).toEqual([]);
  });
});
