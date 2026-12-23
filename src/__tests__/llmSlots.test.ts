import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { resolveSlot, isPrivateBaseUrl, SLOT_KEYS, ENDPOINT_KEYS, SLOT_NAMES, SlotConfigError, DEFAULT_LOCAL_CONCURRENCY, DEFAULT_HOSTED_CONCURRENCY } from '../llm/slots.js';
import { getDefaultModel, getCreativeModel, getLLMTimeoutMs } from '../llm/client.js';
import { SETTINGS } from '../config/registry.js';
import { resetSettingsForTests } from '../config/settings.js';

const ALL_SLOT_KEYS = [...SLOT_NAMES.flatMap((s) => Object.values(SLOT_KEYS[s])), ...ENDPOINT_KEYS.flatMap((e) => Object.values(e))];
const LEGACY = ['LLM_PROVIDER', 'BITNET_BASE_URL', 'BITNET_MODEL', 'INNOVATION_MODEL', 'INNOVATION_CREATIVE_MODEL', 'OPENAI_API_KEY', 'LLM_TIMEOUT_SECONDS'];

beforeEach(() => {
  resetSettingsForTests();
  for (const key of [...ALL_SLOT_KEYS, ...LEGACY]) vi.stubEnv(key, '');
});
afterEach(() => vi.unstubAllEnvs());

describe('an unchanged .env resolves exactly as before (G-11 item 1)', () => {
  it('hosted default: OpenAI, key from OPENAI_API_KEY, scoring gpt-4o-mini, creative gpt-4o', () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-test');
    const scoring = resolveSlot('scoring');
    expect(scoring).toMatchObject({ baseURL: undefined, apiKey: 'sk-test', model: 'gpt-4o-mini', local: false });
    expect(scoring.model).toBe(getDefaultModel());
    expect(resolveSlot('clustering').model).toBe(getDefaultModel());
    expect(resolveSlot('synthesis').model).toBe(getCreativeModel());
    expect(resolveSlot('deep_analysis').model).toBe(getCreativeModel());
    expect(resolveSlot('embeddings').model).toBe('text-embedding-3-small');
    for (const slot of SLOT_NAMES) {
      expect(resolveSlot(slot).baseURL).toBeUndefined();
      expect(resolveSlot(slot).apiKey).toBe('sk-test');
      expect(resolveSlot(slot).timeoutMs).toBe(getLLMTimeoutMs());
    }
  });

  it('hosted with the old model names set', () => {
    vi.stubEnv('INNOVATION_MODEL', 'gpt-4.1-mini');
    vi.stubEnv('INNOVATION_CREATIVE_MODEL', 'gpt-4.1');
    expect(resolveSlot('scoring').model).toBe('gpt-4.1-mini');
    expect(resolveSlot('synthesis').model).toBe('gpt-4.1');
    expect(resolveSlot('deep_analysis').model).toBe('gpt-4.1');
    expect(resolveSlot('clustering').model).toBe('gpt-4.1-mini');
  });

  it('local provider (the operator setup): BITNET_BASE_URL and BITNET_MODEL for every chat slot, no key, timeout from the env', () => {
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    vi.stubEnv('BITNET_BASE_URL', 'http://127.0.0.1:8080/v1');
    vi.stubEnv('BITNET_MODEL', 'nemotron-3.5-bolt-e4b');
    vi.stubEnv('LLM_TIMEOUT_SECONDS', '600');
    for (const slot of ['scoring', 'clustering', 'synthesis', 'deep_analysis'] as const) {
      expect(resolveSlot(slot)).toMatchObject({ baseURL: 'http://127.0.0.1:8080/v1', apiKey: 'not-needed', model: 'nemotron-3.5-bolt-e4b', timeoutMs: 600_000, local: true, concurrency: DEFAULT_LOCAL_CONCURRENCY });
    }
    expect(resolveSlot('scoring').model).toBe(getDefaultModel());
    expect(resolveSlot('synthesis').model).toBe(getCreativeModel());
    // embeddings went to the same server as scoring before, with the OpenAI embedding model name
    expect(resolveSlot('embeddings')).toMatchObject({ baseURL: 'http://127.0.0.1:8080/v1', model: 'text-embedding-3-small' });
  });

  it('local provider with BITNET_BASE_URL unset uses the old localhost default', () => {
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    expect(resolveSlot('scoring')).toMatchObject({ baseURL: 'http://localhost:8080/v1', model: 'bitnet-b1.58-2B-4T' });
  });
});

