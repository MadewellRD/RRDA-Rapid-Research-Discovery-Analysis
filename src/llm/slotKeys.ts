/**
 * G-11: the names of the model endpoints and slots and their setting keys. A
 * leaf module with no imports so the settings registry can build its
 * definitions from it without an import cycle (registry -> slots -> settings ->
 * registry).
 *
 * Two kinds of setting. An endpoint is a named server (base URL, optional key,
 * concurrency) defined once. A slot is a task that calls a model (scoring,
 * clustering, synthesis, deep analysis, embeddings); it picks an endpoint by
 * name and sets its own model and timeout. The registry has no structured or
 * dynamic keys, so the endpoint list is a fixed pool of four named entries.
 */
export type SlotName = 'scoring' | 'clustering' | 'synthesis' | 'deep_analysis' | 'embeddings';
export const SLOT_NAMES: readonly SlotName[] = ['scoring', 'clustering', 'synthesis', 'deep_analysis', 'embeddings'];

export type SlotField = 'ENDPOINT' | 'MODEL' | 'TIMEOUT_SECONDS';
export const SLOT_FIELDS: readonly SlotField[] = ['ENDPOINT', 'MODEL', 'TIMEOUT_SECONDS'];

export type EndpointField = 'NAME' | 'BASE_URL' | 'API_KEY' | 'CONCURRENCY';
export const ENDPOINT_FIELDS: readonly EndpointField[] = ['NAME', 'BASE_URL', 'API_KEY', 'CONCURRENCY'];

/** Number of named endpoints the operator can define. */
export const ENDPOINT_COUNT = 4;

/** Reserved endpoint name: the server the legacy provider settings (LLM_PROVIDER, BITNET_*, OPENAI_API_KEY) describe. */
export const DEFAULT_ENDPOINT_NAME = 'default';

/**
 * Every key, spelled out. The registry is built from these tables, and the
 * settings contract test requires each registered key to be read by name in
 * running code, so the names stay literal here.
 */
export const SLOT_KEYS: Record<SlotName, Record<SlotField, string>> = {
  scoring: { ENDPOINT: 'LLM_SCORING_ENDPOINT', MODEL: 'LLM_SCORING_MODEL', TIMEOUT_SECONDS: 'LLM_SCORING_TIMEOUT_SECONDS' },
  clustering: { ENDPOINT: 'LLM_CLUSTERING_ENDPOINT', MODEL: 'LLM_CLUSTERING_MODEL', TIMEOUT_SECONDS: 'LLM_CLUSTERING_TIMEOUT_SECONDS' },
  synthesis: { ENDPOINT: 'LLM_SYNTHESIS_ENDPOINT', MODEL: 'LLM_SYNTHESIS_MODEL', TIMEOUT_SECONDS: 'LLM_SYNTHESIS_TIMEOUT_SECONDS' },
  deep_analysis: { ENDPOINT: 'LLM_DEEP_ANALYSIS_ENDPOINT', MODEL: 'LLM_DEEP_ANALYSIS_MODEL', TIMEOUT_SECONDS: 'LLM_DEEP_ANALYSIS_TIMEOUT_SECONDS' },
  embeddings: { ENDPOINT: 'LLM_EMBEDDINGS_ENDPOINT', MODEL: 'LLM_EMBEDDINGS_MODEL', TIMEOUT_SECONDS: 'LLM_EMBEDDINGS_TIMEOUT_SECONDS' },
};

export const ENDPOINT_KEYS: ReadonlyArray<Record<EndpointField, string>> = [
  { NAME: 'LLM_ENDPOINT_1_NAME', BASE_URL: 'LLM_ENDPOINT_1_BASE_URL', API_KEY: 'LLM_ENDPOINT_1_API_KEY', CONCURRENCY: 'LLM_ENDPOINT_1_CONCURRENCY' },
  { NAME: 'LLM_ENDPOINT_2_NAME', BASE_URL: 'LLM_ENDPOINT_2_BASE_URL', API_KEY: 'LLM_ENDPOINT_2_API_KEY', CONCURRENCY: 'LLM_ENDPOINT_2_CONCURRENCY' },
  { NAME: 'LLM_ENDPOINT_3_NAME', BASE_URL: 'LLM_ENDPOINT_3_BASE_URL', API_KEY: 'LLM_ENDPOINT_3_API_KEY', CONCURRENCY: 'LLM_ENDPOINT_3_CONCURRENCY' },
  { NAME: 'LLM_ENDPOINT_4_NAME', BASE_URL: 'LLM_ENDPOINT_4_BASE_URL', API_KEY: 'LLM_ENDPOINT_4_API_KEY', CONCURRENCY: 'LLM_ENDPOINT_4_CONCURRENCY' },
];

export const SLOT_LABELS: Record<SlotName, string> = {
  scoring: 'scoring',
  clustering: 'clustering',
  synthesis: 'synthesis',
  deep_analysis: 'deep analysis',
  embeddings: 'embeddings',
};
