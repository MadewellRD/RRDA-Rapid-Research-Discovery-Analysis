import { API_BASE } from '../../apiBase';

/** An API failure with enough detail to say what went wrong in words. */
export class ApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly body: unknown;

  constructor(status: number, path: string, body: unknown, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.path = path;
    this.body = body;
  }
}

export type RequestOptions = {
  signal?: AbortSignal;
  /** Admin key, sent as x-api-key. Omit for public reads. */
  apiKey?: string;
};

function messageFor(status: number, statusText: string, body: unknown): string {
  if (body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string') {
    return (body as { error: string }).error;
  }
  return `${status} ${statusText}`.trim();
}

async function request<T>(method: string, path: string, body: unknown, opts: RequestOptions): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.apiKey) headers['x-api-key'] = opts.apiKey;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === 'AbortError') throw cause;
    throw new ApiError(0, path, null, `Cannot reach the API at ${API_BASE}`);
  }

  let parsed: unknown = null;
  try {
    parsed = await res.json();
  } catch {
    parsed = null;
  }
  if (!res.ok) throw new ApiError(res.status, path, parsed, messageFor(res.status, res.statusText, parsed));
  return parsed as T;
}

export const apiGet = <T>(path: string, opts: RequestOptions = {}) => request<T>('GET', path, undefined, opts);
export const apiPatch = <T>(path: string, body: unknown, opts: RequestOptions = {}) =>
  request<T>('PATCH', path, body ?? {}, opts);

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}
export const apiPut = <T>(path: string, body: unknown, opts: RequestOptions = {}) => request<T>('PUT', path, body ?? {}, opts);
export const apiPost = <T>(path: string, body: unknown, opts: RequestOptions = {}) => request<T>('POST', path, body ?? {}, opts);
