import { API_BASE } from '../apiBase';

// Types mirror the UPG-03 contract (docs/engineering-spec/scanner-plugin-contract.md, C-4).

export type ScannerType = 'rss' | 'api' | 'scraper' | 'webhook' | 'custom';

export type HealthStatus = {
  healthy: boolean;
  checkedAt: string;
  latencyMs?: number;
  message?: string;
};

export type ScannerSummary = {
  id: string;
  name: string;
  kind: string;
  type: ScannerType;
  enabled: boolean;
  schedule: string;
  builtIn: boolean;
  lastRunAt: string | null;
  lastRunStatus: 'success' | 'failure' | null;
  health: HealthStatus | null;
  createdAt: string;
  updatedAt: string;
};

export type ScannerDetail = ScannerSummary & {
  config: Record<string, unknown>;
  lastRunError: string | null;
};

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema;
  enum?: unknown[];
  const?: unknown;
  default?: unknown;
  oneOf?: JsonSchema[];
  anyOf?: JsonSchema[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  description?: string;
  title?: string;
};

export type ScannerKindInfo = {
  kind: string;
  type: ScannerType;
  displayName: string;
  builtIn: boolean;
  configSchema: JsonSchema;
};

export type DiscoverySample = {
  source: string;
  url: string;
  title: string;
  description?: string;
};

export type TestResult = {
  scannerId: string | null;
  health: HealthStatus;
  sample: DiscoverySample[];
  totalFound: number;
  durationMs: number;
  /** Present when the scan failed or hit SCANNER_TEST_TIMEOUT_MS (response is still 200). */
  error?: string;
};

/** A test passes only when the health check is healthy and the scan itself did not fail. */
export function testPassed(result: TestResult): boolean {
  return result.health.healthy && !result.error;
}

export type CreateScannerBody = {
  id: string;
  kind: string;
  name: string;
  enabled?: boolean;
  schedule: string;
  config: Record<string, unknown>;
};

export type UpdateScannerBody = Partial<Pick<ScannerDetail, 'name' | 'enabled' | 'schedule' | 'config'>>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Flattens a 400 response's Zod issues (or any details payload) into readable lines. */
export function describeDetails(details: unknown): string[] {
  if (!details) return [];
  if (Array.isArray(details)) {
    return details.map((d) => {
      if (d && typeof d === 'object' && 'message' in d) {
        const issue = d as { path?: unknown[]; message: string };
        const path = Array.isArray(issue.path) && issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      }
      return typeof d === 'string' ? d : JSON.stringify(d);
    });
  }
  return [typeof details === 'string' ? details : JSON.stringify(details)];
}

async function request<T>(apiKey: string, method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'x-api-key': apiKey };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const p = (payload ?? {}) as { error?: string; details?: unknown };
    throw new ApiError(res.status, p.error ?? `${res.status} ${res.statusText}`, p.details);
  }
  return payload as T;
}

export function scannerApi(apiKey: string) {
  const enc = encodeURIComponent;
  return {
    list: () => request<{ scanners: ScannerSummary[] }>(apiKey, 'GET', '/api/v1/scanners').then((r) => r.scanners),
    kinds: () => request<{ kinds: ScannerKindInfo[] }>(apiKey, 'GET', '/api/v1/scanners/kinds').then((r) => r.kinds),
    get: (id: string) => request<ScannerDetail>(apiKey, 'GET', `/api/v1/scanners/${enc(id)}`),
    create: (body: CreateScannerBody) => request<ScannerDetail>(apiKey, 'POST', '/api/v1/scanners', body),
    update: (id: string, body: UpdateScannerBody) => request<ScannerDetail>(apiKey, 'PUT', `/api/v1/scanners/${enc(id)}`, body),
    remove: (id: string) => request<void>(apiKey, 'DELETE', `/api/v1/scanners/${enc(id)}`),
    testSaved: (id: string) => request<TestResult>(apiKey, 'POST', `/api/v1/scanners/${enc(id)}/test`),
    testUnsaved: (kind: string, config: Record<string, unknown>) =>
      request<TestResult>(apiKey, 'POST', '/api/v1/scanners/test', { kind, config }),
  };
}

export type ScannerApi = ReturnType<typeof scannerApi>;
