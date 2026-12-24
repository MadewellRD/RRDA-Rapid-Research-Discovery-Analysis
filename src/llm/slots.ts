import { getSetting } from '../config/settings.js';
import { DEFAULT_ENDPOINT_NAME, ENDPOINT_KEYS, SLOT_KEYS, SLOT_NAMES, type SlotField, type SlotName } from './slotKeys.js';

export { SLOT_KEYS, ENDPOINT_KEYS, ENDPOINT_COUNT, ENDPOINT_FIELDS, DEFAULT_ENDPOINT_NAME, SLOT_NAMES, SLOT_FIELDS, SLOT_LABELS, type SlotName, type SlotField, type EndpointField } from './slotKeys.js';

/**
 * G-11: model slots and named endpoints. An endpoint (name, base URL, key,
 * concurrency) is defined once; each task that calls a model is a slot that
 * picks an endpoint by name and sets its own model and timeout. An unset slot
 * inherits from scoring, and an unset scoring slot uses the legacy provider
 * settings as the implicit endpoint named "default", so an unchanged .env
 * resolves to exactly the endpoint and model the process-wide provider switch
 * gave before.
 */

/** A slot or endpoint setting that cannot be resolved. Fails closed: nothing is sent anywhere else instead. */
export class SlotConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SlotConfigError';
  }
}

