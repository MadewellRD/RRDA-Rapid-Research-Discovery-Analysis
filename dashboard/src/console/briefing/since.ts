import { DiscoverySummary } from '../api/types';

/** The moment the person last said they were caught up. Stored in this browser only. */
export const LAST_SEEN_KEY = 'rrda_briefing_last_seen';
/** With no stored moment, the briefing looks back this far. */
export const FIRST_VISIT_HOURS = 24;

export function readLastSeen(storage: Pick<Storage, 'getItem'> = window.localStorage): number | null {
  try {
    const raw = storage.getItem(LAST_SEEN_KEY);
    const n = raw === null ? NaN : Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function writeLastSeen(at: number, storage: Pick<Storage, 'setItem'> = window.localStorage): boolean {
  try {
    storage.setItem(LAST_SEEN_KEY, String(at));
    return true;
  } catch {
    return false;
  }
}

/** The start of the window the briefing reports on. */
export function windowStart(lastSeen: number | null, now: number): number {
  return lastSeen ?? now - FIRST_VISIT_HOURS * 3_600_000;
}

const num = (v: string | number | null | undefined) => {
  const n = typeof v === 'string' ? Number.parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : -1;
};

/**
 * CRITICAL and HIGH discoveries stored after `since` that are not archived,
 * highest threat first. `truncated` is true when either page was full and its
 * oldest row is still inside the window, so older ones may be missing.
 */
export function newSince(
  pages: ReadonlyArray<{ items: DiscoverySummary[]; limit: number }>,
  since: number
): { items: DiscoverySummary[]; truncated: boolean } {
  const items: DiscoverySummary[] = [];
  let truncated = false;
  for (const page of pages) {
    const inside = page.items.filter((d) => Date.parse(d.discovered_at) > since && d.status !== 'archived');
    items.push(...inside);
    const oldest = page.items[page.items.length - 1];
    if (page.items.length >= page.limit && oldest && Date.parse(oldest.discovered_at) > since) truncated = true;
  }
  items.sort((a, b) => num(b.threat_score) - num(a.threat_score) || b.id - a.id);
  return { items, truncated };
}
