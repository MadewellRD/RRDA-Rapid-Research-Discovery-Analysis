import { describe, it, expect, afterEach, vi } from 'vitest';
import { createScanner, getKind, listKinds, InvalidScannerConfigError, UnknownScannerKindError } from '../scanners/ScannerFactory.js';
import { GitHubScanner, githubDefaultRecord, buildTrendingQuery, TRENDING_MIN_STARS } from '../scanners/GitHubScanner.js';
import { HackerNewsScanner, hackerNewsDefaultRecord } from '../scanners/HackerNewsScanner.js';
import { RedditScanner, redditDefaultRecord } from '../scanners/RedditScanner.js';
import { ArxivScanner, arxivDefaultRecord } from '../scanners/ArxivScanner.js';
import { SCANNER_TYPES, ScannerConfigRecord } from '../scanners/ScannerPlugin.js';

const BUILT_INS: ScannerConfigRecord[] = [githubDefaultRecord, hackerNewsDefaultRecord, redditDefaultRecord, arxivDefaultRecord];

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function textResponse(status: number, body: string) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/atom+xml' },
    text: async () => body,
  } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ScannerFactory (UPG-01)', () => {
  it('registers exactly the four built-in kinds, each type api and builtIn', () => {
    const builtIns = listKinds().filter((k) => k.builtIn);
    expect(builtIns.map((k) => k.kind).sort()).toEqual(['arxiv', 'github', 'hackernews', 'reddit']);
    for (const def of listKinds()) expect(SCANNER_TYPES).toContain(def.type);
    for (const def of builtIns) expect(def.type).toBe('api');
  });

  it('registers the operator-defined kinds as non-built-in (UPG-06, UPG-07)', () => {
    expect(listKinds().filter((k) => !k.builtIn).map((k) => k.kind).sort()).toEqual(['api', 'rss']);
  });

  it.each(BUILT_INS)('createScanner($kind) builds a ScannerPlugin carrying the record fields', (record) => {
    const scanner = createScanner(record);
    expect(scanner.id).toBe(record.scannerId);
    expect(scanner.name).toBe(record.displayName);
    expect(scanner.schedule).toBe(record.schedule);
    expect(scanner.enabled).toBe(true);
    expect(SCANNER_TYPES).toContain(scanner.type);
    for (const method of ['scan', 'validate', 'healthCheck'] as const) {
      expect(typeof scanner[method]).toBe('function');
    }
  });

  it('applies schema defaults to a partial config', () => {
    const scanner = createScanner({ ...arxivDefaultRecord, scannerId: 'arxiv-math', config: { categories: ['math.CO'] } });
    expect(scanner.config).toEqual({ categories: ['math.CO'], maxResults: 10, keywords: [] });
  });

  it('throws UnknownScannerKindError for an unregistered kind', () => {
    expect(() => createScanner({ ...githubDefaultRecord, kind: 'nope' })).toThrow(UnknownScannerKindError);
    expect(getKind('nope')).toBeUndefined();
  });

  it('throws InvalidScannerConfigError naming the offending field', () => {
    expect(() => createScanner({ ...redditDefaultRecord, config: { subreddits: ['bad name!'] } })).toThrow(InvalidScannerConfigError);
    try {
      createScanner({ ...redditDefaultRecord, config: { subreddits: ['bad name!'] } });
    } catch (error) {
      expect((error as InvalidScannerConfigError).issues[0].path).toEqual(['subreddits', 0]);
    }
  });
});