/** What a slot will use right now, after inheritance and the legacy environment mapping. */
export interface ResolvedSlot {
  slot: SlotName;
  /** Name of the endpoint in use, "default" for the legacy provider settings. Calls to one endpoint share its concurrency limit. */
  endpoint: string;
  /** undefined means the OpenAI SDK default (api.openai.com). */
  baseURL: string | undefined;
  apiKey: string;
  model: string;
  timeoutMs: number;
  /** Most simultaneous calls to the endpoint. */
  concurrency: number;
  /** True when the base URL is a private or loopback address (a local server). */
  local: boolean;
  /** Where each field came from, for the settings screen and for tests. */
  sources: Record<'endpoint' | 'model' | 'timeout' | 'concurrency', 'slot' | 'scoring' | 'legacy' | 'default'>;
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

function getSlot(slot: SlotName, field: SlotField): string | undefined {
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

interface EndpointDef {
  name: string;
  baseURL: string | undefined;
  apiKey: string;
  /** The operator's own limit, if set. */
  concurrency: number | undefined;
}

/** The legacy provider settings as an endpoint: the endpoint every slot used before slots existed. */
function defaultEndpoint(): EndpointDef {
  if (legacyIsLocal()) {
    return { name: DEFAULT_ENDPOINT_NAME, baseURL: getSetting('BITNET_BASE_URL') || DEFAULT_LOCAL_BASE_URL, apiKey: LOCAL_PLACEHOLDER_KEY, concurrency: undefined };
  }
  return { name: DEFAULT_ENDPOINT_NAME, baseURL: undefined, apiKey: getSetting('OPENAI_API_KEY') ?? '', concurrency: undefined };
}

/** The endpoint a name refers to. Names match without regard to case. An unknown name or one with no URL fails closed. */
function endpointNamed(name: string, slot: SlotName): EndpointDef {
  if (name.toLowerCase() === DEFAULT_ENDPOINT_NAME) return defaultEndpoint();
  for (const keys of ENDPOINT_KEYS) {
    const entryName = getSetting(keys.NAME)?.trim();
    if (!entryName || entryName.toLowerCase() !== name.toLowerCase()) continue;
    const baseURL = getSetting(keys.BASE_URL)?.trim();
    if (!baseURL) {
      throw new SlotConfigError(`The ${slot} model slot uses endpoint "${name}", which has no server URL. Set ${keys.BASE_URL}.`);
    }
    const key = getSetting(keys.API_KEY)?.trim();
    const own = Number.parseInt(getSetting(keys.CONCURRENCY) ?? '', 10);
    return { name: entryName, baseURL, apiKey: key || LOCAL_PLACEHOLDER_KEY, concurrency: Number.isInteger(own) && own >= 1 ? own : undefined };
  }
  throw new SlotConfigError(
    `The ${slot} model slot uses endpoint "${name}", which is not defined. Define it in the LLM_ENDPOINT_<n>_NAME settings, or use "${DEFAULT_ENDPOINT_NAME}" for the provider settings.`
  );
}

function scoringModel(): string {
  return legacyIsLocal() ? getSetting('BITNET_MODEL') || DEFAULT_LOCAL_MODEL : getSetting('INNOVATION_MODEL') || DEFAULT_HOSTED_SCORING_MODEL;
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
 * Endpoint: the slot's own, else the scoring slot's own, else "default" (the
 * legacy provider settings). A key belongs to its endpoint and goes nowhere
 * else, so there is no case where a key reaches a host it was not set for. A
 * named endpoint with no key gets the no-key placeholder, which is right for a
 * local server. An endpoint name that is not defined, or has no URL, throws
 * SlotConfigError.
 *
 * Model: the slot's own, else (for clustering, synthesis and deep analysis) the
 * explicitly set scoring model, else the legacy name for that task (clustering
 * uses the scoring model, synthesis and deep analysis the old creative model).
 * Embeddings never inherit a chat model; they default to text-embedding-3-small.
 *
 * Timeout: the slot's own, else the scoring slot's own, else LLM_TIMEOUT_SECONDS,
 * else 1800 s. Concurrency belongs to the endpoint: its own setting, else 1 for
 * a private or loopback address and 4 for any other.
 */
export function resolveSlot(slot: SlotName): ResolvedSlot {
  const ownEndpoint = getSlot(slot, 'ENDPOINT');
  const scoringEndpointName = getSlot('scoring', 'ENDPOINT');
  let endpointName: string;
  let endpointSource: ResolvedSlot['sources']['endpoint'];
  if (ownEndpoint) {
    endpointName = ownEndpoint;
    endpointSource = 'slot';
  } else if (slot !== 'scoring' && scoringEndpointName) {
    endpointName = scoringEndpointName;
    endpointSource = 'scoring';
  } else {
    endpointName = DEFAULT_ENDPOINT_NAME;
    endpointSource = 'legacy';
  }
  const endpoint = endpointNamed(endpointName, slot);

  let model: string;
  let modelSource: ResolvedSlot['sources']['model'];
  const ownModel = getSlot(slot, 'MODEL');
  const scoringOwnModel = getSlot('scoring', 'MODEL');
  if (ownModel) {
    model = ownModel;
    modelSource = 'slot';
  } else if (slot === 'embeddings') {
    model = DEFAULT_EMBEDDING_MODEL;
    modelSource = 'default';
  } else if (slot !== 'scoring' && scoringOwnModel) {
    model = scoringOwnModel;
    modelSource = 'scoring';
  } else if (slot === 'scoring' || slot === 'clustering') {
    model = scoringModel();
    modelSource = 'legacy';
  } else {
    model = legacyCreativeModel();
    modelSource = 'legacy';
  }

  const ownTimeout = Number(getSlot(slot, 'TIMEOUT_SECONDS'));
  const scoringTimeout = Number(getSlot('scoring', 'TIMEOUT_SECONDS'));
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

  const local = isPrivateBaseUrl(endpoint.baseURL);
  const concurrency = endpoint.concurrency ?? (local ? DEFAULT_LOCAL_CONCURRENCY : DEFAULT_HOSTED_CONCURRENCY);

  return {
    slot,
    endpoint: endpoint.name,
    baseURL: endpoint.baseURL,
    apiKey: endpoint.apiKey,
    model,
    timeoutMs,
    concurrency,
    local,
    sources: { endpoint: endpointSource, model: modelSource, timeout: timeoutSource, concurrency: endpoint.concurrency ? 'slot' : 'default' },
  };
}

/**
 * One line per slot for the startup log: slot, host, model, concurrency,
 * timeout. Host only (no path, credentials or query) and never the key.
 */
export function describeSlots(): string[] {
  return SLOT_NAMES.map((name) => {
    let r: ResolvedSlot;
    try {
      r = resolveSlot(name);
    } catch (err) {
      return `   [${name}] NOT USABLE: ${err instanceof Error ? err.message : String(err)}`;
    }
    let host = 'api.openai.com';
    if (r.baseURL) {
      try {
        host = new URL(r.baseURL).host;
      } catch {
        host = 'invalid base URL';
      }
    }
    return `   [${name}] endpoint ${r.endpoint} (${host}), model ${r.model}, concurrency ${r.concurrency}, timeout ${Math.round(r.timeoutMs / 1000)}s`;
  });
}
