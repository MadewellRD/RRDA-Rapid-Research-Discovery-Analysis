import { ApiError, describeDetails, HealthStatus, ScannerSummary, TestResult, testPassed } from '../../scanners/api';
import { formatAge } from '../app/time';

/** Same rule as the API (SCANNER_ID_PATTERN). The API stays the judge. */
export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{1,99}$/;

export const SCHEDULE_PRESETS: ReadonlyArray<{ label: string; cron: string }> = [
  { label: 'Every 15 minutes', cron: '*/15 * * * *' },
  { label: 'Hourly', cron: '0 * * * *' },
  { label: 'Every 6 hours', cron: '0 */6 * * *' },
  { label: 'Daily at midnight', cron: '0 0 * * *' },
];

/** A preset's name when the cron matches one, otherwise the cron itself. */
export function scheduleWords(cron: string): string {
  const preset = SCHEDULE_PRESETS.find((p) => p.cron === cron.trim());
  return preset ? `${preset.label.charAt(0).toLowerCase()}${preset.label.slice(1)}` : `on the cron schedule ${cron}`;
}

/** Health as a sentence. "Not checked yet" is said as such, never as healthy. */
export function healthWords(health: HealthStatus | null, now: number): { text: string; failing: boolean } {
  if (!health) return { text: 'Health has not been checked yet.', failing: false };
  const when = formatAge(health.checkedAt, now);
  const latency = health.latencyMs !== undefined ? `, ${health.latencyMs} ms` : '';
  if (health.healthy) return { text: `Healthy, checked ${when}${latency}.`, failing: false };
  return { text: `Unhealthy, checked ${when}${health.message ? `: ${health.message}` : '.'}`, failing: true };
}

export function lastRunWords(s: Pick<ScannerSummary, 'lastRunAt' | 'lastRunStatus'>, now: number): { text: string; failing: boolean } {
  if (!s.lastRunAt) return { text: 'It has not run yet.', failing: false };
  const when = formatAge(s.lastRunAt, now);
  if (s.lastRunStatus === 'failure') return { text: `Its last run failed ${when}.`, failing: true };
  if (s.lastRunStatus === 'success') return { text: `Its last run succeeded ${when}.`, failing: false };
  return { text: `It last ran ${when}.`, failing: false };
}

/** One sentence over the whole list. */
export function summarySentence(scanners: ScannerSummary[]): string {
  if (scanners.length === 0) return 'No scanners are configured.';
  const enabled = scanners.filter((s) => s.enabled);
  const unhealthy = enabled.filter((s) => s.health && !s.health.healthy).length;
  const failed = enabled.filter((s) => s.lastRunStatus === 'failure').length;
  const parts = [`${enabled.length} of ${scanners.length} scanners are enabled`];
  if (unhealthy > 0) parts.push(`${unhealthy} unhealthy`);
  if (failed > 0) parts.push(`${failed} failed their last run`);
  return `${parts.join(', ')}.`;
}

/** What the user is told when a scanner request fails: the API's reason, then each detail line. */
export function failureOf(cause: unknown, fallback: string): { text: string; lines: string[] } {
  if (cause instanceof ApiError) {
    if (cause.status === 401 || cause.status === 403) return { text: 'The admin key was refused. Set the right key and try again.', lines: [] };
    return { text: cause.message, lines: describeDetails(cause.details) };
  }
  return { text: cause instanceof Error ? cause.message : fallback, lines: [] };
}

export function testWords(result: TestResult): { passed: boolean; headline: string } {
  const passed = testPassed(result);
  return { passed, headline: `${passed ? 'Test passed' : 'Test failed'}. ${result.totalFound} found in ${result.durationMs} ms.` };
}

export function idProblem(id: string, existing: ReadonlySet<string>): string {
  if (!id) return '';
  if (!ID_PATTERN.test(id)) return 'Lowercase letters, digits, - and _; 2 to 100 characters.';
  if (existing.has(id)) return 'That ID is already in use.';
  return '';
}