describe('ScannerPlugin.validate() (UPG-01)', () => {
  it.each(BUILT_INS)('$kind default record validates', async (record) => {
    await expect(createScanner(record).validate()).resolves.toBe(true);
  });

  it('rejects an invalid cron schedule', async () => {
    const scanner = new HackerNewsScanner({ ...hackerNewsDefaultRecord, schedule: 'every hour' });
    await expect(scanner.validate()).resolves.toBe(false);
  });

  it('rejects an invalid config without touching the network', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const scanner = new ArxivScanner({ ...arxivDefaultRecord, config: { categories: [], maxResults: 500 } });
    await expect(scanner.validate()).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('ScannerPlugin.scan() drives the existing scan methods from config (UPG-01)', () => {
  it('GitHub: trending with configured languages, plus keyword search when keywords are set', async () => {
    const scanner = new GitHubScanner({
      ...githubDefaultRecord,
      config: { languages: ['rust'], since: 'weekly', keywords: ['mcp'], minStars: 25 },
    });
    const trending = vi.spyOn(scanner, 'scanTrending').mockResolvedValue([{ source: 'github_trending', url: 'u1', title: 't1' }]);
    const search = vi.spyOn(scanner, 'searchByKeywords').mockResolvedValue([{ source: 'github_search', url: 'u2', title: 't2' }]);
    const result = await scanner.scan();
    expect(trending).toHaveBeenCalledWith({ languages: ['rust'], since: 'weekly', minStars: 25 });
    expect(search).toHaveBeenCalledWith(['mcp'], 25);
    expect(result.map((d) => d.url)).toEqual(['u1', 'u2']);
  });

  describe('GitHub trending honours the since and minStars settings (G-19)', () => {
    const now = new Date('2026-12-23T10:00:00Z');

    it('maps daily, weekly and monthly to a 1, 7 and 30 day creation window', () => {
      expect(buildTrendingQuery('rust', 'daily', 0, now)).toContain('created:>2026-12-22');
      expect(buildTrendingQuery('rust', 'weekly', 0, now)).toContain('created:>2026-12-16');
      expect(buildTrendingQuery('rust', 'monthly', 0, now)).toContain('created:>2026-11-23');
    });

    it('keeps the 50 star floor unless minStars raises it', () => {
      expect(TRENDING_MIN_STARS).toBe(50);
      expect(buildTrendingQuery('go', 'weekly', 10, now)).toContain('stars:>50');
      expect(buildTrendingQuery('go', 'weekly', 200, now)).toContain('stars:>200');
    });

    it('puts the language in the query and defaults to the schema default of daily', () => {
      expect(buildTrendingQuery('typescript', undefined, undefined, now)).toBe('language:typescript created:>2026-12-22 stars:>50');
    });

    it('scanTrending sends the configured window to the search API', async () => {
      vi.stubEnv('GITHUB_TOKEN_1', 'test-token');
      const scanner = new GitHubScanner({ ...githubDefaultRecord, config: { ...githubDefaultRecord.config, since: 'monthly' } });
      const repos = vi.fn().mockResolvedValue({ data: { items: [] } });
      (scanner as unknown as { octokit: unknown }).octokit = { search: { repos } };
      await scanner.scanTrending({ languages: ['rust'], since: 'monthly' });
      const q = repos.mock.calls[0][0].q as string;
      const from = new Date();
      from.setUTCDate(from.getUTCDate() - 30);
      expect(q).toContain(`created:>${from.toISOString().split('T')[0]}`);
    });
  });

  it('GitHub: no keyword pass when keywords are empty (built-in default)', async () => {
    const scanner = new GitHubScanner();
    vi.spyOn(scanner, 'scanTrending').mockResolvedValue([]);
    const search = vi.spyOn(scanner, 'searchByKeywords');
    await scanner.scan();
    expect(search).not.toHaveBeenCalled();
  });

  it('Hacker News: built-in defaults match the pre-UPG-01 scheduler (front page >= 100, Show HN >= 20)', async () => {
    const scanner = new HackerNewsScanner();
    const front = vi.spyOn(scanner, 'scanFrontPage').mockResolvedValue([]);
    const show = vi.spyOn(scanner, 'scanShowHN').mockResolvedValue([]);
    await scanner.scan();
    expect(front).toHaveBeenCalledWith({ minScore: 100 });
    expect(show).toHaveBeenCalledWith(20);
  });

  it('Hacker News: includeShowHN false skips Show HN', async () => {
    const scanner = new HackerNewsScanner({ ...hackerNewsDefaultRecord, config: { includeShowHN: false } });
    vi.spyOn(scanner, 'scanFrontPage').mockResolvedValue([]);
    const show = vi.spyOn(scanner, 'scanShowHN');
    await scanner.scan();
    expect(show).not.toHaveBeenCalled();
  });

  it('Reddit: built-in defaults match the pre-UPG-01 scheduler', async () => {
    const scanner = new RedditScanner();
    const subs = vi.spyOn(scanner, 'scanSubreddits').mockResolvedValue([]);
    await scanner.scan();
    expect(subs).toHaveBeenCalledWith({
      subreddits: ['programming', 'machinelearning', 'devops', 'webdev', 'LocalLLaMA', 'artificial', 'learnprogramming', 'softwaredevelopment'],
      minScore: 150,
      timeFilter: 'day',
    });
  });

  it('ArXiv: built-in defaults match the pre-UPG-01 scheduler, keywords add a search pass', async () => {
    const scanner = new ArxivScanner({ ...arxivDefaultRecord, config: { ...arxivDefaultRecord.config, keywords: ['agents'] } });
    const cats = vi.spyOn(scanner, 'scanCategories').mockResolvedValue([]);
    const search = vi.spyOn(scanner, 'searchByKeywords').mockResolvedValue([]);
    await scanner.scan();
    expect(cats).toHaveBeenCalledWith({ categories: ['cs.AI', 'cs.LG', 'cs.SE', 'cs.CL'], maxResults: 20 });
    expect(search).toHaveBeenCalledWith(['agents'], 20);
  });
});

describe('ScannerPlugin.healthCheck() (UPG-01)', () => {
  it('GitHub: unhealthy with a clear message when no tokens are configured', async () => {
    vi.stubEnv('GITHUB_TOKEN_1', '');
    vi.stubEnv('GITHUB_USERNAME_1', '');
    vi.stubEnv('GITHUB_TOKEN_2', '');
    vi.stubEnv('GITHUB_USERNAME_2', '');
    const health = await new GitHubScanner().healthCheck();
    expect(health.healthy).toBe(false);
    expect(health.message).toMatch(/no GitHub token configured\. Set GITHUB_TOKEN_1/);
    expect(Number.isNaN(Date.parse(health.checkedAt))).toBe(false);
  });

  it('GitHub: a token alone is enough, and a missing token is named as the missing field (DEF-20261222-002)', async () => {
    vi.stubEnv('GITHUB_TOKEN_1', 'token');
    vi.stubEnv('GITHUB_USERNAME_1', '');
    vi.stubEnv('GITHUB_TOKEN_2', '');
    vi.stubEnv('GITHUB_USERNAME_2', '');
    const tokenOnly = new GitHubScanner();
    vi.spyOn(tokenOnly, 'checkRateLimit').mockResolvedValue({ remaining: 4985, limit: 5000, reset: new Date() });
    expect((await tokenOnly.healthCheck()).healthy).toBe(true);

    vi.stubEnv('GITHUB_TOKEN_1', '');
    vi.stubEnv('GITHUB_USERNAME_1', 'rrda-bot-1');
    const usernameOnly = await new GitHubScanner().healthCheck();
    expect(usernameOnly.healthy).toBe(false);
    expect(usernameOnly.message).toContain('GITHUB_USERNAME_1 is set but GITHUB_TOKEN_1 is empty');
    expect(usernameOnly.message).not.toMatch(/tokens configured/);
  });

  it('GitHub: healthy when tokens exist and quota remains, unhealthy when exhausted', async () => {
    vi.stubEnv('GITHUB_TOKEN_1', 'token');
    vi.stubEnv('GITHUB_USERNAME_1', 'user');
    const scanner = new GitHubScanner();
    const rate = vi.spyOn(scanner, 'checkRateLimit');
    rate.mockResolvedValueOnce({ remaining: 4999, limit: 5000, reset: new Date() });
    expect((await scanner.healthCheck()).healthy).toBe(true);
    rate.mockResolvedValueOnce({ remaining: 0, limit: 5000, reset: new Date() });
    const exhausted = await scanner.healthCheck();
    expect(exhausted.healthy).toBe(false);
    expect(exhausted.message).toMatch(/rate limit exhausted/);
  });

  it('Hacker News: healthy on a numeric maxitem, unhealthy on HTTP error', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(200, 42)).mockResolvedValueOnce(jsonResponse(503, {}));
    vi.stubGlobal('fetch', fetchMock);
    const scanner = new HackerNewsScanner();
    const ok = await scanner.healthCheck();
    expect(ok.healthy).toBe(true);
    expect(typeof ok.latencyMs).toBe('number');
    const bad = await scanner.healthCheck();
    expect(bad).toMatchObject({ healthy: false, message: 'Hacker News API returned HTTP 503' });
  });

  it('Reddit: healthy on a JSON listing, unhealthy when the fetch rejects', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse(200, { data: { children: [] } })).mockRejectedValueOnce(new Error('ECONNRESET'));
    vi.stubGlobal('fetch', fetchMock);
    const scanner = new RedditScanner();
    expect((await scanner.healthCheck()).healthy).toBe(true);
    expect(await scanner.healthCheck()).toMatchObject({ healthy: false, message: 'ECONNRESET' });
  });

  it('ArXiv: healthy on an Atom feed, unhealthy on a non-Atom payload', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(textResponse(200, '<feed xmlns="http://www.w3.org/2005/Atom"><title>q</title></feed>'))
      .mockResolvedValueOnce(textResponse(200, '<html></html>'));
    vi.stubGlobal('fetch', fetchMock);
    const scanner = new ArxivScanner();
    expect((await scanner.healthCheck()).healthy).toBe(true);
    expect(await scanner.healthCheck()).toMatchObject({ healthy: false, message: 'arXiv API returned a non-Atom payload' });
  });
});
