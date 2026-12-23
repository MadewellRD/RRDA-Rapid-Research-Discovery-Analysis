import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSlotClient, endpointQueueLength } from '../llm/client.js';
import { SLOT_KEYS, ENDPOINT_KEYS, SLOT_NAMES, describeSlots } from '../llm/slots.js';
import { resetSettingsForTests } from '../config/settings.js';

const ALL_SLOT_KEYS = [...SLOT_NAMES.flatMap((s) => Object.values(SLOT_KEYS[s])), ...ENDPOINT_KEYS.flatMap((e) => Object.values(e))];

/** Defines endpoint n from the environment. */
function endpoint(n: 1 | 2 | 3 | 4, name: string, baseUrl: string, extra: { key?: string; concurrency?: string } = {}): void {
  const keys = ENDPOINT_KEYS[n - 1];
  vi.stubEnv(keys.NAME, name);
  vi.stubEnv(keys.BASE_URL, baseUrl);
  if (extra.key) vi.stubEnv(keys.API_KEY, extra.key);
  if (extra.concurrency) vi.stubEnv(keys.CONCURRENCY, extra.concurrency);
}
const LEGACY = ['LLM_PROVIDER', 'BITNET_BASE_URL', 'BITNET_MODEL', 'INNOVATION_MODEL', 'INNOVATION_CREATIVE_MODEL', 'OPENAI_API_KEY', 'LLM_TIMEOUT_SECONDS'];

interface Seen {
  path: string;
  auth: string | undefined;
  model: string;
}

