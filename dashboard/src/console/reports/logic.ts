import { DeepReport } from '../api/types';
import { formatAge } from '../app/time';

/** Frameworks are stored as a JSON array of names. Anything else is treated as none, not guessed at. */
export function frameworksOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
}

export function sizeWords(r: Pick<DeepReport, 'total_loc' | 'file_count'>): string | null {
  const parts: string[] = [];
  if (r.total_loc !== null && r.total_loc !== undefined) parts.push(`${r.total_loc.toLocaleString('en-US')} lines of code`);
  if (r.file_count !== null && r.file_count !== undefined) parts.push(`${r.file_count.toLocaleString('en-US')} files`);
  return parts.length ? parts.join(' in ') : null;
}

export const LONG_ANALYSIS = 420;

/** The sentence over the whole list. The API returns the newest 20 and says nothing of how many exist. */
export function reportsSummary(reports: DeepReport[], now: number): string {
  if (reports.length === 0) return 'No repository has been analysed in depth yet.';
  const noun = reports.length === 1 ? 'repository' : 'repositories';
  return `${reports.length} ${noun} analysed in depth, the latest ${formatAge(reports[0].analyzed_at, now)}.`;
}
