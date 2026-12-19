import { z } from 'zod';
import logger from '../logger.js';
import type { Discovery } from '../types/index.js';
import type { HealthStatus, ScannerConfigRecord, ScannerType } from './ScannerPlugin.js';
import type { ScannerKindDefinition } from './ScannerFactory.js';
import { BaseScannerPlugin, probeHealth } from './BaseScannerPlugin.js';
import { JsonPathSyntaxError, parseJsonPath, queryFirst, queryItems, type PathSegment } from './support/jsonPath.js';
import { assertUrlOffline, assertUrlShape } from './support/networkGuard.js';
import { delay, safeFetch, type SafeFetchOptions } from './support/safeFetch.js';
import { missingSecretRefs, resolveSecretRefs } from './support/secretRefs.js';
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
 * UPG-06: Generic API scanner. Turns any JSON HTTP API into a discovery
 * source through configuration alone: endpoint, method, headers, optional
 * body, a JSONPath to the item array, per-field JSONPath mappings, optional
 * offset/page/cursor pagination and an inter-request delay.
 *
 * Failure semantics:
 *   - first request fails (network, non-2xx, unparseable JSON, responsePath
 *     not resolving to items): scan() throws, so the scheduler records the run
 *     as a failure instead of a silent empty success;
 *   - a later page fails: the failure is logged and the items collected so far
 *     are returned (partial results).
 */

export const GENERIC_API_KIND = 'api';
const MASK = '••••••••';
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'keep-alive']);
const SENSITIVE_HEADER = /authorization|cookie|token|secret|key|password|signature|session/i;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const jsonPath = z.string().superRefine((value, ctx) => {
  try {
    parseJsonPath(value);
  } catch (err) {
    ctx.addIssue({ code: 'custom', message: err instanceof JsonPathSyntaxError ? err.message : String(err) });
  }
});

const httpUrl = z
  .string()
  .max(2048)
  .superRefine((value, ctx) => {
    try {
      assertUrlShape(value);
    } catch (err: any) {
      ctx.addIssue({ code: 'custom', message: err.message });
    }
  });

const paginationBase = {
  paramName: z.string().min(1).max(100),
  pageSize: z.number().int().min(1).max(1000),
  pageSizeParam: z.string().min(1).max(100).optional(),
  maxPages: z.number().int().min(1).max(100).default(10),
};

const paginationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('offset'), ...paginationBase, startOffset: z.number().int().min(0).default(0) }),
  z.strictObject({ type: z.literal('page'), ...paginationBase, startPage: z.number().int().min(0).default(1) }),
  z.strictObject({ type: z.literal('cursor'), ...paginationBase, cursorPath: jsonPath }),
]);

export const genericApiConfigSchema = z
  .strictObject({
    url: httpUrl,
    method: z.enum(['GET', 'POST']).default('GET'),
    headers: z
      .record(z.string(), z.string().max(8192))
      .default({})
      .superRefine((headers, ctx) => {
        for (const name of Object.keys(headers)) {
          if (!HEADER_NAME.test(name)) ctx.addIssue({ code: 'custom', message: `Invalid header name "${name}"`, path: [name] });
          else if (FORBIDDEN_HEADERS.has(name.toLowerCase()))
            ctx.addIssue({ code: 'custom', message: `Header "${name}" is managed by the HTTP client and cannot be set`, path: [name] });
        }
      }),
    body: z.record(z.string(), z.unknown()).optional(),
    responsePath: jsonPath,
    fieldMapping: z.strictObject({
      title: jsonPath,
      url: jsonPath,
      description: jsonPath.optional(),
      id: jsonPath.optional(),
      publishedAt: jsonPath.optional(),
      metadata: z.record(z.string().min(1).max(100), jsonPath).optional(),
    }),
    pagination: paginationSchema.optional(),
    requestDelayMs: z.number().int().min(0).max(60_000).default(1000),
    timeoutMs: z.number().int().min(1000).max(60_000).default(15_000),
    maxItems: z.number().int().min(1).max(1000).default(100),
    source: z.string().regex(SOURCE_LABEL_PATTERN, 'lowercase letters, digits, _ : . - ; max 50 chars').optional(),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.body !== undefined && cfg.method !== 'POST') {
      ctx.addIssue({ code: 'custom', message: 'body is only allowed with method POST', path: ['body'] });
    }
  });

export type GenericApiConfig = z.output<typeof genericApiConfigSchema>;
type Pagination = NonNullable<GenericApiConfig['pagination']>;

