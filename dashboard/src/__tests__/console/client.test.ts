import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiGet, apiPatch, isAbort } from '../../console/api/client';
import { probeEndpoint } from '../../console/api/probe';

function stubFetch(impl: (url: string, init?: RequestInit) => Promise<Partial<Response>>) {
  vi.stubGlobal('fetch', vi.fn(impl));
  return fetch as unknown as ReturnType<typeof vi.fn>;
}

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('returns parsed JSON and sends no key unless given one', async () => {
    const f = stubFetch(async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({ a: 1 }) }));
    await expect(apiGet('/x')).resolves.toEqual({ a: 1 });
    expect((f.mock.calls[0][1] as RequestInit).headers).toEqual({});
  });

  it('sends the admin key as x-api-key and a JSON body on PATCH', async () => {
    const f = stubFetch(async () => ({ ok: true, status: 200, statusText: 'OK', json: async () => ({}) }));
    await apiPatch('/y', { n: 1 }, { apiKey: 'secret' });
    const init = f.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-api-key': 'secret' });
    expect(init.body).toBe('{"n":1}');
  });

  it('turns an error response into an ApiError that carries the server message', async () => {
    stubFetch(async () => ({ ok: false, status: 400, statusText: 'Bad Request', json: async () => ({ error: 'days must be 1 to 90' }) }));
    const error = (await apiGet('/z').catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.message).toBe('days must be 1 to 90');
    expect(error.path).toBe('/z');
  });

  it('falls back to status text when the body has no error field', async () => {
    stubFetch(async () => ({ ok: false, status: 502, statusText: 'Bad Gateway', json: async () => { throw new Error('not json'); } }));
    const error = (await apiGet('/z').catch((e: unknown) => e)) as ApiError;
    expect(error.message).toBe('502 Bad Gateway');
  });

  it('reports an unreachable API as status 0 in words, and rethrows aborts untouched', async () => {
    stubFetch(async () => { throw new TypeError('Failed to fetch'); });
    const down = (await apiGet('/z').catch((e: unknown) => e)) as ApiError;
    expect(down.status).toBe(0);
    expect(down.message).toMatch(/^Cannot reach the API at /);

    stubFetch(async () => { throw new DOMException('aborted', 'AbortError'); });
    const aborted = await apiGet('/z').catch((e: unknown) => e);
    expect(isAbort(aborted)).toBe(true);
  });
});

describe('probeEndpoint', () => {
  it('reads 404 as absent and any other answer, including an admin 401, as present', async () => {
    stubFetch(async () => ({ status: 404 }));
    await expect(probeEndpoint('/q')).resolves.toBe('absent');
    stubFetch(async () => ({ status: 401 }));
    await expect(probeEndpoint('/q')).resolves.toBe('present');
    stubFetch(async () => ({ status: 200 }));
    await expect(probeEndpoint('/q')).resolves.toBe('present');
  });

  it('reports a network failure as unreachable, not absent', async () => {
    stubFetch(async () => { throw new TypeError('Failed to fetch'); });
    await expect(probeEndpoint('/q')).resolves.toBe('unreachable');
  });
});