/** A stub OpenAI-compatible server. Replies after `delayMs`, tracking how many requests overlap. */
function stub(label: string, delayMs = 0) {
  const seen: Seen[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      seen.push({ path: req.url ?? '', auth: req.headers.authorization, model: parsed.model });
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      setTimeout(() => {
        inFlight--;
        res.setHeader('content-type', 'application/json');
        if (req.url?.endsWith('/embeddings')) {
          // The SDK asks for base64 floats and decodes them.
          const embedding = Buffer.from(new Float32Array([0.5, 0.25]).buffer).toString('base64');
          res.end(JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding }], model: parsed.model, usage: { prompt_tokens: 1, total_tokens: 1 } }));
        } else {
          res.end(
            JSON.stringify({
              id: 'x',
              object: 'chat.completion',
              created: 0,
              model: parsed.model,
              choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: label } }],
            })
          );
        }
      }, delayMs);
    });
  });
  return {
    seen,
    maxInFlight: () => maxInFlight,
    start: () => new Promise<string>((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`))),
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

beforeEach(() => {
  resetSettingsForTests();
  for (const key of [...ALL_SLOT_KEYS, ...LEGACY]) vi.stubEnv(key, '');
});
afterEach(() => vi.unstubAllEnvs());

const messages = [{ role: 'user' as const, content: 'hi' }];

describe('slot clients (G-11 item 2)', () => {
  it('scoring on one server and synthesis on another, in one process, each with its own key and model', async () => {
    const local = stub('local-reply');
    const hosted = stub('hosted-reply');
    const localUrl = await local.start();
    const hostedUrl = await hosted.start();
    try {
      endpoint(1, 'laptop', localUrl);
      endpoint(2, 'hosted', hostedUrl, { key: 'sk-hosted' });
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'laptop');
      vi.stubEnv('LLM_SCORING_MODEL', 'local-model');
      vi.stubEnv('LLM_SYNTHESIS_ENDPOINT', 'hosted');
      vi.stubEnv('LLM_SYNTHESIS_MODEL', 'hosted-model');

      const scoring = await createSlotClient('scoring').chat.completions.create({ messages });
      const synthesis = await createSlotClient('synthesis').chat.completions.create({ messages });

      expect(scoring.choices[0].message.content).toBe('local-reply');
      expect(synthesis.choices[0].message.content).toBe('hosted-reply');
      expect(local.seen).toEqual([{ path: '/v1/chat/completions', auth: 'Bearer not-needed', model: 'local-model' }]);
      expect(hosted.seen).toEqual([{ path: '/v1/chat/completions', auth: 'Bearer sk-hosted', model: 'hosted-model' }]);
    } finally {
      await local.stop();
      await hosted.stop();
    }
  });

  it('a key is sent only to the endpoint it belongs to', async () => {
    const a = stub('a');
    const b = stub('b');
    const aUrl = await a.start();
    const bUrl = await b.start();
    try {
      endpoint(1, 'a', aUrl, { key: 'sk-a-only' });
      endpoint(2, 'b', bUrl);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'a');
      vi.stubEnv('LLM_CLUSTERING_ENDPOINT', 'b');
      await createSlotClient('scoring').chat.completions.create({ messages });
      await createSlotClient('clustering').chat.completions.create({ messages });
      expect(a.seen[0].auth).toBe('Bearer sk-a-only');
      expect(b.seen[0].auth).toBe('Bearer not-needed');
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('an unset slot follows the scoring endpoint, and an explicit model in the call wins over the slot model', async () => {
    const s = stub('s');
    const url = await s.start();
    try {
      endpoint(1, 'one', url);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'one');
      vi.stubEnv('LLM_SCORING_MODEL', 'm-scoring');
      await createSlotClient('clustering').chat.completions.create({ messages });
      await createSlotClient('clustering').chat.completions.create({ messages, model: 'explicit' });
      expect(s.seen.map((x) => x.model)).toEqual(['m-scoring', 'explicit']);
    } finally {
      await s.stop();
    }
  });

  it('embeddings use the embeddings slot model, not a chat model', async () => {
    const s = stub('s');
    const url = await s.start();
    try {
      endpoint(1, 'one', url);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'one');
      vi.stubEnv('LLM_SCORING_MODEL', 'chat-only');
      const out = await createSlotClient('embeddings').embeddings.create({ input: 'x' });
      expect(out.data[0].embedding).toEqual([0.5, 0.25]);
      expect(s.seen[0].model).toBe('text-embedding-3-small');
    } finally {
      await s.stop();
    }
  });

  it('concurrency 1 serialises calls to an endpoint, even across different slots; 3 lets three run together', async () => {
    const s = stub('s', 60);
    const url = await s.start();
    try {
      endpoint(1, 'laptop', url, { concurrency: '1' });
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'laptop');
      const scoring = createSlotClient('scoring');
      const clustering = createSlotClient('clustering');
      const calls = [scoring, clustering, scoring, clustering].map((c) => c.chat.completions.create({ messages }));
      await Promise.resolve();
      expect(endpointQueueLength('laptop')).toBeGreaterThan(0);
      await Promise.all(calls);
      expect(s.maxInFlight()).toBe(1);
      expect(endpointQueueLength('laptop')).toBe(0);
    } finally {
      await s.stop();
    }

    const t = stub('t', 60);
    const url2 = await t.start();
    try {
      endpoint(2, 'wide', url2, { concurrency: '3' });
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'wide');
      const client = createSlotClient('scoring');
      await Promise.all([1, 2, 3, 4, 5, 6].map(() => client.chat.completions.create({ messages })));
      expect(t.maxInFlight()).toBe(3);
    } finally {
      await t.stop();
    }
  });

  it('a failed call frees its place in the queue', async () => {
    const s = stub('s');
    const url = await s.start();
    endpoint(1, 'one', url, { concurrency: '1' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'one');
    const client = createSlotClient('scoring');
    await s.stop();
    await expect(client.chat.completions.create({ messages }, { maxRetries: 0 })).rejects.toBeTruthy();
    const s2 = stub('again');
    const url2 = await s2.start();
    try {
      vi.stubEnv(ENDPOINT_KEYS[0].BASE_URL, url2);
      const ok = await client.chat.completions.create({ messages });
      expect(ok.choices[0].message.content).toBe('again');
    } finally {
      await s2.stop();
    }
  });

  it('an endpoint URL changed in settings applies to the next call with no restart', async () => {
    const a = stub('first');
    const b = stub('second');
    const aUrl = await a.start();
    const bUrl = await b.start();
    try {
      endpoint(1, 'one', aUrl);
      vi.stubEnv('LLM_SCORING_ENDPOINT', 'one');
      const client = createSlotClient('scoring');
      expect((await client.chat.completions.create({ messages })).choices[0].message.content).toBe('first');
      vi.stubEnv(ENDPOINT_KEYS[0].BASE_URL, bUrl);
      expect((await client.chat.completions.create({ messages })).choices[0].message.content).toBe('second');
    } finally {
      await a.stop();
      await b.stop();
    }
  });

  it('refuses to build a hosted slot client with no key, naming the settings to set', () => {
    expect(() => createSlotClient('scoring')).toThrow(/scoring model slot has no API key.*OPENAI_API_KEY.*LLM_SCORING_ENDPOINT/);
    vi.stubEnv('OPENAI_API_KEY', 'sk-x');
    expect(() => createSlotClient('scoring')).not.toThrow();
  });

  it('refuses to build a client for an endpoint that is not defined', () => {
    vi.stubEnv('LLM_SYNTHESIS_ENDPOINT', 'ghost');
    expect(() => createSlotClient('synthesis')).toThrow(/"ghost", which is not defined/);
  });

  it('describeSlots lists every slot with endpoint, host and model, and never prints a key; an unusable slot is reported', () => {
    endpoint(1, 'gpu', 'http://user:pw@gpu-box:8080/v1?token=abc', { key: 'sk-secret' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'gpu');
    vi.stubEnv('LLM_SYNTHESIS_ENDPOINT', 'ghost');
    const lines = describeSlots();
    expect(lines).toHaveLength(SLOT_NAMES.length);
    const text = lines.join('\n');
    expect(text).toContain('[scoring] endpoint gpu (gpu-box:8080)');
    expect(text).toContain('[synthesis] NOT USABLE');
    expect(text).not.toContain('sk-secret');
    expect(text).not.toContain('pw@');
    expect(text).not.toContain('token=abc');
  });
});
