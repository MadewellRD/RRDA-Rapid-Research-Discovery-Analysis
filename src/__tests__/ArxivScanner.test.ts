import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ArxivScanner } from '../scanners/ArxivScanner.js';

// A representative (trimmed) ArXiv Atom API response fixture: two entries,
// one with a single author and one category, one with multiple authors,
// multiple categories, a multi-line summary, and extra <link> tags besides
// the pdf one -- the shapes fast-xml-parser must normalize correctly (GL-10).
const SAMPLE_ARXIV_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
  <title>ArXiv Query</title>
  <entry>
    <id>http://arxiv.org/abs/2301.00001v1</id>
    <updated>2023-01-02T00:00:00Z</updated>
    <published>2023-01-01T00:00:00Z</published>
    <title>A Single-Author Paper
      With a Wrapped Title</title>
    <summary>  This is the abstract.
      It spans multiple lines
      with irregular   spacing.  </summary>
    <author>
      <name>Ada Lovelace</name>
    </author>
    <link href="http://arxiv.org/abs/2301.00001v1" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2301.00001v1" rel="related" type="application/pdf"/>
    <arxiv:primary_category term="cs.AI" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.AI" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2301.00002v2</id>
    <updated>2023-01-04T00:00:00Z</updated>
    <published>2023-01-03T00:00:00Z</published>
    <title>A Multi-Author Multi-Category Paper</title>
    <summary>A concise abstract.</summary>
    <author><name>Alan Turing</name></author>
    <author><name>Grace Hopper</name></author>
    <link href="http://arxiv.org/abs/2301.00002v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2301.00002v2" rel="related" type="application/pdf"/>
    <arxiv:primary_category term="cs.LG" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.LG" scheme="http://arxiv.org/schemas/atom"/>
    <category term="cs.SE" scheme="http://arxiv.org/schemas/atom"/>
  </entry>
</feed>`;

const EMPTY_ARXIV_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>ArXiv Query</title>
</feed>`;

function mockXmlResponse(xml: string) {
  return { text: async () => xml } as unknown as Response;
}

describe('ArxivScanner XML parsing (GL-10)', () => {
  let scanner: ArxivScanner;

  beforeEach(() => {
    scanner = new ArxivScanner();
    vi.spyOn(scanner as any, 'sleep').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('requests export.arxiv.org over HTTPS', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockXmlResponse(EMPTY_ARXIV_RESPONSE));
    vi.stubGlobal('fetch', fetchMock);

    await scanner.searchByKeywords(['test'], 5);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl.startsWith('https://export.arxiv.org/api/query')).toBe(true);
  });

  it('parses a sample ArXiv response fixture into well-formed Discovery records', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockXmlResponse(SAMPLE_ARXIV_RESPONSE));
    vi.stubGlobal('fetch', fetchMock);

    const discoveries = await scanner.searchByKeywords(['quantum computing'], 20);

    expect(discoveries).toHaveLength(2);

    const [first, second] = discoveries;

    expect(first.sourceId).toBe('http://arxiv.org/abs/2301.00001v1');
    expect(first.url).toBe('http://arxiv.org/pdf/2301.00001v1');
    expect(first.title).toBe('A Single-Author Paper With a Wrapped Title');
    expect(first.description).toBe('This is the abstract. It spans multiple lines with irregular spacing.');
    expect(first.metadata?.authors).toEqual(['Ada Lovelace']);
    expect(first.metadata?.categories).toEqual(['cs.AI']);
    expect(first.metadata?.matchedKeyword).toBe('quantum computing');

    expect(second.sourceId).toBe('http://arxiv.org/abs/2301.00002v2');
    expect(second.url).toBe('http://arxiv.org/pdf/2301.00002v2');
    expect(second.metadata?.authors).toEqual(['Alan Turing', 'Grace Hopper']);
    expect(second.metadata?.categories).toEqual(['cs.LG', 'cs.SE']);
  });

  it('returns an empty array for a feed with no entries, without throwing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockXmlResponse(EMPTY_ARXIV_RESPONSE));
    vi.stubGlobal('fetch', fetchMock);

    await expect(scanner.searchByKeywords(['nothing-matches'], 5)).resolves.toEqual([]);
  });

  it('scanCategories() tags each result with its primaryCategory and requests over HTTPS', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockXmlResponse(SAMPLE_ARXIV_RESPONSE));
    vi.stubGlobal('fetch', fetchMock);

    const discoveries = await scanner.scanCategories({ categories: ['cs.AI'], maxResults: 10 });

    expect(discoveries).toHaveLength(2);
    expect(discoveries[0].source).toBe('arxiv_category');
    expect(discoveries[0].metadata?.primaryCategory).toBe('cs.AI');

    const calledUrl = fetchMock.mock.calls[0][0] as string;
    expect(calledUrl.startsWith('https://export.arxiv.org/api/query')).toBe(true);
  });
});
