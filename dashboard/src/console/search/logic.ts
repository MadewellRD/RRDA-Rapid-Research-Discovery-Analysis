export const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE'] as const;
export const PAGE_SIZE = 25;

export const SORTS: ReadonlyArray<{ id: string; label: string; sort: string; dir: 'asc' | 'desc' }> = [
  { id: 'newest', label: 'Newest first', sort: 'discovered_at', dir: 'desc' },
  { id: 'threat', label: 'Highest threat first', sort: 'threat', dir: 'desc' },
  { id: 'opportunity', label: 'Highest opportunity first', sort: 'opportunity', dir: 'desc' },
];

export type SearchFilters = { text: string; level: string; source: string; sort: string };
export const NO_FILTERS: SearchFilters = { text: '', level: '', source: '', sort: 'newest' };

export type SourceFamily = { family: string; count: number; sources: Array<{ source: string; count: number }> };

/** The exact query string for `GET /api/v1/discoveries`. Empty filters are left out, never sent blank. */
export function searchQuery(f: SearchFilters, page: number): string {
  const q = new URLSearchParams();
  const text = f.text.trim();
  if (text) q.set('query', text);
  if (f.level) q.set('level', f.level);
  if (f.source) q.set('source', f.source);
  const sort = SORTS.find((s) => s.id === f.sort) ?? SORTS[0];
  q.set('sort', sort.sort);
  q.set('dir', sort.dir);
  q.set('page', String(page));
  q.set('limit', String(PAGE_SIZE));
  return q.toString();
}

export function isFiltered(f: SearchFilters): boolean {
  return f.text.trim() !== '' || f.level !== '' || f.source !== '';
}

/** "12 matches" and where the page sits in them, in words. */
export function resultsSentence(total: number, page: number, limit: number, filtered: boolean): string {
  if (total === 0) return filtered ? 'Nothing matches. Loosen a filter.' : 'No discoveries have been stored yet.';
  const first = (page - 1) * limit + 1;
  const last = Math.min(total, page * limit);
  const noun = total === 1 ? 'discovery' : 'discoveries';
  const which = filtered ? 'match' + (total === 1 ? 'es' : '') : 'stored';
  return total <= limit ? `${total} ${noun} ${which}.` : `${first} to ${last} of ${total} ${noun} ${which}.`;
}

export const pageCount = (total: number, limit: number) => Math.max(1, Math.ceil(total / limit));
