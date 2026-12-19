import { describe, it, expect, afterEach } from 'vitest';
import { GenericApiScanner, genericApiConfigSchema, redactGenericApiConfig, definition } from '../scanners/GenericApiScanner.js';
import type { ScannerConfigRecord } from '../scanners/ScannerPlugin.js';

const resolver = async () => ['93.184.216.34'];

function record(config: Record<string, unknown>, id = 'acme-releases'): ScannerConfigRecord {
  return { scannerId: id, kind: 'api', displayName: 'Acme releases', enabled: true, schedule: '0 * * * *', config, builtIn: false };
}

function makeScanner(config: Record<string, unknown>, handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  const scanner = new GenericApiScanner(record(config));
  scanner.fetchOptions = {
    resolver,
    fetchImpl: (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      calls.push({ url: u, init });
      return handler(u, init);
    }) as unknown as typeof fetch,
  };
  return { scanner, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const baseConfig = {
  url: 'https://api.example.com/v1/projects',
  responsePath: '$.data.results',
  fieldMapping: {
    title: '$.name',
    url: '$.links.html',
    description: '$.summary',
    id: '$.id',
    publishedAt: '$.created',
    metadata: { stars: '$.stats.stars', lang: '$.language' },
  },
  requestDelayMs: 0,
};

describe('GenericApiScanner config schema (UPG-06)', () => {
  it('accepts a full config and applies defaults', () => {
    const parsed = genericApiConfigSchema.parse(baseConfig);
    expect(parsed.method).toBe('GET');
    expect(parsed.headers).toEqual({});
    expect(parsed.maxItems).toBe(100);
    expect(parsed.timeoutMs).toBe(15000);
  });

  it('rejects bad URLs, bad JSONPaths, unknown keys, body on GET, managed headers and cursor pagination without cursorPath', () => {
    const bad = [
      { ...baseConfig, url: 'file:///etc/passwd' },
      { ...baseConfig, responsePath: 'data.results' },
      { ...baseConfig, fieldMapping: { ...baseConfig.fieldMapping, title: '$..name' } },
      { ...baseConfig, unexpected: true },
      { ...baseConfig, body: { q: 1 } },
      { ...baseConfig, headers: { Host: 'evil' } },
      { ...baseConfig, headers: { 'bad header': 'x' } },
      { ...baseConfig, pagination: { type: 'cursor', paramName: 'after', pageSize: 10 } },
      { ...baseConfig, source: 'Has Spaces' },
    ];
    for (const cfg of bad) expect(genericApiConfigSchema.safeParse(cfg).success, JSON.stringify(cfg)).toBe(false);
  });

  it('validate() is offline and fails on schema errors and unset secret references', async () => {
    expect(await new GenericApiScanner(record(baseConfig)).validate()).toBe(true);
    expect(await new GenericApiScanner(record({ ...baseConfig, url: 'nope' })).validate()).toBe(false);
    const withRef = { ...baseConfig, headers: { Authorization: 'Bearer ${env:RRDA_TEST_UNSET_TOKEN}' } };
    const scanner = new GenericApiScanner(record(withRef));
    expect(await scanner.validate()).toBe(false);
    expect(scanner.validationErrors()[0]).toContain('RRDA_TEST_UNSET_TOKEN');
  });

  it('validate() rejects private IP literals and localhost offline (audit UA-05) and a bad cron', async () => {
    for (const url of ['http://127.0.0.1/api', 'http://169.254.169.254/latest', 'http://[::1]/x', 'http://localhost:8080/x', 'http://10.1.1.1/']) {
      const scanner = new GenericApiScanner(record({ ...baseConfig, url }));
      expect(await scanner.validate(), url).toBe(false);
      expect(scanner.validationErrors().join(' ')).toContain('internal sources are not permitted');
    }
    const badCron = new GenericApiScanner({ ...record(baseConfig), schedule: 'every hour' });
    expect(await badCron.validate()).toBe(false);
  });

  it('is registered in SCANNER_KINDS and buildable through the factory', async () => {
    const { getKind, createScanner } = await import('../scanners/ScannerFactory.js');
    expect(getKind('api')).toBe(definition);
    expect(createScanner(record(baseConfig))).toBeInstanceOf(GenericApiScanner);
  });

  it('kind definition matches contract C-2', () => {
    expect(definition.kind).toBe('api');
    expect(definition.type).toBe('api');
    expect(definition.builtIn).toBe(false);
    expect(definition.create(record(baseConfig))).toBeInstanceOf(GenericApiScanner);
  });
});

describe('GenericApiScanner extraction (UPG-06)', () => {
  afterEach(() => {
    delete process.env.RRDA_TEST_TOKEN;
  });

  it('maps items through the field mapping into Discovery objects', async () => {
    const { scanner, calls } = makeScanner(baseConfig, () =>
      json({
        data: {
          results: [
            { id: 42, name: 'Alpha', links: { html: 'https://example.com/alpha' }, summary: '<p>Fast &amp; small</p>', created: '2026-12-01T00:00:00Z', stats: { stars: 99 }, language: 'Rust' },
            { id: 43, name: 'Beta', links: { html: '/beta' }, summary: null, created: 'garbage', stats: {} },
            { id: 44, links: { html: 'https://example.com/untitled' } },
            { id: 45, name: 'Bad scheme', links: { html: 'javascript:alert(1)' } },
            { id: 46, name: 'Alpha duplicate', links: { html: 'https://example.com/alpha' } },
          ],
        },
      })
    );
    const results = await scanner.scan();
    expect(calls).toHaveLength(1);
    expect(calls[0].init.method).toBe('GET');
    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({
      source: 'api:acme-releases',
      sourceId: '42',
      url: 'https://example.com/alpha',
      title: 'Alpha',
      description: 'Fast & small',
      metadata: { scannerId: 'acme-releases', scannerKind: 'api', stars: 99, lang: 'Rust', publishedAt: '2026-12-01T00:00:00.000Z' },
    });
    expect(results[1].url).toBe('https://api.example.com/beta');
    expect(results[1].description).toBeUndefined();
    expect(results[1].metadata.publishedAt).toBeUndefined();
  });

  it('honours a custom source label and maxItems', async () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ name: `n${i}`, links: { html: `https://e.com/${i}` } }));
    const { scanner } = makeScanner({ ...baseConfig, source: 'acme', maxItems: 3 }, () => json({ data: { results: items } }));
    const results = await scanner.scan();
    expect(results).toHaveLength(3);
    expect(results.every((d) => d.source === 'acme')).toBe(true);
  });

  it('sends resolved secret headers and a JSON body for POST', async () => {
    process.env.RRDA_TEST_TOKEN = 's3cret';
    const { scanner, calls } = makeScanner(
      { ...baseConfig, method: 'POST', body: { query: 'agents' }, headers: { Authorization: 'Bearer ${env:RRDA_TEST_TOKEN}' } },
      () => json({ data: { results: [] } })
    );
    await scanner.scan();
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer s3cret');
    expect(headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ query: 'agents' });
  });

  it('throws when the first request fails so the run is recorded as a failure', async () => {
    const { scanner } = makeScanner(baseConfig, () => json({ error: 'nope' }, 500));
    await expect(scanner.scan()).rejects.toThrow('HTTP 500');
    const { scanner: s2 } = makeScanner(baseConfig, () => new Response('<html>', { status: 200 }));
    await expect(s2.scan()).rejects.toThrow('not valid JSON');
    const { scanner: s3 } = makeScanner(baseConfig, () => json({ other: [] }));
    await expect(s3.scan()).rejects.toThrow('matched nothing');
  });

  it('refuses to fetch a URL that resolves to a private address', async () => {
    const scanner = new GenericApiScanner(record({ ...baseConfig, url: 'http://10.0.0.8/api' }));
    scanner.fetchOptions = { fetchImpl: (async () => json({})) as unknown as typeof fetch };
    await expect(scanner.scan()).rejects.toThrow('non-public');
  });
});

