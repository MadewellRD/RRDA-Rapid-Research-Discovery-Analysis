import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RedditScanner } from '../scanners/RedditScanner.js';

function mockResponse(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
  const lower: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    lower[key.toLowerCase()] = value;
  }
  return {
    status,
    headers: { get: (key: string) => lower[key.toLowerCase()] ?? null },
    json: async () => body,
  } as unknown as Response;
}

describe('RedditScanner 429 resilience (GL-09)', () => {
  let scanner: RedditScanner;

  beforeEach(() => {
    scanner = new RedditScanner();
    // Collapse the exponential backoff delay so the test runs instantly
    // instead of actually waiting 1s/2s/4s between retries.
    vi.spyOn(scanner as any, 'sleep').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('retries a 429 with exponential backoff and recovers within the retry budget', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockResponse(429, undefined, { 'retry-after': '1' }))
      .mockResolvedValueOnce(mockResponse(429))
      .mockResolvedValueOnce(
        mockResponse(200, { data: { children: [] } }, { 'content-type': 'application/json' })
      );
    vi.stubGlobal('fetch', fetchMock);

    const discoveries = await scanner.scanSubreddits({ subreddits: ['programming'] });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(discoveries).toEqual([]);
  });

  it('gives up after exhausting the max retry budget (3), logs, and returns [] -- non-recoverable failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(429));
    vi.stubGlobal('fetch', fetchMock);

    const discoveries = await scanner.scanSubreddits({ subreddits: ['programming'] });

    // 1 initial attempt + 3 retries = 4 calls total, then give up gracefully.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(discoveries).toEqual([]);
  });

  it('does not throw on a non-recoverable 429 and keeps scanning the remaining subreddits', async () => {
    const fetchMock = vi
      .fn()
      // r/programming: 429 on every attempt, exhausts the retry budget.
      .mockResolvedValueOnce(mockResponse(429))
      .mockResolvedValueOnce(mockResponse(429))
      .mockResolvedValueOnce(mockResponse(429))
      .mockResolvedValueOnce(mockResponse(429))
      // r/startups: succeeds immediately.
      .mockResolvedValueOnce(
        mockResponse(200, { data: { children: [] } }, { 'content-type': 'application/json' })
      );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      scanner.scanSubreddits({ subreddits: ['programming', 'startups'] })
    ).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('does not retry at all on a non-429 error status', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(500));
    vi.stubGlobal('fetch', fetchMock);

    // A 500 isn't a rate limit; fetchWithBackoff returns it as-is and the
    // caller's content-type check (no header on this mock) treats it as
    // HTML/blocked, not a retry case.
    await expect(
      scanner.scanSubreddits({ subreddits: ['programming'] })
    ).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
