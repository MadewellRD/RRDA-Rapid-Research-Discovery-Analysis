import logger from '../logger.js';

interface Queryable {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

interface DroppedItem {
  source: string;
  url: string;
  title?: string;
}

/**
 * Record what the keyword filter dropped, one row per distinct item (source and
 * url), counting repeats. The scheduler, the manual scan API and the scan CLI
 * all call this (G-06), so the drop log covers every path. A failure here is
 * logged and never stops the scan: the filter's behaviour does not depend on
 * being recorded.
 */
export async function recordFilterDrops(pool: Queryable, scannerId: string, dropped: DroppedItem[]): Promise<void> {
  const byKey = new Map<string, DroppedItem>();
  for (const d of dropped) byKey.set(`${d.source}\u0000${d.url}`, d);
  const items = [...byKey.values()];
  if (items.length === 0) return;
  try {
    await pool.query(
      `INSERT INTO scan_filter_drops (source, url_md5, url, title, scanner_id)
       SELECT x.source, md5(x.url), x.url, left(x.title, 300), $4::text
       FROM unnest($1::text[], $2::text[], $3::text[]) AS x(source, url, title)
       ON CONFLICT (source, url_md5) DO UPDATE
         SET last_dropped_at = NOW(),
             drop_count = scan_filter_drops.drop_count + 1,
             title = EXCLUDED.title,
             scanner_id = EXCLUDED.scanner_id`,
      [items.map((d) => d.source.slice(0, 100)), items.map((d) => d.url), items.map((d) => d.title ?? ''), scannerId.slice(0, 100)]
    );
  } catch (err) {
    logger.error(`[SCAN] [${scannerId}] could not record ${items.length} filtered items: ${err instanceof Error ? err.message : String(err)}`);
  }
}
