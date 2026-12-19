import type { ScannerKindInfo, ScannerSummary } from '../../scanners/api';

// JSON Schemas as emitted by z.toJSONSchema for the shipped kinds (trimmed to what the UI reads).
export const KINDS: ScannerKindInfo[] = [
  {
    kind: 'hackernews',
    type: 'api',
    displayName: 'Hacker News',
    builtIn: true,
    configSchema: {
      type: 'object',
      properties: {
        frontPageMinScore: { default: 100, type: 'integer', minimum: 0 },
        includeShowHN: { default: true, type: 'boolean' },
        keywords: { default: [], type: 'array', items: { type: 'string', minLength: 1 } },
      },
    },
  },
  {
    kind: 'api',
    type: 'api',
    displayName: 'Generic JSON API',
    builtIn: false,
    configSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', maxLength: 2048 },
        method: { default: 'GET', type: 'string', enum: ['GET', 'POST'] },
        headers: { default: {}, type: 'object', additionalProperties: { type: 'string', maxLength: 8192 } },
        body: { type: 'object', additionalProperties: {} },
        responsePath: { type: 'string' },
        fieldMapping: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            url: { type: 'string' },
            description: { type: 'string' },
            metadata: { type: 'object', additionalProperties: { type: 'string' } },
          },
          required: ['title', 'url'],
        },
        pagination: {
          oneOf: [
            {
              type: 'object',
              properties: { type: { type: 'string', const: 'offset' }, paramName: { type: 'string' }, pageSize: { type: 'integer', minimum: 1 } },
              required: ['type', 'paramName', 'pageSize'],
            },
            {
              type: 'object',
              properties: {
                type: { type: 'string', const: 'cursor' },
                paramName: { type: 'string' },
                pageSize: { type: 'integer', minimum: 1 },
                cursorPath: { type: 'string' },
              },
              required: ['type', 'paramName', 'pageSize', 'cursorPath'],
            },
          ],
        },
        maxItems: { default: 100, type: 'integer', minimum: 1, maximum: 1000 },
      },
      required: ['url', 'responsePath', 'fieldMapping'],
    },
  },
  {
    kind: 'rss',
    type: 'rss',
    displayName: 'RSS / Atom feed',
    builtIn: false,
    configSchema: {
      type: 'object',
      properties: {
        feedUrl: { type: 'string', maxLength: 2048 },
        maxItems: { default: 50, type: 'integer', minimum: 1, maximum: 500 },
        titleFilter: { type: 'string', minLength: 1, maxLength: 200 },
      },
      required: ['feedUrl'],
    },
  },
];

export const SCANNERS: ScannerSummary[] = [
  {
    id: 'hackernews',
    name: 'Hacker News',
    kind: 'hackernews',
    type: 'api',
    enabled: true,
    schedule: '0 * * * *',
    builtIn: true,
    lastRunAt: '2026-12-19T06:00:00.000Z',
    lastRunStatus: 'success',
    health: { healthy: true, checkedAt: '2026-12-19T06:00:00.000Z', latencyMs: 120 },
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  },
  {
    id: 'eng-blog',
    name: 'Engineering blog',
    kind: 'rss',
    type: 'rss',
    enabled: true,
    schedule: '0 */6 * * *',
    builtIn: false,
    lastRunAt: null,
    lastRunStatus: null,
    health: null,
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
  },
];
