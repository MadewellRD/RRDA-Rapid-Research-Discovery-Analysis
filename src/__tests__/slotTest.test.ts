import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { testSlot, EMBEDDING_DIMENSIONS } from '../llm/slotTest.js';
import { SLOT_KEYS, ENDPOINT_KEYS, SLOT_NAMES } from '../llm/slots.js';
import { resetSettingsForTests } from '../config/settings.js';

vi.mock('pg', () => {
  class MockPool {
    query = vi.fn();
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const ALL_KEYS = [...SLOT_NAMES.flatMap((s) => Object.values(SLOT_KEYS[s])), ...ENDPOINT_KEYS.flatMap((e) => Object.values(e))];
const LEGACY = ['LLM_PROVIDER', 'BITNET_BASE_URL', 'BITNET_MODEL', 'INNOVATION_MODEL', 'INNOVATION_CREATIVE_MODEL', 'OPENAI_API_KEY', 'LLM_TIMEOUT_SECONDS'];

interface Seen { path: string; auth: string | undefined; body: Record<string, unknown> }

/** A stub OpenAI-compatible server. `dims` is the embedding length it returns; `status` forces an error. */
function stub(options: { dims?: number; status?: number; message?: string } = {}) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      seen.push({ path: req.url ?? '', auth: req.headers.authorization, body });
      res.setHeader('content-type', 'application/json');
      if (options.status) {
        res.statusCode = options.status;
        res.end(JSON.stringify({ error: { message: options.message ?? 'failed' } }));
        return;
      }
      if (req.url?.endsWith('/embeddings')) {
        const embedding = Buffer.from(new Float32Array(options.dims ?? EMBEDDING_DIMENSIONS).buffer).toString('base64');
        res.end(JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding }], model: body.model, usage: { prompt_tokens: 1, total_tokens: 1 } }));
      } else {
        res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }] }));
      }
    });
  });
  return {
    seen,
    start: () => new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`))),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function defineEndpoint(url: string, key?: string): void {
  vi.stubEnv(ENDPOINT_KEYS[0].NAME, 'lab');
  vi.stubEnv(ENDPOINT_KEYS[0].BASE_URL, url);
  if (key) vi.stubEnv(ENDPOINT_KEYS[0].API_KEY, key);
}

beforeEach(() => {
  resetSettingsForTests();
  for (const key of [...ALL_KEYS, ...LEGACY]) vi.stubEnv(key, '');
});
afterEach(() => vi.unstubAllEnvs());

describe('slot test (G-11 item 3)', () => {
  it('sends one tiny chat request to the slot endpoint with its own key and model', async () => {
    const server = stub();
    const url = await server.start();
    try {
      defineEndpoint(url, 'sk-lab-secret');
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'lab');
      vi.stubEnv('LLM_SCORING_MODEL', 'tiny-model');
      const result = await testSlot('scoring');
      expect(result).toMatchObject({ slot: 'scoring', ok: true, endpoint: 'lab', model: 'tiny-model', server: new URL(url).origin });
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(server.seen).toHaveLength(1);
      expect(server.seen[0]).toMatchObject({ path: '/v1/chat/completions', auth: 'Bearer sk-lab-secret' });
      expect(server.seen[0].body).toMatchObject({ model: 'tiny-model', max_tokens: 8 });
      expect(JSON.stringify(result)).not.toContain('sk-lab-secret');
    } finally {
      await server.stop();
    }
  });

  it('an unset slot is tested against the endpoint it inherits from scoring', async () => {
    const server = stub();
    const url = await server.start();
    try {
      defineEndpoint(url);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'lab');
      vi.stubEnv('LLM_SCORING_MODEL', 'm');
      const result = await testSlot('deep_analysis');
      expect(result).toMatchObject({ ok: true, endpoint: 'lab' });
    } finally {
      await server.stop();
    }
  });

  it('embeddings passes at 1536 dimensions and reports the length', async () => {
    const server = stub({ dims: EMBEDDING_DIMENSIONS });
    const url = await server.start();
    try {
      defineEndpoint(url);
      vi.stubEnv('LLM_EMBEDDINGS_ENDPOINT', 'lab');
      vi.stubEnv('LLM_EMBEDDINGS_MODEL', 'embed-1536');
      const result = await testSlot('embeddings');
      expect(result).toMatchObject({ ok: true, dimensions: EMBEDDING_DIMENSIONS, model: 'embed-1536' });
      expect(server.seen[0].path).toBe('/v1/embeddings');
    } finally {
      await server.stop();
    }
  });

  it('embeddings with any other size fails with a message naming the sizes', async () => {
    const server = stub({ dims: 768 });
    const url = await server.start();
    try {
      defineEndpoint(url);
      vi.stubEnv('LLM_EMBEDDINGS_ENDPOINT', 'lab');
      const result = await testSlot('embeddings');
      expect(result.ok).toBe(false);
      expect(result.dimensions).toBe(768);
      expect(result.error).toContain('768');
      expect(result.error).toContain('1536');
    } finally {
      await server.stop();
    }
  });

  it('a server error comes back as ok false with the key removed from the text', async () => {
    const server = stub({ status: 401, message: 'Incorrect API key provided: sk-lab-secret and sk-other1234567' });
    const url = await server.start();
    try {
      defineEndpoint(url, 'sk-lab-secret');
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'lab');
      const result = await testSlot('scoring');
      expect(result.ok).toBe(false);
      expect(result.error).toContain('401');
      expect(result.error).not.toContain('sk-lab-secret');
      expect(result.error).not.toContain('sk-other1234567');
    } finally {
      await server.stop();
    }
  });

  it('a slot that names an undefined endpoint fails closed with the settings message and sends nothing', async () => {
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'nowhere');
    const result = await testSlot('scoring');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('nowhere');
    expect(result.error).toContain('not defined');
  });

  it('a hosted slot with no key says so without sending a request', async () => {
    const result = await testSlot('scoring');
    expect(result).toMatchObject({ ok: false, endpoint: 'default', server: 'https://api.openai.com' });
    expect(result.error).toContain('No API key');
  });
});

describe('POST /api/v1/admin/llm/slots/:slot/test', () => {
  const KEY = 'test-admin-key';
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('API_KEY', KEY);
    vi.stubEnv('DATABASE_URL', 'postgres://test:test@localhost:5432/test');
  });

  it('is behind the admin key', async () => {
    const { createApp } = await import('../server/app.js');
    expect((await request(createApp()).post('/api/v1/admin/llm/slots/scoring/test')).status).toBe(401);
  });

  it('rejects an unknown slot with 400 and lists the slots', async () => {
    const { createApp } = await import('../server/app.js');
    const res = await request(createApp()).post('/api/v1/admin/llm/slots/summaries/test').set('x-api-key', KEY);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('deep_analysis');
  });

  it('answers 200 with the result even when the model is down', async () => {
    const { createApp } = await import('../server/app.js');
    const res = await request(createApp()).post('/api/v1/admin/llm/slots/scoring/test').set('x-api-key', KEY);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ slot: 'scoring', ok: false });
  });

  it('tests a live endpoint end to end', async () => {
    const server = stub();
    const url = await server.start();
    try {
      defineEndpoint(url);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'lab');
      vi.stubEnv('LLM_SCORING_MODEL', 'm');
      const { createApp } = await import('../server/app.js');
      const res = await request(createApp()).post('/api/v1/admin/llm/slots/scoring/test').set('x-api-key', KEY);
      expect(res.body).toMatchObject({ slot: 'scoring', ok: true, endpoint: 'lab' });
    } finally {
      await server.stop();
    }
  });
});
