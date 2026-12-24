import OpenAI from 'openai';
import { SLOT_NAMES, resolveSlot, type SlotName } from './slots.js';

/** innovation_proposals.concept_embedding is vector(1536); a slot that returns another size cannot be stored. */
export const EMBEDDING_DIMENSIONS = 1536;

/** Longest a slot test waits for an answer, whatever the slot's own timeout is. */
export const SLOT_TEST_TIMEOUT_MS = 60_000;

export interface SlotTestResult {
  slot: SlotName;
  ok: boolean;
  endpoint?: string;
  model?: string;
  /** Scheme, host and port of the server only. Never a path, credentials or the key. */
  server?: string;
  latencyMs: number;
  /** Embeddings slot only: the vector length returned. */
  dimensions?: number;
  error?: string;
}

export function isSlotName(value: string): value is SlotName {
  return (SLOT_NAMES as readonly string[]).includes(value);
}

function serverOf(baseURL: string | undefined): string {
  if (!baseURL) return 'https://api.openai.com';
  try {
    return new URL(baseURL).origin;
  } catch {
    return 'invalid URL';
  }
}

/** Error text that is safe to return: the key removed, one line, bounded. */
function safeMessage(error: unknown, secret: string | undefined): string {
  let text = error instanceof Error ? error.message : String(error);
  if (secret && secret.length >= 4) text = text.split(secret).join('***');
  text = text.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '***').replace(/\s+/g, ' ').trim();
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

/**
 * Sends one tiny request to what a slot resolves to right now and reports
 * whether it worked. It does not queue behind the endpoint's concurrency gate
 * (a test must answer while a long scoring call is running) and it sends
 * exactly one request. Failures are returned, not thrown.
 */
export async function testSlot(slot: SlotName): Promise<SlotTestResult> {
  const started = Date.now();
  let apiKey: string | undefined;
  try {
    const resolved = resolveSlot(slot);
    apiKey = resolved.apiKey;
    const base = { slot, endpoint: resolved.endpoint, model: resolved.model, server: serverOf(resolved.baseURL) };
    if (!resolved.apiKey) {
      return {
        ...base,
        ok: false,
        latencyMs: Date.now() - started,
        error: 'No API key. Set OPENAI_API_KEY, or point this slot at a named endpoint for a server that needs none.',
      };
    }
    const timeout = Math.min(resolved.timeoutMs, SLOT_TEST_TIMEOUT_MS);
    const client = new OpenAI({ apiKey: resolved.apiKey, ...(resolved.baseURL ? { baseURL: resolved.baseURL } : {}), timeout, maxRetries: 0 });
    if (slot === 'embeddings') {
      const response = await client.embeddings.create({ model: resolved.model, input: 'rrda slot test' });
      const dimensions = response.data[0]?.embedding?.length ?? 0;
      if (dimensions !== EMBEDDING_DIMENSIONS) {
        return {
          ...base,
          ok: false,
          latencyMs: Date.now() - started,
          dimensions,
          error: `The model returned ${dimensions} dimensions; proposals are stored with ${EMBEDDING_DIMENSIONS}. Use a ${EMBEDDING_DIMENSIONS}-dimension embedding model.`,
        };
      }
      return { ...base, ok: true, latencyMs: Date.now() - started, dimensions };
    }
    await client.chat.completions.create({ model: resolved.model, messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 8, temperature: 0 });
    return { ...base, ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return { slot, ok: false, latencyMs: Date.now() - started, error: safeMessage(error, apiKey) };
  }
}
