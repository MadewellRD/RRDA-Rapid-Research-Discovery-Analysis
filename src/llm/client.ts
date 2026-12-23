import OpenAI from 'openai';
import { getSetting } from '../config/settings.js';

export function getProvider(): string {
  return getSetting('LLM_PROVIDER') || 'openai';
}

export function createLLMClient(): OpenAI {
  const provider = getProvider();

  if (provider === 'bitnet') {
    return new OpenAI({
      apiKey: 'not-needed',
      baseURL: getSetting('BITNET_BASE_URL') || 'http://localhost:8080/v1',
    });
  }

  return new OpenAI({
    apiKey: getSetting('OPENAI_API_KEY'),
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
