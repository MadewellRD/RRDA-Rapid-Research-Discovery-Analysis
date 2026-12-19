import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import logger from '../logger.js';
import { getPool } from '../database/pool.js';
import type { Discovery } from '../types/index.js';
import type { HealthStatus, ScannerConfigRecord, ScannerType } from './ScannerPlugin.js';
import type { ScannerKindDefinition } from './ScannerFactory.js';
import { BaseScannerPlugin, probeHealth } from './BaseScannerPlugin.js';
import { assertUrlOffline, assertUrlShape } from './support/networkGuard.js';
import { safeFetch, type SafeFetchOptions } from './support/safeFetch.js';
import {
  DESCRIPTION_MAX,
  SOURCE_ID_MAX,
  SOURCE_LABEL_PATTERN,
  deriveSource,
  parseLooseDate,
  resolveHttpUrl,
  toPlainText,
  truncate,
} from './support/discoveryFields.js';

/**
 * UPG-07: RSS 2.0 / Atom 1.0 feed scanner (kind 'rss').
 *
 * - Parses with fast-xml-parser; CDATA sections, namespaced elements
 *   (content:encoded, dc:date, atom:link) and Atom text constructs handled.
 * - Links resolved against entry/feed xml:base, then the feed's own site
 *   link, then the feed URL, so relative links become absolute.
 * - Dates: pubDate, Atom published/updated, dc:date; malformed dates are kept
 *   as metadata.rawDate and never fail the scan.
 * - Dedup: within the feed by URL, then against discoveries.url in the DB
 *   (any source), so the same article from two feeds is stored once.
 * - Documents declaring DTD entities are refused (entity-expansion defence).
 */

export const RSS_KIND = 'rss';

export type KnownUrlLookup = (urls: string[]) => Promise<Set<string>>;

/** Default dedup lookup: which of these URLs already exist in discoveries. */
export const dbKnownUrlLookup: KnownUrlLookup = async (urls) => {
  if (urls.length === 0) return new Set();
  const result = await getPool().query<{ url: string }>('SELECT DISTINCT url FROM discoveries WHERE url = ANY($1::text[])', [urls]);
  return new Set(result.rows.map((r) => r.url));
};

function compilesAsRegex(value: string): boolean {
  try {
    new RegExp(value, 'i');
    return true;
  } catch {
    return false;
  }
}

export const rssConfigSchema = z.strictObject({
  feedUrl: z
    .string()
    .max(2048)
    .superRefine((value, ctx) => {
      try {
        assertUrlShape(value);
      } catch (err: any) {
        ctx.addIssue({ code: 'custom', message: err.message });
      }
    }),
  maxItems: z.number().int().min(1).max(500).default(50),
  titleFilter: z.string().min(1).max(200).refine(compilesAsRegex, 'titleFilter is not a valid regular expression').optional(),
  timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
  source: z.string().regex(SOURCE_LABEL_PATTERN, 'lowercase letters, digits, _ : . - ; max 50 chars').optional(),
});

export type RssConfig = z.output<typeof rssConfigSchema>;

export interface FeedEntry {
  title: string;
  link: string;
  description?: string;
  guid?: string;
  publishedAt?: string;
  rawDate?: string;
  author?: string;
  categories: string[];
}

export interface ParsedFeed {
  format: 'rss2' | 'atom';
  title?: string;
  entries: FeedEntry[];
}

const ARRAY_TAGS = new Set(['item', 'entry', 'link', 'category', 'atom:link', 'author']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => ARRAY_TAGS.has(name),
});

/** Text content of an element that may be a string, a {#text} object or absent. */
function text(node: unknown): string | undefined {
  if (node === undefined || node === null) return undefined;
  if (typeof node === 'string') return node.trim() || undefined;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return text(node[0]);
  if (typeof node === 'object') {
    const t = (node as Record<string, unknown>)['#text'];
    if (t !== undefined) return text(t);
  }
  return undefined;
}

function attr(node: unknown, name: string): string | undefined {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    const v = (node as Record<string, unknown>)[`@_${name}`];
    return typeof v === 'string' ? v : undefined;
  }
  return undefined;
}

