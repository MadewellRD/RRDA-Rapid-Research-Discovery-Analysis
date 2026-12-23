/**
 * G-11: the names of the model slots and their setting keys. A leaf module with
 * no imports so the settings registry can build its definitions from it without
 * an import cycle (registry -> slots -> settings -> registry).
 */
export type SlotName = 'scoring' | 'clustering' | 'synthesis' | 'deep_analysis' | 'embeddings';
export const SLOT_NAMES: readonly SlotName[] = ['scoring', 'clustering', 'synthesis', 'deep_analysis', 'embeddings'];

export type SlotField = 'BASE_URL' | 'API_KEY' | 'MODEL' | 'TIMEOUT_SECONDS' | 'CONCURRENCY';
export const SLOT_FIELDS: readonly SlotField[] = ['BASE_URL', 'API_KEY', 'MODEL', 'TIMEOUT_SECONDS', 'CONCURRENCY'];

/**
 * Every slot setting key, spelled out. The registry is built from this table,
 * and the settings contract test requires each registered key to be read by
 * name in running code, so the names stay literal here.
 */
export const SLOT_KEYS: Record<SlotName, Record<SlotField, string>> = {
  scoring: { BASE_URL: 'LLM_SCORING_BASE_URL', API_KEY: 'LLM_SCORING_API_KEY', MODEL: 'LLM_SCORING_MODEL', TIMEOUT_SECONDS: 'LLM_SCORING_TIMEOUT_SECONDS', CONCURRENCY: 'LLM_SCORING_CONCURRENCY' },
  clustering: { BASE_URL: 'LLM_CLUSTERING_BASE_URL', API_KEY: 'LLM_CLUSTERING_API_KEY', MODEL: 'LLM_CLUSTERING_MODEL', TIMEOUT_SECONDS: 'LLM_CLUSTERING_TIMEOUT_SECONDS', CONCURRENCY: 'LLM_CLUSTERING_CONCURRENCY' },
  synthesis: { BASE_URL: 'LLM_SYNTHESIS_BASE_URL', API_KEY: 'LLM_SYNTHESIS_API_KEY', MODEL: 'LLM_SYNTHESIS_MODEL', TIMEOUT_SECONDS: 'LLM_SYNTHESIS_TIMEOUT_SECONDS', CONCURRENCY: 'LLM_SYNTHESIS_CONCURRENCY' },
  deep_analysis: { BASE_URL: 'LLM_DEEP_ANALYSIS_BASE_URL', API_KEY: 'LLM_DEEP_ANALYSIS_API_KEY', MODEL: 'LLM_DEEP_ANALYSIS_MODEL', TIMEOUT_SECONDS: 'LLM_DEEP_ANALYSIS_TIMEOUT_SECONDS', CONCURRENCY: 'LLM_DEEP_ANALYSIS_CONCURRENCY' },
  embeddings: { BASE_URL: 'LLM_EMBEDDINGS_BASE_URL', API_KEY: 'LLM_EMBEDDINGS_API_KEY', MODEL: 'LLM_EMBEDDINGS_MODEL', TIMEOUT_SECONDS: 'LLM_EMBEDDINGS_TIMEOUT_SECONDS', CONCURRENCY: 'LLM_EMBEDDINGS_CONCURRENCY' },
};

export const SLOT_LABELS: Record<SlotName, string> = {
  scoring: 'scoring',
  clustering: 'clustering',
  synthesis: 'synthesis',
  deep_analysis: 'deep analysis',
  embeddings: 'embeddings',
};

