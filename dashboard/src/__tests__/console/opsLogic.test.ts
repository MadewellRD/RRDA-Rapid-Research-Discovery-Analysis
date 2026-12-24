import { describe, expect, it } from 'vitest';
import { LedgerEvent, ScanJob } from '../../console/api/types';
import { eventLine, jobLine, opsSummary, storedWords, subjectHref } from '../../console/ops/logic';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const ev = (type: LedgerEvent['type'], subjectKind: LedgerEvent['subjectKind'], subjectId: string, detail: Record<string, unknown>): LedgerEvent => ({ key: 'k', type, at: ago(1), subjectKind, subjectId, detail });
const job = (over: Partial<ScanJob>): ScanJob => ({ id: 'j', source: 'hackernews', status: 'completed', startedAt: ago(10), completedAt: ago(9), discoveredCount: 30, storedCount: 4, error: null, ...over });

describe('eventLine', () => {
  it('says a mark and its note', () => {
    expect(eventLine(ev('discovery.mark', 'discovery', '12', { previousState: 'none', newState: 'review', note: 'check the license' })).text).toBe('Discovery 12 marked for review: check the license');
    expect(eventLine(ev('discovery.mark', 'discovery', '12', { previousState: 'review', newState: 'none', note: null })).text).toBe('Review mark cleared on discovery 12.');
  });
  it('words proposal verdicts, with "archived" said as rejected', () => {
    expect(eventLine(ev('proposal.status', 'proposal', '3', { previousStatus: 'in_review', newStatus: 'archived', note: null })).text).toBe('Proposal 3 moved from kept for review to rejected.');
  });
  it('never shows a secret value, even when one is present', () => {
    const line = eventLine(ev('config.change', 'setting', 'SMTP_PASS', { action: 'set', secret: true, actor: 'admin', oldValue: 'hunter2', newValue: 'hunter3' })).text;
    expect(line).toBe('Secret SMTP_PASS replaced by admin.');
    expect(line).not.toMatch(/hunter/);
  });
  it('shows old and new values of a plain setting', () => {
    expect(eventLine(ev('config.change', 'setting', 'LLM_TIMEOUT_SECONDS', { action: 'set', secret: false, actor: 'admin', oldValue: '600', newValue: '900' })).text)
      .toBe('Setting LLM_TIMEOUT_SECONDS changed by admin from 600 to 900.');
  });
  it('marks a failed agent cycle as failing and quotes the error', () => {
    const line = eventLine(ev('agent.cycle', 'agent', 'innovation', { outcome: 'failed', error: 'model timed out', reason: null, considered: 8, clusters: 2 }));
    expect(line.failing).toBe(true);
    expect(line.text).toBe('The Innovation Agent failed (8 considered, 2 clusters): model timed out');
  });
  it('words the quiet outcomes', () => {
    expect(eventLine(ev('agent.cycle', 'agent', 'innovation', { outcome: 'insufficient_signals', reason: 'only 2 qualifying', considered: 2, clusters: 0 })).text)
      .toBe('The Innovation Agent had too few signals (2 considered, 0 clusters): only 2 qualifying');
  });
});

describe('subjectHref', () => {
  it('links to the screen that owns the subject, and nowhere for the agent', () => {
    expect(subjectHref(ev('proposal.status', 'proposal', '3', {}))).toBe('#/proposals');
    expect(subjectHref(ev('config.change', 'setting', 'X', {}))).toBe('#/settings');
    expect(subjectHref(ev('agent.cycle', 'agent', 'innovation', {}))).toBeNull();
  });
});

describe('jobs', () => {
  it('says counts when both are known', () => {
    expect(jobLine(job({}), NOW).text).toBe('finished 10 min ago, stored 4 of 30 found.');
  });
  it('quotes a failure, and says so when no reason was recorded', () => {
    expect(jobLine(job({ status: 'failed', error: 'HTTP 403', storedCount: null, discoveredCount: null }), NOW)).toMatchObject({ text: 'failed 10 min ago: HTTP 403', failing: true });
    expect(jobLine(job({ status: 'failed', error: null, storedCount: null, discoveredCount: null }), NOW).text).toBe('failed 10 min ago: no reason was recorded');
  });
  it('marks queued and running as active', () => {
    expect(jobLine(job({ status: 'running', storedCount: null, discoveredCount: null }), NOW)).toMatchObject({ text: 'running 10 min ago.', active: true });
  });
  it('summarises what is running, else the last scan', () => {
    expect(opsSummary([job({ status: 'running', source: 'github' }), job({ status: 'queued', source: 'github' })], NOW)).toBe('2 scans are running or queued: github.');
    expect(opsSummary([job({})], NOW)).toBe('Nothing is running. The last scan was hackernews, finished 9 min ago.');
    expect(opsSummary([], NOW)).toBe('No scan has run yet.');
  });
});

describe('storedWords', () => {
  it('says nothing is stored rather than 0 stored', () => {
    expect(storedWords({ total_discoveries: 0, recent_discoveries: 0 })).toBe('Nothing stored yet.');
    expect(storedWords({ total_discoveries: 1234, recent_discoveries: 5 })).toBe('1,234 stored, 5 in the last 7 days.');
  });
});
