import { describe, expect, it } from 'vitest';
import { Setting } from '../../console/api/types';
import { applyWords, groupSummary, currentValue, draftProblem, historyLine, pendingProcesses, rejectionText, rejectionsFrom, sectionOf, sectionsOf, slotOfGroup, slotResultLine } from '../../console/settings/logic';

const make = (over: Partial<Setting>): Setting => ({
  key: 'K', group: 'G', label: 'L', description: 'D', readBy: ['api'], type: 'string', secret: false, apply: 'live', writable: true,
  readOnlyReason: null, controlledBy: 'database', default: null,
  effective: { value: null, isSet: false, source: 'unset', updatedAt: null }, stored: null, runtime: {}, ...over,
});

describe('sections', () => {
  it('folds "Models: x" groups into one section and keeps registry order', () => {
    const list = [make({ key: 'A', group: 'Notifications' }), make({ key: 'B', group: 'Models: scoring' }), make({ key: 'C', group: 'Models: endpoint 1' }), make({ key: 'D', group: 'Notifications' })];
    const sections = sectionsOf(list);
    expect(sections.map((s) => s.name)).toEqual(['Notifications', 'Models']);
    expect(sections[1].groups.map((g) => g.name)).toEqual(['Models: scoring', 'Models: endpoint 1']);
    expect(sections[0].groups[0].settings.map((s) => s.key)).toEqual(['A', 'D']);
    expect(sectionOf('Deep analysis')).toBe('Deep analysis');
  });
  it('knows which groups are testable slots', () => {
    expect(slotOfGroup('Models: deep analysis')).toBe('deep_analysis');
    expect(slotOfGroup('Models: embeddings')).toBe('embeddings');
    expect(slotOfGroup('Models: endpoint 2')).toBeNull();
    expect(slotOfGroup('Notifications')).toBeNull();
  });
});

describe('what a setting says about itself', () => {
  it('never shows a secret, only set or not set', () => {
    expect(currentValue(make({ secret: true, effective: { value: 'LEAK', isSet: true, source: 'database', updatedAt: null } }))).toBe('Set');
    expect(currentValue(make({ secret: true }))).toBe('Not set');
  });
  it('shows plain values and not set', () => {
    expect(currentValue(make({ effective: { value: '600', isSet: true, source: 'environment', updatedAt: null } }))).toBe('600');
    expect(currentValue(make({}))).toBe('Not set');
  });
  it('says when each apply mode takes effect', () => {
    expect(applyWords(make({ apply: 'live' }))).toContain('30 seconds');
    expect(applyWords(make({ apply: 'restart' }))).toContain('restarts');
    expect(applyWords(make({ apply: 'env-only' }))).toBe('Environment only');
  });
  it('lists only the processes still on an old value', () => {
    const runtime = {
      api: { value: '1', set: true, source: 'database' as const, appliedUpdatedAt: null, pendingRestart: false, reportedAt: 'x' },
      scheduler: { value: '1', set: true, source: 'database' as const, appliedUpdatedAt: null, pendingRestart: true, reportedAt: 'x' },
    };
    expect(pendingProcesses(make({ runtime }))).toEqual(['scheduler']);
  });
});

describe('draftProblem', () => {
  it('rejects an empty draft and points to the way to fall back', () => {
    expect(draftProblem(make({}), '  ')).toContain('Remove saved value');
  });
  it('checks int format and bounds', () => {
    const s = make({ type: 'int', min: 1, max: 20 });
    expect(draftProblem(s, 'abc')).toBe('Must be a whole number.');
    expect(draftProblem(s, '0')).toBe('Must be at least 1.');
    expect(draftProblem(s, '21')).toBe('Must be at most 20.');
    expect(draftProblem(s, '2')).toBeNull();
  });
  it('checks url, email and enum', () => {
    expect(draftProblem(make({ type: 'url' }), 'ftp://x')).toContain('http');
    expect(draftProblem(make({ type: 'url' }), 'http://127.0.0.1:8080/v1')).toBeNull();
    expect(draftProblem(make({ type: 'email' }), 'nope')).toBe('Must be an email address.');
    expect(draftProblem(make({ type: 'email' }), 'a@b.co')).toBeNull();
    expect(draftProblem(make({ type: 'enum', options: ['a', 'b'] }), 'c')).toBe('Must be one of a, b.');
  });
});

