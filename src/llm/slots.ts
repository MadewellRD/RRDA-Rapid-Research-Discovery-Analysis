import { getSetting } from '../config/settings.js';
import { SLOT_KEYS, SLOT_NAMES, type SlotName } from './slotKeys.js';

export { SLOT_KEYS, SLOT_NAMES, SLOT_FIELDS, SLOT_LABELS, type SlotName, type SlotField } from './slotKeys.js';

/**
 * G-11: model slots. Each task that calls a model is a slot with its own
 * endpoint (base URL and key), model, timeout and concurrency, chosen by the
 * operator through the settings registry. An unset field falls back as
 * described on resolveSlot(), so an unchanged .env resolves to exactly the
 * endpoint and model the process-wide provider switch gave before.
 */
/** What a slot will use right now, after inheritance and the legacy environment mapping. */
export interface ResolvedSlot {
  slot: SlotName;
  /** undefined means the OpenAI SDK default (api.openai.com). */
  baseURL: string | undefined;
  apiKey: string;
  model: string;
  timeoutMs: number;
  concurrency: number;
  /** True when the base URL is a private or loopback address (a local server). */
  local: boolean;
  /** Where each field came from, for the settings screen and for tests. */
  sources: Record<'baseURL' | 'apiKey' | 'model' | 'timeout' | 'concurrency', 'slot' | 'scoring' | 'legacy' | 'default'>;
}

/**
 * Per-request client timeout. Local models on modest hardware are slow (a
 * measured ~2.8 tokens/s puts a deep analysis near 950 s), and the OpenAI SDK
 * default is 600 s, so the limit is explicit and overridable per deployment.
 */
export const DEFAULT_LLM_TIMEOUT_SECONDS = 1800;

/** setTimeout fires immediately above 2^31-1 ms (~24.8 days); clamp so a huge value cannot do that. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Request timeout in milliseconds, from LLM_TIMEOUT_SECONDS. Unset, empty,
 * non-numeric or non-positive values fall back to the default rather than
 * disabling the timeout. This is the fallback for a slot with no timeout of
 * its own.
 */
export function getLLMTimeoutMs(): number {
  const raw = process.env.LLM_TIMEOUT_SECONDS?.trim();
  const seconds = raw ? Number(raw) : NaN;
  const effective = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_LLM_TIMEOUT_SECONDS;
  return Math.min(Math.round(effective * 1000), MAX_TIMEOUT_MS);
}

const LOCAL_PLACEHOLDER_KEY = 'not-needed';
const DEFAULT_LOCAL_BASE_URL = 'http://localhost:8080/v1';
const DEFAULT_LOCAL_MODEL = 'bitnet-b1.58-2B-4T';
const DEFAULT_HOSTED_SCORING_MODEL = 'gpt-4o-mini';
const DEFAULT_HOSTED_CREATIVE_MODEL = 'gpt-4o';
const DEFAULT_EMBEDDING_MODEL = 'text-embedding-3-small';

/** Default concurrency: one call at a time to a private or loopback server, four otherwise. */
export const DEFAULT_LOCAL_CONCURRENCY = 1;
export const DEFAULT_HOSTED_CONCURRENCY = 4;

