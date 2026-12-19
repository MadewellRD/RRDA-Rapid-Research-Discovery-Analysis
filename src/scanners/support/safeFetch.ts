import { assertPublicUrl, UnsafeUrlError, type Resolver } from './networkGuard.js';

/**
 * Guarded HTTP fetch for operator-configured scanners (UPG-06, UPG-07).
 * - Each hop (initial URL and every redirect target) passes assertPublicUrl().
 * - Redirects followed manually, at most maxRedirects hops; 303 and a 301/302
 *   on POST downgrade to GET without a body, matching fetch semantics.
 * - Hard timeout per request via AbortSignal.
 * - Response body capped at maxBytes; larger bodies abort with an error.
 */

export interface SafeFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  resolver?: Resolver;
  fetchImpl?: typeof fetch;
}

export interface SafeFetchResult {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  body: string;
}

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

export class ResponseTooLargeError extends Error {
  constructor(limit: number) {
    super(`Response body exceeds ${limit} bytes`);
    this.name = 'ResponseTooLargeError';
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) throw new ResponseTooLargeError(maxBytes);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ResponseTooLargeError(maxBytes);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

export async function safeFetch(rawUrl: string, init: RequestInit = {}, options: SafeFetchOptions = {}): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const doFetch = options.fetchImpl ?? fetch;

  let currentUrl = rawUrl;
  let currentInit: RequestInit = { ...init };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(currentUrl, options.resolver);
    const response = await doFetch(currentUrl, {
      ...currentInit,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      const next = new URL(response.headers.get('location') as string, currentUrl).toString();
      const method = (currentInit.method ?? 'GET').toUpperCase();
      if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
        currentInit = { ...currentInit, method: 'GET', body: undefined };
      }
      await response.body?.cancel();
      currentUrl = next;
      continue;
    }
    const body = await readCapped(response, maxBytes);
    return { status: response.status, ok: response.ok, url: currentUrl, headers: response.headers, body };
  }
  throw new UnsafeUrlError(`Too many redirects (>${maxRedirects}) starting at ${rawUrl}`);
}

/** Interruptible delay used between paged requests. */
export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