function asArray(v: unknown): unknown[] {
  if (v === undefined || v === null) return [];
  return Array.isArray(v) ? v : [v];
}

function joinBase(base: string, xmlBase: string | undefined): string {
  if (!xmlBase) return base;
  try {
    return new URL(xmlBase, base).toString();
  } catch {
    return base;
  }
}

/** Picks the Atom link: rel="alternate" or no rel first, then any href. */
function atomLink(links: unknown[]): string | undefined {
  const withHref = links.filter((l) => attr(l, 'href'));
  const alt = withHref.find((l) => {
    const rel = attr(l, 'rel');
    return rel === undefined || rel === 'alternate';
  });
  return attr(alt ?? withHref[0], 'href');
}

export class FeedParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedParseError';
  }
}

/** Parses RSS 2.0 or Atom XML into normalized entries with absolute links. */
export function parseFeed(xml: string, feedUrl: string): ParsedFeed {
  if (/<!ENTITY/i.test(xml)) throw new FeedParseError('Feed declares DTD entities; refused');
  let doc: Record<string, any>;
  try {
    doc = parser.parse(xml);
  } catch (err: any) {
    throw new FeedParseError(`Malformed XML: ${err?.message ?? err}`);
  }

  if (doc.rss) {
    const channel = Array.isArray(doc.rss.channel) ? doc.rss.channel[0] : doc.rss.channel;
    if (!channel) throw new FeedParseError('RSS document has no <channel>');
    const channelLink = asArray(channel.link).map(text).find((l) => l && /^https?:/i.test(l));
    const base = channelLink ? joinBase(feedUrl, channelLink) : feedUrl;
    const entries: FeedEntry[] = [];
    for (const item of asArray(channel.item) as Record<string, any>[]) {
      const title = text(item.title);
      const guid = text(item.guid);
      const guidIsLink = attr(item.guid, 'isPermaLink') !== 'false' && guid && /^https?:/i.test(guid);
      const rawLink = asArray(item.link).map(text).find(Boolean) ?? atomLink(asArray(item['atom:link'])) ?? (guidIsLink ? guid : undefined);
      const link = rawLink ? resolveHttpUrl(rawLink, base) : null;
      if (!title || !link) continue;
      const rawDate = text(item.pubDate) ?? text(item['dc:date']);
      entries.push({
        title,
        link,
        description: text(item.description) ?? text(item['content:encoded']),
        guid,
        publishedAt: parseLooseDate(rawDate) ?? undefined,
        rawDate,
        author: text(item.author) ?? text(item['dc:creator']),
        categories: asArray(item.category).map(text).filter((c): c is string => Boolean(c)),
      });
    }
    return { format: 'rss2', title: text(channel.title), entries };
  }

  if (doc.feed) {
    const feed = doc.feed as Record<string, any>;
    const feedBase = joinBase(feedUrl, attr(feed, 'xml:base'));
    const siteLink = atomLink(asArray(feed.link));
    const base = siteLink ? resolveHttpUrl(siteLink, feedBase) ?? feedBase : feedBase;
    const entries: FeedEntry[] = [];
    for (const entry of asArray(feed.entry) as Record<string, any>[]) {
      const entryBase = joinBase(base, attr(entry, 'xml:base'));
      const title = text(entry.title);
      const rawLink = atomLink(asArray(entry.link));
      const link = rawLink ? resolveHttpUrl(rawLink, entryBase) : null;
      if (!title || !link) continue;
      const rawDate = text(entry.published) ?? text(entry.updated);
      const authors = asArray(entry.author).map((a) => text((a as Record<string, unknown>)?.name)).filter(Boolean);
      entries.push({
        title,
        link,
        description: text(entry.summary) ?? text(entry.content),
        guid: text(entry.id),
        publishedAt: parseLooseDate(rawDate) ?? undefined,
        rawDate,
        author: authors.length > 0 ? authors.join(', ') : undefined,
        categories: asArray(entry.category).map((c) => attr(c, 'term') ?? text(c)).filter((c): c is string => Boolean(c)),
      });
    }
    return { format: 'atom', title: text(feed.title), entries };
  }

  throw new FeedParseError('Unsupported feed format (expected RSS 2.0 <rss> or Atom <feed>)');
}

