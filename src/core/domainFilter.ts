/**
 * Domain relevance filter.
 *
 * Every discovery is checked against these keywords before any LLM call so that
 * off-topic noise costs nothing. The scheduler, the manual scan API and the scan
 * CLI all use this one filter (G-06); previously only the scheduler did, so a
 * dashboard "Trigger scan" or `npm run scan:*` sent every raw item to the model.
 *
 * Matching is on whole words, with an optional plural suffix. It used to be a
 * plain substring test, so two-letter keywords such as "ai" matched "main",
 * "said" and "maintain", and "cli" matched "climate", which let most off-topic
 * text through. "api" still matches "APIs", "agent" still matches "agents".
 */

export const DOMAIN_KEYWORDS: readonly string[] = [
  // Core
  'ai', 'agent', 'llm', 'automation', 'devtools', 'developer tool',
  'code generation', 'codegen', 'software development', 'sdlc', 'ci/cd',
  'autonomous', 'orchestration', 'pipeline', 'workflow',
  // Adjacent
  'api', 'saas', 'platform', 'infrastructure', 'testing', 'test framework',
  'deployment', 'monitoring', 'observability', 'debugging', 'profiling',
  'microservice', 'serverless', 'low-code', 'no-code', 'scaffold',
  // AI/ML
  'machine learning', 'deep learning', 'transformer', 'neural',
  'fine-tuning', 'fine tuning', 'prompt engineering', 'rag', 'embedding',
  'multi-agent', 'multiagent', 'mcp', 'model context protocol',
  'openai', 'anthropic', 'claude', 'gpt', 'langchain', 'llamaindex',
  // Enterprise
  'governance', 'compliance', 'security', 'audit', 'vulnerability',
  'quality assurance', 'code review', 'static analysis', 'linting',
  // Dev ecosystem
  'typescript', 'javascript', 'python', 'rust', 'golang', 'node',
  'react', 'nextjs', 'express', 'fastapi', 'django',
  'docker', 'kubernetes', 'terraform', 'github action',
  'database', 'postgres', 'redis', 'graphql', 'rest api', 'grpc',
  'open source', 'cli', 'sdk', 'framework', 'library',
  // Forms that plain pluralisation does not reach.
  'agentic', 'libraries', 'nodejs', 'reactjs',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// One alternation, compiled once. A keyword matches only when it is not glued to
// other letters or digits on either side; a trailing "s" or "es" is allowed.
const KEYWORD_PATTERN = new RegExp(
  `(?<![a-z0-9])(?:${[...DOMAIN_KEYWORDS].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})(?:e?s)?(?![a-z0-9])`
);

export function isRelevant(discovery: { title: string; description?: string; metadata?: any }): boolean {
  const text = [
    discovery.title || '',
    discovery.description || '',
    ...(discovery.metadata?.tags || []),
    ...(discovery.metadata?.keywords || []),
  ].join(' ').toLowerCase();

  return KEYWORD_PATTERN.test(text);
}

/** Splits discoveries into those worth scoring and those dropped. */
export function filterRelevant<T extends { title: string; description?: string; metadata?: any }>(
  discoveries: T[]
): { relevant: T[]; dropped: T[]; filtered: number } {
  const relevant: T[] = [];
  const dropped: T[] = [];
  for (const d of discoveries) (isRelevant(d) ? relevant : dropped).push(d);
  return { relevant, dropped, filtered: dropped.length };
}