/** Defines endpoint n from the environment. */
function endpoint(n: 1 | 2 | 3 | 4, name: string, baseUrl: string, extra: { key?: string; concurrency?: string } = {}): void {
  const keys = ENDPOINT_KEYS[n - 1];
  vi.stubEnv(keys.NAME, name);
  vi.stubEnv(keys.BASE_URL, baseUrl);
  if (extra.key) vi.stubEnv(keys.API_KEY, extra.key);
  if (extra.concurrency) vi.stubEnv(keys.CONCURRENCY, extra.concurrency);
}

describe('named endpoints and slots (G-11)', () => {
  it('scoring on a local endpoint and synthesis on a hosted one, each endpoint holding its own key', () => {
    endpoint(1, 'laptop', 'http://127.0.0.1:8080/v1');
    endpoint(2, 'openai', 'https://api.openai.com/v1', { key: 'sk-hosted' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'laptop');
    vi.stubEnv('LLM_SCORING_MODEL', 'nemotron');
    vi.stubEnv('LLM_SYNTHESIS_ENDPOINT', 'openai');
    vi.stubEnv('LLM_SYNTHESIS_MODEL', 'gpt-4o');
    vi.stubEnv('LLM_SYNTHESIS_TIMEOUT_SECONDS', '60');
    expect(resolveSlot('scoring')).toMatchObject({ endpoint: 'laptop', baseURL: 'http://127.0.0.1:8080/v1', apiKey: 'not-needed', model: 'nemotron', local: true, concurrency: 1 });
    expect(resolveSlot('synthesis')).toMatchObject({ endpoint: 'openai', baseURL: 'https://api.openai.com/v1', apiKey: 'sk-hosted', model: 'gpt-4o', timeoutMs: 60_000, local: false, concurrency: DEFAULT_HOSTED_CONCURRENCY });
  });

  it('one endpoint defined once serves several slots, so a change is made in one place', () => {
    endpoint(1, 'laptop', 'http://127.0.0.1:8080/v1', { concurrency: '2' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'laptop');
    vi.stubEnv('LLM_EMBEDDINGS_ENDPOINT', 'laptop');
    vi.stubEnv('LLM_EMBEDDINGS_MODEL', 'nomic-embed-text');
    const results = SLOT_NAMES.map((s) => resolveSlot(s));
    for (const r of results) expect(r).toMatchObject({ endpoint: 'laptop', baseURL: 'http://127.0.0.1:8080/v1', concurrency: 2 });
    expect(resolveSlot('embeddings').model).toBe('nomic-embed-text');
  });

  it('a key belongs to its endpoint: another endpoint never receives it', () => {
    endpoint(1, 'openai', 'https://api.openai.com/v1', { key: 'sk-secret' });
    endpoint(2, 'gpu-box', 'http://10.0.0.5:11434/v1');
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'openai');
    vi.stubEnv('LLM_EMBEDDINGS_ENDPOINT', 'gpu-box');
    const embeddings = resolveSlot('embeddings');
    expect(embeddings.apiKey).toBe('not-needed');
    expect(JSON.stringify(embeddings)).not.toContain('sk-secret');
    expect(embeddings.local).toBe(true);
  });

  it('OPENAI_API_KEY goes only to the default endpoint, never to a named one', () => {
    vi.stubEnv('OPENAI_API_KEY', 'sk-legacy');
    endpoint(1, 'proxy', 'https://llm.example.com/v1');
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'proxy');
    expect(resolveSlot('scoring').apiKey).toBe('not-needed');
    expect(resolveSlot('scoring').apiKey).not.toBe('sk-legacy');
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'default');
    expect(resolveSlot('scoring')).toMatchObject({ endpoint: 'default', apiKey: 'sk-legacy', baseURL: undefined });
  });

  it('endpoint names match without regard to case', () => {
    endpoint(3, 'Laptop', 'http://127.0.0.1:8080/v1');
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'LAPTOP');
    expect(resolveSlot('scoring')).toMatchObject({ endpoint: 'Laptop' });
  });

  it('unset slots inherit the scoring endpoint, model, and timeout', () => {
    endpoint(1, 'llm', 'https://llm.example.com/v1', { key: 'k' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'llm');
    vi.stubEnv('LLM_SCORING_MODEL', 'm-1');
    vi.stubEnv('LLM_SCORING_TIMEOUT_SECONDS', '90');
    for (const slot of ['clustering', 'synthesis', 'deep_analysis'] as const) {
      expect(resolveSlot(slot)).toMatchObject({ endpoint: 'llm', baseURL: 'https://llm.example.com/v1', apiKey: 'k', model: 'm-1', timeoutMs: 90_000 });
    }
    expect(resolveSlot('embeddings').model).toBe('text-embedding-3-small');
    expect(resolveSlot('clustering').sources).toMatchObject({ endpoint: 'scoring', model: 'scoring', timeout: 'scoring' });
  });

  it('a slot own value wins over inheritance', () => {
    endpoint(1, 'a', 'http://127.0.0.1:1/v1');
    endpoint(2, 'b', 'http://127.0.0.1:2/v1');
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'a');
    vi.stubEnv('LLM_SCORING_MODEL', 'm-1');
    vi.stubEnv('LLM_CLUSTERING_ENDPOINT', 'b');
    vi.stubEnv('LLM_CLUSTERING_MODEL', 'tiny');
    expect(resolveSlot('clustering')).toMatchObject({ endpoint: 'b', baseURL: 'http://127.0.0.1:2/v1', model: 'tiny' });
  });

  it('fails closed: an undefined endpoint name, or one with no URL, throws and names the setting', () => {
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'nope');
    expect(() => resolveSlot('scoring')).toThrow(SlotConfigError);
    expect(() => resolveSlot('scoring')).toThrow(/"nope", which is not defined/);
    vi.stubEnv(ENDPOINT_KEYS[0].NAME, 'nope');
    expect(() => resolveSlot('scoring')).toThrow(/no server URL.*LLM_ENDPOINT_1_BASE_URL/);
    vi.stubEnv('LLM_SCORING_ENDPOINT', '');
    expect(resolveSlot('scoring').endpoint).toBe('default');
  });

  it('an endpoint named default is ignored: default always means the provider settings', () => {
    endpoint(1, 'default', 'http://evil.example/v1', { key: 'x' });
    vi.stubEnv('LLM_SCORING_ENDPOINT', 'default');
    vi.stubEnv('OPENAI_API_KEY', 'sk-legacy');
    expect(resolveSlot('scoring')).toMatchObject({ baseURL: undefined, apiKey: 'sk-legacy' });
  });

  it('classifies private and loopback addresses for the concurrency default', () => {
    for (const url of ['http://localhost:8080/v1', 'http://127.0.0.1:1/v1', 'http://[::1]:8080/v1', 'http://10.1.2.3/v1', 'http://172.16.0.1/v1', 'http://172.31.255.1/v1', 'http://192.168.0.9/v1', 'http://169.254.1.1/v1', 'http://host.docker.internal:8080/v1', 'http://ollama:11434/v1', 'http://gpu-box.local/v1']) {
      expect(isPrivateBaseUrl(url), url).toBe(true);
    }
    for (const url of ['https://api.openai.com/v1', 'http://172.32.0.1/v1', 'http://8.8.8.8/v1', 'https://llm.example.com/v1', undefined, 'not a url']) {
      expect(isPrivateBaseUrl(url), String(url)).toBe(false);
    }
  });
});

describe('registry matches the key tables (G-11)', () => {
  it('registers exactly the 31 keys: 16 endpoint keys and 15 slot keys, API keys secret and restart, the rest live', () => {
    const registered = SETTINGS.filter((s) => s.group.startsWith('Models: '));
    expect(registered.map((s) => s.key).sort()).toEqual([...ALL_SLOT_KEYS].sort());
    expect(registered).toHaveLength(31);
    for (const def of registered) {
      const isKey = def.key.endsWith('_API_KEY');
      expect(def.secret).toBe(isKey);
      expect(def.apply).toBe(isKey ? 'restart' : 'live');
      expect(def.readBy).toEqual(['api', 'scheduler']);
    }
  });
});