function get(slot: SlotName, field: keyof (typeof SLOT_KEYS)['scoring']): string | undefined {
  const value = getSetting(SLOT_KEYS[slot][field]);
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function legacyIsLocal(): boolean {
  return (getSetting('LLM_PROVIDER') || 'openai') === 'bitnet';
}

/** True for loopback, private-range, link-local, `.local`, `host.docker.internal` and single-label (compose service) hosts. */
export function isPrivateBaseUrl(baseURL: string | undefined): boolean {
  if (!baseURL) return false;
  let host: string;
  try {
    host = new URL(baseURL).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (host === 'localhost' || host === 'host.docker.internal' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  return !host.includes('.');
}

function sameEndpoint(a: string | undefined, b: string | undefined): boolean {
  const norm = (u: string | undefined) => (u ?? '').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

interface Endpoint {
  baseURL: string | undefined;
  apiKey: string;
  baseSource: 'slot' | 'legacy';
  keySource: 'slot' | 'legacy' | 'default';
}

/** The scoring slot's endpoint: its own settings, else the legacy provider switch. */
function scoringEndpoint(): Endpoint {
  const baseURL = get('scoring', 'BASE_URL');
  const apiKey = get('scoring', 'API_KEY');
  if (legacyIsLocal()) {
    return {
      baseURL: baseURL ?? (getSetting('BITNET_BASE_URL') || DEFAULT_LOCAL_BASE_URL),
      apiKey: apiKey ?? LOCAL_PLACEHOLDER_KEY,
      baseSource: baseURL ? 'slot' : 'legacy',
      keySource: apiKey ? 'slot' : 'legacy',
    };
  }
  return {
    baseURL,
    // The hosted OPENAI_API_KEY belongs to OpenAI. Once scoring is pointed at a
    // base URL of its own, that key is not sent there; the endpoint gets its own
    // key or the no-key placeholder.
    apiKey: apiKey ?? (baseURL ? LOCAL_PLACEHOLDER_KEY : getSetting('OPENAI_API_KEY') ?? ''),
    baseSource: baseURL ? 'slot' : 'legacy',
    keySource: apiKey ? 'slot' : baseURL ? 'default' : 'legacy',
  };
}

function scoringModel(): { model: string; source: 'slot' | 'legacy' } {
  const own = get('scoring', 'MODEL');
  if (own) return { model: own, source: 'slot' };
  return legacyIsLocal()
    ? { model: getSetting('BITNET_MODEL') || DEFAULT_LOCAL_MODEL, source: 'legacy' }
    : { model: getSetting('INNOVATION_MODEL') || DEFAULT_HOSTED_SCORING_MODEL, source: 'legacy' };
}

/** Model used by creative slots when nothing is set: the old creative model, or the local model. */
function legacyCreativeModel(): string {
  return legacyIsLocal()
    ? getSetting('BITNET_MODEL') || DEFAULT_LOCAL_MODEL
    : getSetting('INNOVATION_CREATIVE_MODEL') || DEFAULT_HOSTED_CREATIVE_MODEL;
}

/**
 * Resolves one slot.
 *
 * Endpoint (base URL and key): the slot's own base URL wins. A slot that sets
 * no base URL inherits the scoring endpoint, key included. A slot that sets its
 * own base URL never inherits scoring's key unless the URL is the same server,
 * so a key is never sent to a different host than the one it was set for; with
 * no key of its own it gets the no-key placeholder, which is right for a local
 * server.
 *
 * Model: the slot's own, else (for clustering, synthesis and deep analysis) the
 * explicitly set scoring model, else the legacy name for that task (clustering
 * uses the scoring model, synthesis and deep analysis the old creative model).
 * Embeddings never inherit a chat model; they default to text-embedding-3-small.
 *
 * Timeout: the slot's own, else the scoring slot's own, else LLM_TIMEOUT_SECONDS,
 * else 1800 s. Concurrency: the slot's own, else the scoring slot's own, else 1
 * for a private or loopback endpoint and 4 for any other.
 */
export function resolveSlot(slot: SlotName): ResolvedSlot {
  const scoring = scoringEndpoint();
  const ownBase = slot === 'scoring' ? undefined : get(slot, 'BASE_URL');
  const ownKey = slot === 'scoring' ? undefined : get(slot, 'API_KEY');

  let baseURL: string | undefined;
  let apiKey: string;
  let baseSource: ResolvedSlot['sources']['baseURL'];
  let keySource: ResolvedSlot['sources']['apiKey'];
  if (slot === 'scoring') {
    baseURL = scoring.baseURL;
    apiKey = scoring.apiKey;
    baseSource = scoring.baseSource;
    keySource = scoring.keySource;
  } else if (ownBase && !sameEndpoint(ownBase, scoring.baseURL)) {
    baseURL = ownBase;
    apiKey = ownKey ?? LOCAL_PLACEHOLDER_KEY;
    baseSource = 'slot';
    keySource = ownKey ? 'slot' : 'default';
  } else {
    baseURL = ownBase ?? scoring.baseURL;
    apiKey = ownKey ?? scoring.apiKey;
    baseSource = ownBase ? 'slot' : scoring.baseSource === 'slot' ? 'scoring' : 'legacy';
    keySource = ownKey ? 'slot' : scoring.keySource === 'slot' ? 'scoring' : scoring.keySource;
  }

  let model: string;
  let modelSource: ResolvedSlot['sources']['model'];
  const ownModel = get(slot, 'MODEL');
  if (ownModel) {
    model = ownModel;
    modelSource = 'slot';
  } else if (slot === 'scoring') {
    ({ model } = scoringModel());
    modelSource = 'legacy';
  } else if (slot === 'embeddings') {
    model = DEFAULT_EMBEDDING_MODEL;
    modelSource = 'default';
  } else if (get('scoring', 'MODEL')) {
    model = get('scoring', 'MODEL') as string;
    modelSource = 'scoring';
  } else if (slot === 'clustering') {
    model = scoringModel().model;
    modelSource = 'legacy';
  } else {
    model = legacyCreativeModel();
    modelSource = 'legacy';
  }

  const ownTimeout = Number(get(slot, 'TIMEOUT_SECONDS'));
  const scoringTimeout = Number(get('scoring', 'TIMEOUT_SECONDS'));
  let timeoutMs: number;
  let timeoutSource: ResolvedSlot['sources']['timeout'];
  if (Number.isFinite(ownTimeout) && ownTimeout > 0) {
    timeoutMs = Math.min(Math.round(ownTimeout * 1000), MAX_TIMEOUT_MS);
    timeoutSource = 'slot';
  } else if (slot !== 'scoring' && Number.isFinite(scoringTimeout) && scoringTimeout > 0) {
    timeoutMs = Math.min(Math.round(scoringTimeout * 1000), MAX_TIMEOUT_MS);
    timeoutSource = 'scoring';
  } else {
    timeoutMs = getLLMTimeoutMs();
    timeoutSource = 'legacy';
  }

  const local = isPrivateBaseUrl(baseURL);
  const ownConcurrency = Number.parseInt(get(slot, 'CONCURRENCY') ?? '', 10);
  const scoringConcurrency = Number.parseInt(get('scoring', 'CONCURRENCY') ?? '', 10);
  let concurrency: number;
  let concurrencySource: ResolvedSlot['sources']['concurrency'];
  if (Number.isInteger(ownConcurrency) && ownConcurrency >= 1) {
    concurrency = ownConcurrency;
    concurrencySource = 'slot';
  } else if (slot !== 'scoring' && Number.isInteger(scoringConcurrency) && scoringConcurrency >= 1) {
    concurrency = scoringConcurrency;
    concurrencySource = 'scoring';
  } else {
    concurrency = local ? DEFAULT_LOCAL_CONCURRENCY : DEFAULT_HOSTED_CONCURRENCY;
    concurrencySource = 'default';
  }

  return {
    slot,
    baseURL,
    apiKey,
    model,
    timeoutMs,
    concurrency,
    local,
    sources: { baseURL: baseSource, apiKey: keySource, model: modelSource, timeout: timeoutSource, concurrency: concurrencySource },
  };
}

/**
 * One line per slot for the startup log: slot, host, model, concurrency,
 * timeout. Host only (no path, credentials or query) and never the key.
 */
export function describeSlots(): string[] {
  return SLOT_NAMES.map((name) => {
    const r = resolveSlot(name);
    let host = 'api.openai.com';
    if (r.baseURL) {
      try {
        host = new URL(r.baseURL).host;
      } catch {
        host = 'invalid base URL';
      }
    }
    return `   [${name}] ${host}, model ${r.model}, concurrency ${r.concurrency}, timeout ${Math.round(r.timeoutMs / 1000)}s`;
  });
}
