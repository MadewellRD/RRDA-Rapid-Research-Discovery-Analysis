import { IntelligenceLevel } from '../types/index.js';

/**
 * Validation of the scoring model's JSON reply (capability gap G-12).
 *
 * The reply used to be JSON.parse'd and trusted. A label such as "Medium" or
 * "HIGH/CRITICAL", a score of 85, or a missing field was stored as given and
 * then fell out of every level filter and of the Innovation Agent's query.
 * Small local models are exactly where this happens, so the reply is checked
 * here and an invalid one is sent back once for repair before it is rejected.
 */

export const INTELLIGENCE_LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE'] as const;

export const MIN_SCORE = 0;
export const MAX_SCORE = 10;

export class AssessmentValidationError extends Error {
  constructor(
    readonly issues: string[],
    readonly rawSnippet: string
  ) {
    super(`Invalid assessment from model: ${issues.join('; ')}`);
    this.name = 'AssessmentValidationError';
  }
}

/** Strips a markdown code fence and, failing that, takes the outermost {...} span. */
export function extractJsonText(content: string): string {
  let text = content.trim();
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  if (text.startsWith('{')) return text;
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  return first !== -1 && last > first ? text.slice(first, last + 1) : text;
}

function readScore(value: unknown, name: string, issues: string[]): number {
  let n: number;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
  else n = Number.NaN;
  if (!Number.isFinite(n)) {
    issues.push(`${name} must be a number from ${MIN_SCORE} to ${MAX_SCORE}`);
    return 0;
  }
  if (n < MIN_SCORE || n > MAX_SCORE) {
    issues.push(`${name} must be from ${MIN_SCORE} to ${MAX_SCORE}, got ${n}`);
    return 0;
  }
  return Math.round(n * 100) / 100;
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === 'true') return true;
    if (v === 'false') return false;
  }
  return undefined;
}

/**
 * Parses and validates the model's reply. Throws AssessmentValidationError
 * listing every problem found, so the same list can be shown to the model.
 */
export function parseAssessment(content: string | null | undefined): IntelligenceLevel {
  const raw = content ?? '';
  const snippet = raw.slice(0, 300);

  let data: unknown;
  try {
    data = JSON.parse(extractJsonText(raw));
  } catch {
    throw new AssessmentValidationError(['the reply is not valid JSON'], snippet);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new AssessmentValidationError(['the reply must be a single JSON object'], snippet);
  }

  const record = data as Record<string, unknown>;
  const issues: string[] = [];

  const level = typeof record.level === 'string' ? record.level.trim().toUpperCase() : '';
  if (!(INTELLIGENCE_LEVELS as readonly string[]).includes(level)) {
    issues.push(`level must be exactly one of ${INTELLIGENCE_LEVELS.join(', ')}`);
  }
  const threatScore = readScore(record.threatScore, 'threatScore', issues);
  const opportunityScore = readScore(record.opportunityScore, 'opportunityScore', issues);

  if (issues.length > 0) throw new AssessmentValidationError(issues, snippet);

  const result: IntelligenceLevel = {
    level: level as IntelligenceLevel['level'],
    threatScore,
    opportunityScore,
    reasoning: readText(record.reasoning),
    recommendedAction: readText(record.recommendedAction),
  };
  const deep = readBoolean(record.shouldAnalyzeDeep);
  if (deep !== undefined) result.shouldAnalyzeDeep = deep;
  return result;
}