export class RssFeedScanner extends BaseScannerPlugin<RssConfig> {
  readonly type: ScannerType = 'rss';

  /** Injection points for tests. */
  fetchOptions: Pick<SafeFetchOptions, 'fetchImpl' | 'resolver'> = {};
  knownUrls: KnownUrlLookup = dbKnownUrlLookup;

  constructor(record: ScannerConfigRecord) {
    super(record, rssConfigSchema);
  }

  /** Offline validation (contract C-1): schema and cron (base class) plus URL policy without DNS (audit UA-05). */
  async validate(): Promise<boolean> {
    return (await super.validate()) && this.validationErrors().length === 0;
  }

  validationErrors(): string[] {
    const parsed = rssConfigSchema.safeParse(this.config);
    if (!parsed.success) return parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    try {
      assertUrlOffline(parsed.data.feedUrl);
      return [];
    } catch (err: any) {
      return [`feedUrl: ${err.message}`];
    }
  }

  async scan(): Promise<Discovery[]> {
    const cfg = this.settings;
    const feed = await this.fetchFeed(cfg);
    const filter = cfg.titleFilter ? new RegExp(cfg.titleFilter, 'i') : null;
    const source = cfg.source ?? deriveSource(RSS_KIND, this.id);

    const candidates: Discovery[] = [];
    const seen = new Set<string>();
    for (const entry of feed.entries) {
      const title = toPlainText(entry.title);
      if (!title || seen.has(entry.link)) continue;
      if (filter && !filter.test(title)) continue;
      seen.add(entry.link);
      const metadata: Record<string, unknown> = {
        scannerId: this.id,
        scannerKind: RSS_KIND,
        feedUrl: cfg.feedUrl,
        feedTitle: feed.title,
        feedFormat: feed.format,
        categories: entry.categories,
      };
      if (entry.author) metadata.author = entry.author;
      if (entry.publishedAt) metadata.publishedAt = entry.publishedAt;
      else if (entry.rawDate) metadata.rawDate = entry.rawDate;
      candidates.push({
        source,
        sourceId: truncate(entry.guid ?? entry.link, SOURCE_ID_MAX),
        url: entry.link,
        title: truncate(title, 1000),
        description: entry.description ? truncate(toPlainText(entry.description), DESCRIPTION_MAX) || undefined : undefined,
        metadata,
      });
      if (candidates.length >= cfg.maxItems) break;
    }

    let known = new Set<string>();
    try {
      known = await this.knownUrls(candidates.map((c) => c.url));
    } catch (err: any) {
      logger.warn({ scannerId: this.id, err: err?.message ?? String(err) }, 'RSS dedup lookup failed; relying on store-level conflict handling');
    }
    const fresh = candidates.filter((c) => !known.has(c.url));
    logger.info({ scannerId: this.id, entries: feed.entries.length, fresh: fresh.length, duplicates: candidates.length - fresh.length }, 'RSS scan complete');
    return fresh;
  }

  async healthCheck(): Promise<HealthStatus> {
    const errors = this.validationErrors();
    if (errors.length > 0) {
      return { healthy: false, checkedAt: new Date().toISOString(), message: `Invalid config: ${errors.join('; ')}` };
    }
    return probeHealth(async () => {
      const feed = await this.fetchFeed(this.settings);
      return `${feed.format} feed, ${feed.entries.length} entries`;
    });
  }

  private async fetchFeed(cfg: RssConfig): Promise<ParsedFeed> {
    const res = await safeFetch(
      cfg.feedUrl,
      { method: 'GET', headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8' } },
      { timeoutMs: cfg.timeoutMs, ...this.fetchOptions }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(res.url).host}`);
    return parseFeed(res.body, res.url);
  }
}

export const definition: ScannerKindDefinition = {
  kind: RSS_KIND,
  type: 'rss',
  displayName: 'RSS / Atom feed',
  builtIn: false,
  configSchema: rssConfigSchema as unknown as ScannerKindDefinition['configSchema'],
  create: (record) => new RssFeedScanner(record),
};