interface CompiledMapping {
  title: PathSegment[];
  url: PathSegment[];
  description?: PathSegment[];
  id?: PathSegment[];
  publishedAt?: PathSegment[];
  metadata: Array<[string, PathSegment[]]>;
}

interface PageResult {
  items: unknown[];
  nextCursor?: string;
}

/** Masks literal values of credential-bearing headers; ${env:NAME} references are shown as-is. */
export function redactGenericApiConfig(config: Record<string, unknown>): Record<string, unknown> {
  const headers = config.headers;
  if (!headers || typeof headers !== 'object') return { ...config };
  const redacted: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
    const isRef = typeof value === 'string' && /^\$\{env:[A-Z_][A-Z0-9_]*\}$/.test(value);
    redacted[name] = SENSITIVE_HEADER.test(name) && !isRef ? MASK : value;
  }
  return { ...config, headers: redacted };
}

export class GenericApiScanner extends BaseScannerPlugin<GenericApiConfig> {
  readonly type: ScannerType = 'api';

  /** Injection point for tests (fetch implementation, DNS resolver). */
  fetchOptions: Pick<SafeFetchOptions, 'fetchImpl' | 'resolver'> = {};

  constructor(record: ScannerConfigRecord) {
    super(record, genericApiConfigSchema);
  }

  /**
   * Offline validation (contract C-1): schema and cron (base class), JSONPaths,
   * URL policy without DNS (audit UA-05), and referenced secrets present.
   */
  async validate(): Promise<boolean> {
    return (await super.validate()) && this.validationErrors().length === 0;
  }

  validationErrors(): string[] {
    const parsed = genericApiConfigSchema.safeParse(this.config);
    if (!parsed.success) {
      return parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
    }
    const errors: string[] = [];
    try {
      assertUrlOffline(parsed.data.url.replace(/\$\{env:[A-Z_][A-Z0-9_]*\}/g, 'x'));
    } catch (err: any) {
      errors.push(`url: ${err.message}`);
    }
    const missing = missingSecretRefs([parsed.data.url, ...Object.values(parsed.data.headers)]);
    errors.push(...missing.map((name) => `environment variable ${name} is referenced but not set`));
    return errors;
  }

  async scan(): Promise<Discovery[]> {
    const cfg = this.settings;
    const mapping = this.compileMapping(cfg);
    const discoveries: Discovery[] = [];
    const seenUrls = new Set<string>();
    const pagination = cfg.pagination;
    const maxPages = pagination ? pagination.maxPages : 1;
    let cursor: string | undefined;

    for (let pageIndex = 0; pageIndex < maxPages; pageIndex++) {
      if (pageIndex > 0 && cfg.requestDelayMs > 0) await delay(cfg.requestDelayMs);
      let page: PageResult;
      try {
        page = await this.fetchPage(cfg, pageIndex, cursor);
      } catch (err: any) {
        if (pageIndex === 0) throw err;
        logger.warn(
          { scannerId: this.id, page: pageIndex, err: err?.message ?? String(err), collected: discoveries.length },
          'Generic API scanner pagination failed; returning partial results'
        );
        break;
      }

      for (const item of page.items) {
        const discovery = this.mapItem(item, mapping, cfg);
        if (!discovery || seenUrls.has(discovery.url)) continue;
        seenUrls.add(discovery.url);
        discoveries.push(discovery);
        if (discoveries.length >= cfg.maxItems) return discoveries;
      }

      if (!pagination || page.items.length === 0) break;
      if (pagination.type === 'cursor') {
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      } else if (page.items.length < pagination.pageSize) {
        break;
      }
    }

    logger.info({ scannerId: this.id, found: discoveries.length }, 'Generic API scan complete');
    return discoveries;
  }

  async healthCheck(): Promise<HealthStatus> {
    const errors = this.validationErrors();
    if (errors.length > 0) {
      return { healthy: false, checkedAt: new Date().toISOString(), message: `Invalid config: ${errors.join('; ')}` };
    }
    return probeHealth(async () => {
      const page = await this.fetchPage(this.settings, 0, undefined);
      return `${page.items.length} item(s) at responsePath`;
    });
  }

  private compileMapping(cfg: GenericApiConfig): CompiledMapping {
    const fm = cfg.fieldMapping;
    return {
      title: parseJsonPath(fm.title),
      url: parseJsonPath(fm.url),
      description: fm.description ? parseJsonPath(fm.description) : undefined,
      id: fm.id ? parseJsonPath(fm.id) : undefined,
      publishedAt: fm.publishedAt ? parseJsonPath(fm.publishedAt) : undefined,
      metadata: Object.entries(fm.metadata ?? {}).map(([k, p]) => [k, parseJsonPath(p)]),
    };
  }

