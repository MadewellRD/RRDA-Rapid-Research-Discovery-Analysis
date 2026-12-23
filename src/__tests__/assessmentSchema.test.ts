import { describe, it, expect } from 'vitest';
import { parseAssessment, AssessmentValidationError, extractJsonText } from '../core/assessmentSchema.js';

const valid = {
  level: 'HIGH',
  threatScore: 7.5,
  opportunityScore: 8,
  reasoning: 'Strong signal.',
  recommendedAction: 'Track the team.',
  shouldAnalyzeDeep: true,
};

function issuesOf(input: string): string[] {
  try {
    parseAssessment(input);
  } catch (err) {
    if (err instanceof AssessmentValidationError) return err.issues;
    throw err;
  }
  throw new Error('expected a validation error');
}

describe('parseAssessment (G-12)', () => {
  it('accepts a well-formed reply', () => {
    expect(parseAssessment(JSON.stringify(valid))).toEqual(valid);
  });

  it('normalizes the level to upper case', () => {
    expect(parseAssessment(JSON.stringify({ ...valid, level: ' medium ' })).level).toBe('MEDIUM');
  });

  it('accepts numeric strings for scores and rounds to two decimals', () => {
    const r = parseAssessment(JSON.stringify({ ...valid, threatScore: '6.456', opportunityScore: '0' }));
    expect(r.threatScore).toBe(6.46);
    expect(r.opportunityScore).toBe(0);
  });

  it('accepts a fenced reply and a reply wrapped in prose', () => {
    expect(parseAssessment('```json\n' + JSON.stringify(valid) + '\n```').level).toBe('HIGH');
    expect(parseAssessment('Here is my answer: ' + JSON.stringify(valid) + ' Hope that helps.').level).toBe('HIGH');
  });

  it('defaults missing reasoning and action to empty text and leaves the deep flag unset', () => {
    const r = parseAssessment(JSON.stringify({ level: 'LOW', threatScore: 1, opportunityScore: 2 }));
    expect(r.reasoning).toBe('');
    expect(r.recommendedAction).toBe('');
    expect(r.shouldAnalyzeDeep).toBeUndefined();
  });

  it('rejects a label outside the five levels', () => {
    expect(issuesOf(JSON.stringify({ ...valid, level: 'HIGH/CRITICAL' }))[0]).toMatch(/level must be exactly one of/);
    expect(issuesOf(JSON.stringify({ ...valid, level: undefined }))[0]).toMatch(/level/);
  });

  it('rejects out-of-range scores rather than clamping them', () => {
    expect(issuesOf(JSON.stringify({ ...valid, threatScore: 85 }))[0]).toMatch(/threatScore must be from 0 to 10, got 85/);
    expect(issuesOf(JSON.stringify({ ...valid, opportunityScore: -1 }))[0]).toMatch(/opportunityScore/);
  });

  it('rejects missing, non-numeric and non-finite scores', () => {
    expect(issuesOf(JSON.stringify({ ...valid, threatScore: undefined }))[0]).toMatch(/threatScore must be a number/);
    expect(issuesOf(JSON.stringify({ ...valid, opportunityScore: 'high' }))[0]).toMatch(/opportunityScore must be a number/);
    expect(issuesOf(JSON.stringify({ ...valid, threatScore: '' }))[0]).toMatch(/threatScore must be a number/);
  });

  it('lists every problem at once', () => {
    const issues = issuesOf(JSON.stringify({ level: 'x', threatScore: 99, opportunityScore: null }));
    expect(issues).toHaveLength(3);
  });

  it('rejects text that is not a JSON object', () => {
    expect(issuesOf('I think this is high value')[0]).toMatch(/not valid JSON/);
    expect(issuesOf('[1,2,3]')[0]).toMatch(/single JSON object/);
    expect(issuesOf('')[0]).toMatch(/not valid JSON/);
    expect(() => parseAssessment(null)).toThrow(AssessmentValidationError);
  });

  it('keeps a bounded snippet of the raw reply on the error', () => {
    try {
      parseAssessment('x'.repeat(1000));
    } catch (err) {
      expect((err as AssessmentValidationError).rawSnippet).toHaveLength(300);
    }
  });

  it('reads the deep flag from a boolean or the strings true and false, otherwise leaves it unset', () => {
    expect(parseAssessment(JSON.stringify({ ...valid, shouldAnalyzeDeep: 'false' })).shouldAnalyzeDeep).toBe(false);
    expect(parseAssessment(JSON.stringify({ ...valid, shouldAnalyzeDeep: 'maybe' })).shouldAnalyzeDeep).toBeUndefined();
  });

  it('extractJsonText returns the outermost object span', () => {
    expect(extractJsonText('noise {"a":{"b":1}} tail')).toBe('{"a":{"b":1}}');
  });
});
