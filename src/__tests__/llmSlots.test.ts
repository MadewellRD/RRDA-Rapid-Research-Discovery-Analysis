import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { resolveSlot, isPrivateBaseUrl, SLOT_KEYS, SLOT_NAMES, DEFAULT_LOCAL_CONCURRENCY, DEFAULT_HOSTED_CONCURRENCY } from '../llm/slots.js';
import { getDefaultModel, getCreativeModel, getLLMTimeoutMs } from '../llm/client.js';
import { SETTINGS } from '../config/registry.js';
import { resetSettingsForTests } from '../config/settings.js';

const ALL_SLOT_KEYS = SLOT_NAMES.flatMap((s) => Object.values(SLOT_KEYS[s]));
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

describe('slot settings (G-11)', () => {
  it('scoring on a local server and synthesis on a hosted one, with the key kept to its own host', () => {
    vi.stubEnv('LLM_PROVIDER', 'bitnet');
    vi.stubEnv('BITNET_BASE_URL', 'http://127.0.0.1:8080/v1');
    vi.stubEnv('BITNET_MODEL', 'nemotron');
    vi.stubEnv('LLM_SYNTHESIS_BASE_URL', 'https://api.openai.com/v1');
    vi.stubEnv('LLM_SYNTHESIS_API_KEY', 'sk-hosted');
    vi.stubEnv('LLM_SYNTHESIS_MODEL', 'gpt-4o');
    vi.stubEnv('LLM_SYNTHESIS_TIMEOUT_SECONDS', '60');
    const scoring = resolveSlot('scoring');
    const synthesis = resolveSlot('synthesis');
    expect(scoring).toMatchObject({ baseURL: 'http://127.0.0.1:8080/v1', apiKey: 'not-needed', model: 'nemotron', local: true, concurrency: 1 });
    expect(synthesis).toMatchObject({ baseURL: 'https://api.openai.com/v1', apiKey: 'sk-hosted', model: 'gpt-4o', timeoutMs: 60_000, local: false, concurrency: DEFAULT_HOSTED_CONCURRENCY });
  });

  it('a slot with its own URL and no key of its own never inherits the scoring key', () => {
    vi.stubEnv('LLM_SCORING_BASE_URL', 'https://api.openai.com/v1');
    vi.stubEnv('LLM_SCORING_API_KEY', 'sk-scoring-secret');
    vi.stubEnv('LLM_EMBEDDINGS_BASE_URL', 'http://10.0.0.5:11434/v1');
    const embeddings = resolveSlot('embeddings');
    expect(embeddings.apiKey).toBe('not-needed');
    expect(JSON.stringify(embeddings)).not.toContain('sk-scoring-secret');
    expect(embeddings.local).toBe(true);
  });

  it('a slot pointing at the same server as scoring shares its key (one endpoint serves several kinds)', () => {
    vi.stubEnv('LLM_SCORING_BASE_URL', 'http://192.168.1.20:8080/v1/');
    vi.stubEnv('LLM_SCORING_API_KEY', 'local-key');
    vi.stubEnv('LLM_EMBEDDINGS_BASE_URL', 'http://192.168.1.20:8080/v1');
    vi.stubEnv('LLM_EMBEDDINGS_MODEL', 'nomic-embed-text');
    expect(resolveSlot('embeddings')).toMatchObject({ apiKey: 'local-key', model: 'nomic-embed-text' });
  });

  it('unset slots inherit the scoring endpoint and the explicit scoring model, timeout and concurrency', () => {
    vi.stubEnv('LLM_SCORING_BASE_URL', 'https://llm.example.com/v1');
    vi.stubEnv('LLM_SCORING_API_KEY', 'k');
    vi.stubEnv('LLM_SCORING_MODEL', 'm-1');
    vi.stubEnv('LLM_SCORING_TIMEOUT_SECONDS', '90');
    vi.stubEnv('LLM_SCORING_CONCURRENCY', '2');
    for (const slot of ['clustering', 'synthesis', 'deep_analysis'] as const) {
      expect(resolveSlot(slot)).toMatchObject({ baseURL: 'https://llm.example.com/v1', apiKey: 'k', model: 'm-1', timeoutMs: 90_000, concurrency: 2 });
    }
    expect(resolveSlot('embeddings').model).toBe('text-embedding-3-small');
  });

  it('a slot own value wins over inheritance', () => {
    vi.stubEnv('LLM_SCORING_MODEL', 'm-1');
    vi.stubEnv('LLM_CLUSTERING_MODEL', 'tiny');
    vi.stubEnv('LLM_CLUSTERING_CONCURRENCY', '8');
    expect(resolveSlot('clustering')).toMatchObject({ model: 'tiny', concurrency: 8 });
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

describe('registry matches the slot table (G-11)', () => {
  it('registers exactly the 25 slot keys, with the key as the only secret and live apply for the rest', () => {
    const registered = SETTINGS.filter((s) => s.group.startsWith('Models: '));
    expect(registered.map((s) => s.key).sort()).toEqual([...ALL_SLOT_KEYS].sort());
    expect(registered).toHaveLength(25);
    for (const def of registered) {
      const isKey = def.key.endsWith('_API_KEY');
      expect(def.secret).toBe(isKey);
      expect(def.apply).toBe(isKey ? 'restart' : 'live');
      expect(def.readBy).toEqual(['api', 'scheduler']);
    }
  });
});