  /** Builds request URL and body for a page, applying pagination parameters. */
  buildRequest(cfg: GenericApiConfig, pageIndex: number, cursor: string | undefined): { url: string; init: RequestInit } {
    const url = new URL(resolveSecretRefs(cfg.url));
    const params: Record<string, string | number> = {};
    const p: Pagination | undefined = cfg.pagination;
    if (p) {
      if (p.pageSizeParam) params[p.pageSizeParam] = p.pageSize;
      if (p.type === 'offset') params[p.paramName] = p.startOffset + pageIndex * p.pageSize;
      else if (p.type === 'page') params[p.paramName] = p.startPage + pageIndex;
      else if (cursor !== undefined) params[p.paramName] = cursor;
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    for (const [name, value] of Object.entries(cfg.headers)) headers[name] = resolveSecretRefs(value);

    if (cfg.method === 'GET') {
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
      return { url: url.toString(), init: { method: 'GET', headers } };
    }
    const body = { ...(cfg.body ?? {}), ...params };
    if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
    return { url: url.toString(), init: { method: 'POST', headers, body: JSON.stringify(body) } };
  }

  private async fetchPage(cfg: GenericApiConfig, pageIndex: number, cursor: string | undefined): Promise<PageResult> {
    const { url, init } = this.buildRequest(cfg, pageIndex, cursor);
    const res = await safeFetch(url, init, { timeoutMs: cfg.timeoutMs, ...this.fetchOptions });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}`);
    let data: unknown;
    try {
      data = JSON.parse(res.body);
    } catch {
      throw new Error(`Response from ${new URL(url).host} is not valid JSON`);
    }
    const matches = queryItems(data, cfg.responsePath);
    if (matches.length === 0 && queryFirst(data, cfg.responsePath) === undefined) {
      throw new Error(`responsePath ${cfg.responsePath} matched nothing`);
    }
    let nextCursor: string | undefined;
    if (cfg.pagination?.type === 'cursor') {
      const raw = queryFirst(data, cfg.pagination.cursorPath);
      if (typeof raw === 'string' && raw.length > 0) nextCursor = raw;
      else if (typeof raw === 'number') nextCursor = String(raw);
    }
    return { items: matches, nextCursor };
  }

  private mapItem(item: unknown, m: CompiledMapping, cfg: GenericApiConfig): Discovery | null {
    const title = scalarToString(queryFirst(item, m.title));
    const rawUrl = scalarToString(queryFirst(item, m.url));
    if (!title || !rawUrl) {
      logger.debug({ scannerId: this.id }, 'Generic API item skipped: title or url missing');
      return null;
    }
    const url = resolveHttpUrl(rawUrl, cfg.url);
    if (!url) {
      logger.debug({ scannerId: this.id, rawUrl }, 'Generic API item skipped: url is not http(s)');
      return null;
    }
    const descriptionRaw = m.description ? scalarToString(queryFirst(item, m.description)) : undefined;
    const idRaw = m.id ? scalarToString(queryFirst(item, m.id)) : undefined;
    const publishedAt = m.publishedAt ? parseLooseDate(queryFirst(item, m.publishedAt)) : null;

    const metadata: Record<string, unknown> = { scannerId: this.id, scannerKind: GENERIC_API_KIND };
    for (const [key, path] of m.metadata) {
      const value = queryFirst(item, path);
      if (value !== undefined) metadata[key] = value;
    }
    if (publishedAt) metadata.publishedAt = publishedAt;

    return {
      source: cfg.source ?? deriveSource(GENERIC_API_KIND, this.id),
      sourceId: truncate(idRaw ?? url, SOURCE_ID_MAX),
      url,
      title: truncate(toPlainText(title), 1000),
      description: descriptionRaw ? truncate(toPlainText(descriptionRaw), DESCRIPTION_MAX) : undefined,
      metadata,
    };
  }
}

function scalarToString(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

export const definition: ScannerKindDefinition = {
  kind: GENERIC_API_KIND,
  type: 'api',
  displayName: 'Generic JSON API',
  builtIn: false,
  configSchema: genericApiConfigSchema as unknown as ScannerKindDefinition['configSchema'],
  create: (record) => new GenericApiScanner(record),
  redactConfig: redactGenericApiConfig,
};