describe('API answers in words', () => {
  it('reads rejections out of a 422 body and ignores junk', () => {
    expect(rejectionsFrom({ errors: [{ key: 'K', code: 'invalid_value', message: 'must be at least 1' }, 5, { code: 'x' }] })).toEqual([{ key: 'K', code: 'invalid_value', message: 'must be at least 1' }]);
    expect(rejectionsFrom(null)).toEqual([]);
    expect(rejectionsFrom({ errors: 'no' })).toEqual([]);
  });
  it('explains a missing master key and an environment-only key', () => {
    expect(rejectionText({ key: 'K', code: 'master_key_missing', message: 'x' })).toContain('SETTINGS_MASTER_KEY');
    expect(rejectionText({ key: 'K', code: 'env_only', message: 'x' })).toContain('environment');
    expect(rejectionText({ key: 'K', code: 'invalid_value', message: 'must be a whole number' })).toBe('must be a whole number');
  });
  it('writes history without ever showing a secret', () => {
    const base = { id: 1, key: 'K', changedAt: 'x', actor: 'admin' };
    expect(historyLine({ ...base, action: 'set', secret: true, oldValue: null, newValue: null })).toBe('Secret replaced');
    expect(historyLine({ ...base, action: 'reset', secret: true, oldValue: null, newValue: null })).toBe('Secret removed');
    expect(historyLine({ ...base, action: 'set', secret: false, oldValue: '1', newValue: '2' })).toBe('1 became 2');
    expect(historyLine({ ...base, action: 'reset', secret: false, oldValue: '2', newValue: null })).toBe('Saved value removed (was 2)');
  });
  it('words a slot test result', () => {
    expect(slotResultLine({ ok: true, endpoint: 'laptop', model: 'm', server: 'http://127.0.0.1:8080', latencyMs: 2400 })).toBe('Answered in 2.4 s, m at http://127.0.0.1:8080 (endpoint laptop).');
    expect(slotResultLine({ ok: true, latencyMs: 900, dimensions: 1536 })).toContain('1536 dimensions');
    expect(slotResultLine({ ok: false, latencyMs: 61_000, error: 'timed out' })).toBe('Failed after 61 s: timed out');
  });
});

describe('groupSummary', () => {
  const val = (key: string, group: string, value: string | null, secret = false) =>
    make({ key, group, secret, effective: { value, isSet: value !== null, source: value === null ? 'unset' : 'database', updatedAt: null } });
  it('describes an unset slot as inheriting', () => {
    const g = [val('LLM_CLUSTERING_ENDPOINT', 'Models: clustering', null), val('LLM_CLUSTERING_MODEL', 'Models: clustering', null), val('LLM_CLUSTERING_TIMEOUT_SECONDS', 'Models: clustering', null)];
    expect(groupSummary('Models: clustering', g)).toBe('model from the provider settings, the scoring endpoint');
  });
  it('names model, endpoint and timeout when set', () => {
    const g = [val('LLM_SYNTHESIS_ENDPOINT', 'Models: synthesis', 'cloud'), val('LLM_SYNTHESIS_MODEL', 'Models: synthesis', 'gpt'), val('LLM_SYNTHESIS_TIMEOUT_SECONDS', 'Models: synthesis', '120')];
    expect(groupSummary('Models: synthesis', g)).toBe('model gpt, endpoint cloud, 120 s timeout');
  });
  it('summarises an endpoint without ever using its key', () => {
    const g = [val('LLM_ENDPOINT_1_NAME', 'Models: endpoint 1', 'laptop'), val('LLM_ENDPOINT_1_BASE_URL', 'Models: endpoint 1', 'http://127.0.0.1:8080/v1'), val('LLM_ENDPOINT_1_API_KEY', 'Models: endpoint 1', 'SECRET', true)];
    expect(groupSummary('Models: endpoint 1', g)).toBe('laptop, http://127.0.0.1:8080/v1');
    expect(groupSummary('Models: endpoint 3', [val('LLM_ENDPOINT_3_NAME', 'Models: endpoint 3', null)])).toBe('Not in use.');
    expect(groupSummary('Notifications', [])).toBeNull();
  });
});
