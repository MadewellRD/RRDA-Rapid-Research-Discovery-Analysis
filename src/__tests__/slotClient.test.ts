import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSlotClient, slotQueueLength } from '../llm/client.js';
import { SLOT_KEYS, SLOT_NAMES, describeSlots } from '../llm/slots.js';
import { resetSettingsForTests } from '../config/settings.js';

const ALL_SLOT_KEYS = SLOT_NAMES.flatMap((s) => Object.values(SLOT_KEYS[s]));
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
      vi.stubEnv('LLM_SCORING_BASE_URL', localUrl);
      vi.stubEnv('LLM_SCORING_MODEL', 'local-model');
      vi.stubEnv('LLM_SYNTHESIS_BASE_URL', hostedUrl);
      vi.stubEnv('LLM_SYNTHESIS_API_KEY', 'sk-hosted');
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

  it('the scoring key is never sent to a slot that points at another server', async () => {
    const a = stub('a');
    const b = stub('b');
    const aUrl = await a.start();
    const bUrl = await b.start();
    try {
      vi.stubEnv('LLM_SCORING_BASE_URL', aUrl);
      vi.stubEnv('LLM_SCORING_API_KEY', 'sk-scoring-only');
      vi.stubEnv('LLM_CLUSTERING_BASE_URL', bUrl);
      await createSlotClient('scoring').chat.completions.create({ messages });
      await createSlotClient('clustering').chat.completions.create({ messages });
      expect(a.seen[0].auth).toBe('Bearer sk-scoring-only');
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
      vi.stubEnv('LLM_SCORING_BASE_URL', url);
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
      vi.stubEnv('LLM_SCORING_BASE_URL', url);
      vi.stubEnv('LLM_SCORING_MODEL', 'chat-only');
      const out = await createSlotClient('embeddings').embeddings.create({ input: 'x' });
      expect(out.data[0].embedding).toEqual([0.5, 0.25]);
      expect(s.seen[0].model).toBe('text-embedding-3-small');
    } finally {
      await s.stop();
    }
  });

  it('concurrency 1 serialises calls on a slot; 3 lets three run together', async () => {
    const s = stub('s', 60);
    const url = await s.start();
    try {
      vi.stubEnv('LLM_SCORING_BASE_URL', url);
      vi.stubEnv('LLM_SCORING_CONCURRENCY', '1');
      const client = createSlotClient('scoring');
      const calls = [1, 2, 3, 4].map(() => client.chat.completions.create({ messages }));
      await Promise.resolve();
      expect(slotQueueLength('scoring')).toBeGreaterThan(0);
      await Promise.all(calls);
      expect(s.maxInFlight()).toBe(1);
      expect(slotQueueLength('scoring')).toBe(0);
    } finally {
      await s.stop();
    }

    const t = stub('t', 60);
    const url2 = await t.start();
    try {
      vi.stubEnv('LLM_SCORING_BASE_URL', url2);
      vi.stubEnv('LLM_SCORING_CONCURRENCY', '3');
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
    vi.stubEnv('LLM_SCORING_BASE_URL', url);
    vi.stubEnv('LLM_SCORING_CONCURRENCY', '1');
    vi.stubEnv('LLM_SCORING_TIMEOUT_SECONDS', '1');
    const client = createSlotClient('scoring');
    await s.stop();
    await expect(client.chat.completions.create({ messages }, { maxRetries: 0 })).rejects.toBeTruthy();
    const s2 = stub('again');
    const url2 = await s2.start();
    try {
      vi.stubEnv('LLM_SCORING_BASE_URL', url2);
      const ok = await client.chat.completions.create({ messages });
      expect(ok.choices[0].message.content).toBe('again');
    } finally {
      await s2.stop();
    }
  });

  it('refuses to build a hosted slot client with no key, naming the settings to set', () => {
    expect(() => createSlotClient('scoring')).toThrow(/scoring model slot has no API key.*OPENAI_API_KEY.*LLM_SCORING_API_KEY/);
    vi.stubEnv('OPENAI_API_KEY', 'sk-x');
    expect(() => createSlotClient('scoring')).not.toThrow();
  });

  it('describeSlots lists every slot with host and model and never prints a key', () => {
    vi.stubEnv('LLM_SCORING_BASE_URL', 'http://user:pw@gpu-box:8080/v1?token=abc');
    vi.stubEnv('LLM_SCORING_API_KEY', 'sk-secret');
    const lines = describeSlots();
    expect(lines).toHaveLength(SLOT_NAMES.length);
    const text = lines.join('\n');
    expect(text).toContain('[scoring] gpu-box:8080');
    expect(text).not.toContain('sk-secret');
    expect(text).not.toContain('pw');
    expect(text).not.toContain('token=abc');
  });
});
