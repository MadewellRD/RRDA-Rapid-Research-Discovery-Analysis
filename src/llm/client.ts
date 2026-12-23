import OpenAI from 'openai';
import { getSetting } from '../config/settings.js';

/**
 * Per-request client timeout. Local models on modest hardware are slow (a
 * measured ~2.8 tokens/s puts a deep analysis near 950 s), and the OpenAI SDK
 * default is 600 s, so the limit is explicit and overridable per deployment.
 */
export const DEFAULT_LLM_TIMEOUT_SECONDS = 1800;

/** setTimeout fires immediately above 2^31-1 ms (~24.8 days); clamp so a huge value cannot do that. */
const MAX_TIMEOUT_MS = 2_147_483_647;

export function getProvider(): string {
  return getSetting('LLM_PROVIDER') || 'openai';
}

/**
 * Request timeout in milliseconds, from LLM_TIMEOUT_SECONDS. Unset, empty,
 * non-numeric or non-positive values fall back to the default rather than
 * disabling the timeout.
 */
export function getLLMTimeoutMs(): number {
  const raw = process.env.LLM_TIMEOUT_SECONDS?.trim();
  const seconds = raw ? Number(raw) : NaN;
  const effective = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_LLM_TIMEOUT_SECONDS;
  return Math.min(Math.round(effective * 1000), MAX_TIMEOUT_MS);
}

export function createLLMClient(): OpenAI {
  const provider = getProvider();
  const timeout = getLLMTimeoutMs();

  if (provider === 'bitnet') {
    return new OpenAI({
      apiKey: 'not-needed',
      baseURL: getSetting('BITNET_BASE_URL') || 'http://localhost:8080/v1',
      timeout,
    });
  }

  return new OpenAI({
    apiKey: getSetting('OPENAI_API_KEY'),
    timeout,
  });
}

export function getDefaultModel(): string {
  const provider = getProvider();

  if (provider === 'bitnet') {
    return getSetting('BITNET_MODEL') || 'bitnet-b1.58-2B-4T';
  }
  return getSetting('INNOVATION_MODEL') || 'gpt-4o-mini';
}

export function getCreativeModel(): string {
  const provider = getProvider();

  if (provider === 'bitnet') {
    return getSetting('BITNET_MODEL') || 'bitnet-b1.58-2B-4T';
  }
  return getSetting('INNOVATION_CREATIVE_MODEL') || 'gpt-4o';
}

export function isLocalProvider(): boolean {
  return getProvider() === 'bitnet';
}