describe('GenericApiScanner pagination (UPG-06)', () => {
  const pageOf = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i}`, links: { html: `https://e.com/${prefix}${i}` } }));

  it('offset pagination advances by pageSize and stops on a short page', async () => {
    const { scanner, calls } = makeScanner(
      { ...baseConfig, pagination: { type: 'offset', paramName: 'offset', pageSize: 2, pageSizeParam: 'limit', maxPages: 10 } },
      (url) => {
        const offset = Number(url.searchParams.get('offset'));
        return json({ data: { results: offset < 4 ? pageOf(`o${offset}-`, 2) : pageOf(`o${offset}-`, 1) } });
      }
    );
    const results = await scanner.scan();
    expect(calls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '2', '4']);
    expect(calls.every((c) => c.url.searchParams.get('limit') === '2')).toBe(true);
    expect(results).toHaveLength(5);
  });

  it('page pagination starts at startPage and respects maxPages', async () => {
    const { scanner, calls } = makeScanner(
      { ...baseConfig, pagination: { type: 'page', paramName: 'p', pageSize: 2, maxPages: 3 } },
      (url) => json({ data: { results: pageOf(`p${url.searchParams.get('p')}-`, 2) } })
    );
    const results = await scanner.scan();
    expect(calls.map((c) => c.url.searchParams.get('p'))).toEqual(['1', '2', '3']);
    expect(results).toHaveLength(6);
  });

  it('cursor pagination follows cursorPath until it is absent', async () => {
    const pages: Record<string, unknown> = {
      '': { data: { results: pageOf('a', 2), next: 'c1' } },
      c1: { data: { results: pageOf('b', 2), next: 'c2' } },
      c2: { data: { results: pageOf('c', 1) } },
    };
    const { scanner, calls } = makeScanner(
      { ...baseConfig, pagination: { type: 'cursor', paramName: 'after', pageSize: 2, cursorPath: '$.data.next' } },
      (url) => json(pages[url.searchParams.get('after') ?? ''])
    );
    const results = await scanner.scan();
    expect(calls.map((c) => c.url.searchParams.get('after'))).toEqual([null, 'c1', 'c2']);
    expect(results).toHaveLength(5);
  });

  it('puts pagination params in the JSON body for POST', async () => {
    const { scanner, calls } = makeScanner(
      { ...baseConfig, method: 'POST', body: { q: 'x' }, pagination: { type: 'page', paramName: 'page', pageSize: 2, maxPages: 2 } },
      () => json({ data: { results: pageOf('x', 2) } })
    );
    await scanner.scan();
    expect(calls.map((c) => JSON.parse(c.init.body as string))).toEqual([
      { q: 'x', page: 1 },
      { q: 'x', page: 2 },
    ]);
    expect(calls[0].url.search).toBe('');
  });

  it('returns partial results when a later page fails', async () => {
    const { scanner, calls } = makeScanner(
      { ...baseConfig, pagination: { type: 'page', paramName: 'page', pageSize: 2, maxPages: 5 } },
      (url) => (url.searchParams.get('page') === '2' ? json({ error: 'rate limited' }, 429) : json({ data: { results: pageOf('ok', 2) } }))
    );
    const results = await scanner.scan();
    expect(calls).toHaveLength(2);
    expect(results).toHaveLength(2);
  });

  it('waits requestDelayMs between page requests', async () => {
    const { scanner } = makeScanner(
      { ...baseConfig, requestDelayMs: 60, pagination: { type: 'page', paramName: 'page', pageSize: 1, maxPages: 3 } },
      (url) => json({ data: { results: pageOf(`d${url.searchParams.get('page')}`, 1) } })
    );
    const started = Date.now();
    await scanner.scan();
    expect(Date.now() - started).toBeGreaterThanOrEqual(115);
  });
});

describe('GenericApiScanner health and redaction (UPG-06)', () => {
  it('healthCheck reports healthy with item count, unhealthy with the error', async () => {
    const { scanner } = makeScanner(baseConfig, () => json({ data: { results: [{}, {}] } }));
    const ok = await scanner.healthCheck();
    expect(ok.healthy).toBe(true);
    expect(ok.message).toContain('2 item');
    expect(typeof ok.latencyMs).toBe('number');
    const { scanner: bad } = makeScanner(baseConfig, () => json({}, 503));
    const fail = await bad.healthCheck();
    expect(fail.healthy).toBe(false);
    expect(fail.message).toContain('HTTP 503');
  });

  it('redacts literal credential headers but keeps env references and benign headers', () => {
    const out = redactGenericApiConfig({
      ...baseConfig,
      headers: { Authorization: 'Bearer abc', 'X-Api-Key': '${env:ACME_KEY}', Accept: 'application/json', Cookie: 'sid=1' },
    });
    expect(out.headers).toEqual({ Authorization: '••••••••', 'X-Api-Key': '${env:ACME_KEY}', Accept: 'application/json', Cookie: '••••••••' });
  });
});
