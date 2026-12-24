import { describe, expect, it } from 'vitest';
import { ApiError, TestResult } from '../../scanners/api';
import { failureOf, healthWords, idProblem, lastRunWords, scheduleWords, summarySentence, testWords } from '../../console/scanners/logic';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const scanner = (over: Record<string, unknown>) => ({
  id: 's', name: 'S', kind: 'api', type: 'api' as const, enabled: true, schedule: '0 * * * *', builtIn: false,
  lastRunAt: null, lastRunStatus: null, health: null, createdAt: at(0), updatedAt: at(0), ...over,
});

describe('scanner sentences', () => {
  it('names a preset schedule and otherwise quotes the cron', () => {
    expect(scheduleWords('*/15 * * * *')).toBe('every 15 minutes');
    expect(scheduleWords(' 0 * * * * ')).toBe('hourly');
    expect(scheduleWords('5 4 * * 1')).toBe('on the cron schedule 5 4 * * 1');
  });
  it('never calls an unchecked scanner healthy', () => {
    expect(healthWords(null, NOW)).toEqual({ text: 'Health has not been checked yet.', failing: false });
    expect(healthWords({ healthy: true, checkedAt: at(5), latencyMs: 120 }, NOW).text).toBe('Healthy, checked 5 min ago, 120 ms.');
    const bad = healthWords({ healthy: false, checkedAt: at(5), message: 'HTTP 403' }, NOW);
    expect(bad).toEqual({ text: 'Unhealthy, checked 5 min ago: HTTP 403', failing: true });
  });
  it('words the last run, including never and failed', () => {
    expect(lastRunWords({ lastRunAt: null, lastRunStatus: null }, NOW).text).toBe('It has not run yet.');
    expect(lastRunWords({ lastRunAt: at(3), lastRunStatus: 'failure' }, NOW)).toEqual({ text: 'Its last run failed 3 min ago.', failing: true });
    expect(lastRunWords({ lastRunAt: at(3), lastRunStatus: 'success' }, NOW).failing).toBe(false);
  });
  it('summarises the list and counts only enabled scanners as unhealthy or failed', () => {
    expect(summarySentence([])).toBe('No scanners are configured.');
    const list = [
      scanner({ id: 'a' }),
      scanner({ id: 'b', health: { healthy: false, checkedAt: at(1) }, lastRunStatus: 'failure', lastRunAt: at(1) }),
      scanner({ id: 'c', enabled: false, health: { healthy: false, checkedAt: at(1) } }),
    ];
    expect(summarySentence(list)).toBe('2 of 3 scanners are enabled, 1 unhealthy, 1 failed their last run.');
    expect(summarySentence([scanner({})])).toBe('1 of 1 scanners are enabled.');
  });
});

describe('ids and failures', () => {
  it('checks the id format and uniqueness', () => {
    expect(idProblem('', new Set())).toBe('');
    expect(idProblem('Bad Id', new Set())).toContain('Lowercase');
    expect(idProblem('taken', new Set(['taken']))).toBe('That ID is already in use.');
    expect(idProblem('acme-releases', new Set())).toBe('');
  });
  it('turns API errors into words and detail lines, and a refused key into one sentence', () => {
    expect(failureOf(new ApiError(400, 'Invalid scanner', [{ path: ['config', 'url'], message: 'Required' }]), 'x')).toEqual({ text: 'Invalid scanner', lines: ['config.url: Required'] });
    expect(failureOf(new ApiError(401, 'Unauthorized'), 'x').text).toBe('The admin key was refused. Set the right key and try again.');
    expect(failureOf(new Error('boom'), 'x')).toEqual({ text: 'boom', lines: [] });
    expect(failureOf('weird', 'fallback')).toEqual({ text: 'fallback', lines: [] });
  });
  it('words a test result, treating a scan error as a failure even when health is fine', () => {
    const base: TestResult = { scannerId: 's', health: { healthy: true, checkedAt: at(0) }, sample: [], totalFound: 4, durationMs: 800 };
    expect(testWords(base)).toEqual({ passed: true, headline: 'Test passed. 4 found in 800 ms.' });
    expect(testWords({ ...base, error: 'timeout' }).passed).toBe(false);
    expect(testWords({ ...base, health: { healthy: false, checkedAt: at(0) } }).headline).toContain('Test failed');
  });
});
