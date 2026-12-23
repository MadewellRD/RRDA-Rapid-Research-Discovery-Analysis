import OpenAI from 'openai';
import { getSetting } from '../config/settings.js';
import { getLLMTimeoutMs, DEFAULT_LLM_TIMEOUT_SECONDS, SLOT_KEYS, resolveSlot, type ResolvedSlot, type SlotName } from './slots.js';

export { getLLMTimeoutMs, DEFAULT_LLM_TIMEOUT_SECONDS };

export function getProvider(): string {
  return getSetting('LLM_PROVIDER') || 'openai';
}

/**
 * One OpenAI SDK client for what a slot resolves to right now. Clients are
 * cached by endpoint, key and timeout, so a setting that changes the endpoint
 * takes effect on the next call with no restart.
 */
const clients = new Map<string, OpenAI>();

/** A hosted endpoint with no key can only fail; say so up front, naming what to set. */
function requireKey(resolved: ResolvedSlot): void {
  if (!resolved.apiKey) {
    throw new Error(
      `The ${resolved.slot} model slot has no API key. Set OPENAI_API_KEY, or set LLM_PROVIDER=bitnet, or point the slot at a named endpoint (${SLOT_KEYS[resolved.slot].ENDPOINT}) for a server that needs none.`
    );
  }
}

function clientFor(resolved: ResolvedSlot): OpenAI {
  requireKey(resolved);
  const cacheKey = JSON.stringify([resolved.baseURL ?? '', resolved.apiKey, resolved.timeoutMs]);
  let client = clients.get(cacheKey);
  if (!client) {
    client = new OpenAI({ apiKey: resolved.apiKey, ...(resolved.baseURL ? { baseURL: resolved.baseURL } : {}), timeout: resolved.timeoutMs });
    clients.set(cacheKey, client);
  }
  return client;
}

/**
 * Per-endpoint concurrency limit. A single local server queues parallel calls
 * and they time out behind each other, so each endpoint admits at most its
 * configured number of calls at once, whichever slots they come from, and the
 * rest wait their turn. The limit is read at each admission, so a live change
 * applies to the next call.
 */
interface SlotGate {
  active: number;
  waiters: Array<() => void>;
}
const gates = new Map<string, SlotGate>();

async function withConcurrencyLimit<T>(slot: SlotName, fn: () => Promise<T>): Promise<T> {
  // The limit belongs to the endpoint, so two slots on one local server share
  // it instead of each sending that server its own parallel calls.
  const { endpoint } = resolveSlot(slot);
  const gateKey = endpoint.toLowerCase();
  let gate = gates.get(gateKey);
  if (!gate) {
    gate = { active: 0, waiters: [] };
    gates.set(gateKey, gate);
  }
  while (gate.active >= resolveSlot(slot).concurrency) {
    await new Promise<void>((resolve) => gate!.waiters.push(resolve));
  }
  gate.active++;
  try {
    return await fn();
  } finally {
    gate.active--;
    gate.waiters.shift()?.();
  }
}

/** Calls waiting for an endpoint to free up, for tests and diagnostics. */
export function endpointQueueLength(endpoint: string): number {
  return gates.get(endpoint.toLowerCase())?.waiters.length ?? 0;
}

type ChatBody = Omit<OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, 'model'> & { model?: string };
type EmbeddingBody = Omit<OpenAI.EmbeddingCreateParams, 'model'> & { model?: string };

/**
 * G-11: a client for one model slot. Same shape as the parts of the OpenAI SDK
 * the pipeline uses (`chat.completions.create`, `embeddings.create`), but the
 * endpoint, key, model, timeout and concurrency come from the slot's settings at
 * each call, so scoring can use a local server while synthesis uses a hosted one
 * in the same process.
 */
export interface SlotClient {
  readonly slot: SlotName;
  chat: { completions: { create(body: ChatBody, options?: OpenAI.RequestOptions): Promise<OpenAI.Chat.ChatCompletion> } };
  embeddings: { create(body: EmbeddingBody, options?: Parameters<OpenAI['embeddings']['create']>[1]): Promise<OpenAI.CreateEmbeddingResponse> };
  /** What this slot resolves to right now. */
  resolved(): ResolvedSlot;
}

export function createSlotClient(slot: SlotName): SlotClient {
  // Fail at construction when the slot cannot work, as the process-wide client
  // did, so a job or the scheduler reports it instead of failing on first use.
  requireKey(resolveSlot(slot));
  return {
    slot,
    resolved: () => resolveSlot(slot),
    chat: {
      completions: {
        create: (body, options) =>
          withConcurrencyLimit(slot, () => {
            const resolved = resolveSlot(slot);
            return clientFor(resolved).chat.completions.create({ ...body, model: body.model ?? resolved.model }, options);
          }),
      },
    },
    embeddings: {
      create: (body, options) =>
        withConcurrencyLimit(slot, () => {
          const resolved = resolveSlot(slot);
          return clientFor(resolved).embeddings.create({ ...body, model: body.model ?? resolved.model }, options);
        }),
    },
  };
}

/**
 * The scoring slot's endpoint as a plain SDK client. Kept for callers that
 * want the raw SDK; the pipeline uses createSlotClient().
 */
export function createLLMClient(): OpenAI {
  return clientFor(resolveSlot('scoring'));
}

/** Scoring model: the model for discoveries and clustering when no slot overrides it. */
export function getDefaultModel(): string {
  return resolveSlot('scoring').model;
}

/** Creative model: the synthesis slot's model. */
export function getCreativeModel(): string {
  return resolveSlot('synthesis').model;
}

/**
 * True when the scoring slot talks to a private or loopback server. Callers use
 * it to skip hosted-only request options and the per-token cost line. For an
 * unchanged LLM_PROVIDER=bitnet setup (a local server) this is true, as before.
 */
export function isLocalProvider(): boolean {
  return resolveSlot('scoring').local;
}
