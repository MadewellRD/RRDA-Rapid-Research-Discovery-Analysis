import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RssFeedScanner, parseFeed, rssConfigSchema, FeedParseError, definition } from '../scanners/RssFeedScanner.js';
import type { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/feeds/${name}`, import.meta.url)), 'utf8');
const RSS = fixture('rss2.xml');
const ATOM = fixture('atom.xml');
const resolver = async () => ['93.184.216.34'];

function record(config: Record<string, unknown>): ScannerConfigRecord {
  return { scannerId: 'eng-blog', kind: 'rss', displayName: 'Eng blog', enabled: true, schedule: '0 * * * *', config, builtIn: false };
}

function scannerFor(body: string, config: Record<string, unknown> = {}, known: string[] = [], status = 200) {
  const scanner = new RssFeedScanner(record({ feedUrl: 'https://blog.example.com/feed.xml', ...config }));
  const lookups: string[][] = [];
  scanner.fetchOptions = { resolver, fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch };
  scanner.knownUrls = async (urls) => {
    lookups.push(urls);
    return new Set(known.filter((k) => urls.includes(k)));
  };
  return { scanner, lookups };
}

describe('parseFeed RSS 2.0 (UPG-07)', () => {
  const feed = parseFeed(RSS, 'https://blog.example.com/feed.xml');

  it('detects format and channel title', () => {
    expect(feed.format).toBe('rss2');
    expect(feed.title).toBe('Example Engineering Blog');
  });

  it('handles CDATA title and description', () => {
    expect(feed.entries[0].title).toBe('Shipping <b>agents</b> & tools');
    expect(feed.entries[0].description).toContain('<em>agent</em>');
    expect(feed.entries[0].categories).toEqual(['AI', 'Agents']);
    expect(feed.entries[0].author).toBe('Jane Doe');
  });

  it('resolves relative links against the channel link and falls back to content:encoded', () => {
    expect(feed.entries[1].link).toBe('https://blog.example.com/posts/relative');
    expect(feed.entries[1].description).toContain('Full body');
  });

  it('parses RFC 822 dates including named zones, and keeps malformed dates raw', () => {
    expect(feed.entries[0].publishedAt).toBe('2026-12-15T10:00:00.000Z');
    expect(feed.entries[1].publishedAt).toBe('2026-12-16T17:30:00.000Z');
    expect(feed.entries[2].publishedAt).toBeUndefined();
    expect(feed.entries[2].rawDate).toBe('sometime last week');
  });

  it('uses a permalink guid when link is absent, and dc:date', () => {
    const guidOnly = feed.entries.find((e) => e.title === 'Guid-only permalink');
    expect(guidOnly?.link).toBe('https://blog.example.com/posts/guid-only');
    expect(guidOnly?.publishedAt).toBe('2026-12-17T08:00:00.000Z');
  });

  it('drops entries with no usable http(s) link', () => {
    const titles = feed.entries.map((e) => e.title);
    expect(titles).not.toContain('No link at all');
    expect(titles).not.toContain('Unsafe scheme');
  });
});

describe('parseFeed Atom (UPG-07)', () => {
  const feed = parseFeed(ATOM, 'https://research.example.org/atom.xml');

  it('detects format, decodes html titles and picks the alternate link resolved via xml:base', () => {
    expect(feed.format).toBe('atom');
    expect(feed.entries[0].title).toBe('Sparse <i>attention</i> at scale');
    expect(feed.entries[0].link).toBe('https://research.example.org/papers/sparse-attention');
    expect(feed.entries[0].author).toBe('A. Researcher, B. Scientist');
    expect(feed.entries[0].categories).toEqual(['cs.LG']);
    expect(feed.entries[0].publishedAt).toBe('2026-12-18T10:00:00.000Z');
  });

  it('honours entry-level xml:base and tolerates malformed updated', () => {
    expect(feed.entries[1].link).toBe('https://mirror.example.net/archive/item-2');
    expect(feed.entries[1].publishedAt).toBeUndefined();
    expect(feed.entries[1].rawDate).toBe('not-a-date');
    expect(feed.entries[1].description).toBe('Plain content body');
  });

  it('falls back to any href when no alternate link exists', () => {
    expect(feed.entries[2].link).toBe('https://research.example.org/entries/3');
  });
});

describe('parseFeed rejection paths (UPG-07)', () => {
  it('refuses DTD entity declarations', () => {
    const bomb = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><rss><channel><item><title>&b;</title></item></channel></rss>';
    expect(() => parseFeed(bomb, 'https://x.test/')).toThrow('DTD entities');
  });

  it('rejects unsupported documents', () => {
    expect(() => parseFeed('<html><body>nope</body></html>', 'https://x.test/')).toThrow(FeedParseError);
    expect(() => parseFeed('<rss version="2.0"></rss>', 'https://x.test/')).toThrow('no <channel>');
  });
});

describe('RssFeedScanner (UPG-07)', () => {
  it('maps entries to Discovery objects with plain-text fields and metadata', async () => {
    const { scanner } = scannerFor(RSS);
    const results = await scanner.scan();
    expect(results.map((r) => r.url)).toEqual([
      'https://blog.example.com/posts/agents',
      'https://blog.example.com/posts/relative',
      'https://blog.example.com/posts/broken-date',
      'https://blog.example.com/posts/guid-only',
    ]);
    expect(results[0]).toMatchObject({
      source: 'rss:eng-blog',
      sourceId: 'https://blog.example.com/posts/agents',
      title: 'Shipping agents & tools',
      description: 'We built an agent runtime.',
    });
    expect(results[0].metadata).toMatchObject({ scannerKind: 'rss', feedFormat: 'rss2', publishedAt: '2026-12-15T10:00:00.000Z', author: 'Jane Doe' });
    expect(results[2].metadata.rawDate).toBe('sometime last week');
  });

  it('deduplicates against URLs already stored in the database', async () => {
    const { scanner, lookups } = scannerFor(RSS, {}, ['https://blog.example.com/posts/agents']);
    const results = await scanner.scan();
    expect(lookups).toHaveLength(1);
    expect(results.map((r) => r.url)).not.toContain('https://blog.example.com/posts/agents');
    expect(results).toHaveLength(3);
  });

  it('continues without DB dedup when the lookup fails', async () => {
    const { scanner } = scannerFor(RSS);
    scanner.knownUrls = async () => {
      throw new Error('db down');
    };
    expect(await scanner.scan()).toHaveLength(4);
  });

  it('applies titleFilter (case-insensitive) and maxItems', async () => {
    const { scanner } = scannerFor(RSS, { titleFilter: 'POST' });
    expect((await scanner.scan()).map((r) => r.title)).toEqual(['Relative link post', 'Broken date post']);
    const { scanner: capped } = scannerFor(ATOM, { maxItems: 2 });
    expect(await capped.scan()).toHaveLength(2);
  });

  it('throws on HTTP failure so the run is recorded as failed', async () => {
    const { scanner } = scannerFor('gone', {}, [], 410);
    await expect(scanner.scan()).rejects.toThrow('HTTP 410');
  });

  it('refuses feeds on private addresses', async () => {
    const scanner = new RssFeedScanner(record({ feedUrl: 'http://192.168.1.10/rss' }));
    scanner.fetchOptions = { fetchImpl: (async () => new Response(RSS)) as unknown as typeof fetch };
    await expect(scanner.scan()).rejects.toThrow('non-public');
  });

  it('healthCheck reports format and entry count', async () => {
    const { scanner } = scannerFor(ATOM);
    const health = await scanner.healthCheck();
    expect(health.healthy).toBe(true);
    expect(health.message).toBe('atom feed, 3 entries');
    const { scanner: broken } = scannerFor('<not-a-feed/>');
    expect((await broken.healthCheck()).healthy).toBe(false);
  });

  it('validates config offline', async () => {
    expect(await new RssFeedScanner(record({ feedUrl: 'https://x.test/feed' })).validate()).toBe(true);
    expect(await new RssFeedScanner(record({ feedUrl: 'ftp://x.test/feed' })).validate()).toBe(false);
    expect(await new RssFeedScanner(record({ feedUrl: 'https://x.test/feed', titleFilter: '(' })).validate()).toBe(false);
    expect(await new RssFeedScanner(record({ feedUrl: 'https://x.test/feed', maxItems: 0 })).validate()).toBe(false);
    expect(rssConfigSchema.parse({ feedUrl: 'https://x.test/feed' }).maxItems).toBe(50);
  });

  it('validate() rejects private literals and localhost offline (audit UA-05) and bad cron', async () => {
    for (const feedUrl of ['http://127.0.0.1/rss', 'http://localhost/feed', 'http://[fe80::1]/a', 'http://192.168.0.2/x']) {
      expect(await new RssFeedScanner(record({ feedUrl })).validate(), feedUrl).toBe(false);
    }
    const badCron = new RssFeedScanner({ ...record({ feedUrl: 'https://x.test/feed' }), schedule: '* *' });
    expect(await badCron.validate()).toBe(false);
  });

  it('is registered in SCANNER_KINDS and buildable through the factory', async () => {
    const { getKind, createScanner } = await import('../scanners/ScannerFactory.js');
    expect(getKind('rss')).toBe(definition);
    expect(createScanner(record({ feedUrl: 'https://x.test/feed' }))).toBeInstanceOf(RssFeedScanner);
  });

  it('kind definition matches contract C-2', () => {
    expect(definition.kind).toBe('rss');
    expect(definition.type).toBe('rss');
    expect(definition.create(record({ feedUrl: 'https://x.test/' }))).toBeInstanceOf(RssFeedScanner);
  });
});
