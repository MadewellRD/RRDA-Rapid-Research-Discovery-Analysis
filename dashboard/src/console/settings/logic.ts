import { Setting, SettingHistoryEntry, SettingRejection, SettingSource, SlotName } from '../api/types';

/** A nav section and the registry groups on its page, in the order the registry lists them. */
export type Section = { name: string; groups: Array<{ name: string; settings: Setting[] }> };

/** "Models: scoring" and "Models: endpoint 1" belong to the section "Models"; a group with no colon is its own section. */
export function sectionOf(group: string): string {
  const i = group.indexOf(':');
  return i === -1 ? group : group.slice(0, i);
}

export function sectionsOf(settings: Setting[]): Section[] {
  const sections: Section[] = [];
  for (const s of settings) {
    const name = sectionOf(s.group);
    let section = sections.find((x) => x.name === name);
    if (!section) sections.push((section = { name, groups: [] }));
    let group = section.groups.find((g) => g.name === s.group);
    if (!group) section.groups.push((group = { name: s.group, settings: [] }));
    group.settings.push(s);
  }
  return sections;
}

/** The slot a group configures, or null. Slot groups are the only ones the test endpoint can check. */
export function slotOfGroup(group: string): SlotName | null {
  switch (group) {
    case 'Models: scoring': return 'scoring';
    case 'Models: clustering': return 'clustering';
    case 'Models: synthesis': return 'synthesis';
    case 'Models: deep analysis': return 'deep_analysis';
    case 'Models: embeddings': return 'embeddings';
    default: return null;
  }
}

/** Processes still running an older value than the one saved. */
export function pendingProcesses(s: Setting): string[] {
  return Object.entries(s.runtime)
    .filter(([, r]) => r.pendingRestart)
    .map(([name]) => name);
}

export const SOURCE_WORDS: Record<SettingSource, string> = {
  database: 'saved in the console',
  environment: 'from the environment',
  default: 'the built-in default',
  unset: 'not set',
};

/** What the setting is now, in words. A secret is only ever "set" or "not set". */
export function currentValue(s: Setting): string {
  if (s.secret) return s.effective.isSet ? 'Set' : 'Not set';
  const v = s.effective.value;
  return v === null || v === '' ? 'Not set' : v;
}

export function applyWords(s: Setting): string {
  if (s.apply === 'live') return 'Applies within about 30 seconds';
  if (s.apply === 'restart') return 'Applies when the process restarts';
  return 'Environment only';
}

/** A first check on a draft so an obvious mistake does not cost a request. The API stays the judge. */
export function draftProblem(s: Setting, draft: string): string | null {
  const value = draft.trim();
  if (value === '') return s.secret ? 'Type the new value. To remove the saved one, use Remove saved value.' : 'Type a value, or use Remove saved value to fall back.';
  if (s.type === 'int') {
    if (!/^-?\d+$/.test(value)) return 'Must be a whole number.';
    const n = Number.parseInt(value, 10);
    if (s.min !== undefined && n < s.min) return `Must be at least ${s.min}.`;
    if (s.max !== undefined && n > s.max) return `Must be at most ${s.max}.`;
  }
  if (s.type === 'url' && !/^https?:\/\/\S+$/i.test(value)) return 'Must be a web address starting with http:// or https://.';
  if (s.type === 'email' && !/^[^\s@]+@[^\s@]+$/.test(value)) return 'Must be an email address.';
  if (s.type === 'enum' && s.options && !s.options.includes(value)) return `Must be one of ${s.options.join(', ')}.`;
  return null;
}

/** What the API refused, in words, keyed by the setting. */
export function rejectionsFrom(body: unknown): SettingRejection[] {
  if (!body || typeof body !== 'object' || !('errors' in body)) return [];
  const errors = (body as { errors: unknown }).errors;
  if (!Array.isArray(errors)) return [];
  return errors.filter((e): e is SettingRejection => !!e && typeof e === 'object' && typeof (e as SettingRejection).key === 'string' && typeof (e as SettingRejection).message === 'string');
}

export function rejectionText(r: SettingRejection): string {
  if (r.code === 'master_key_missing') return 'Secrets cannot be saved because SETTINGS_MASTER_KEY is not configured on the API.';
  if (r.code === 'env_only') return 'This value can only be changed in the environment.';
  return r.message;
}

/** One history line: a secret never shows a value, a reset says so. */
export function historyLine(h: SettingHistoryEntry): string {
  if (h.secret) return h.action === 'reset' ? 'Secret removed' : 'Secret replaced';
  if (h.action === 'reset') return `Saved value removed (was ${h.oldValue ?? 'not set'})`;
  return `${h.oldValue ?? 'not set'} became ${h.newValue ?? 'not set'}`;
}

export function slotResultLine(r: { ok: boolean; endpoint?: string; model?: string; server?: string; latencyMs: number; dimensions?: number; error?: string }): string {
  const where = [r.model, r.server ? `at ${r.server}` : null, r.endpoint ? `(endpoint ${r.endpoint})` : null].filter(Boolean).join(' ');
  const secs = (r.latencyMs / 1000).toFixed(r.latencyMs < 10_000 ? 1 : 0);
  if (!r.ok) return `Failed after ${secs} s${where ? `, ${where}` : ''}: ${r.error ?? 'no reason was given'}`;
  return `Answered in ${secs} s${where ? `, ${where}` : ''}${r.dimensions !== undefined ? `, ${r.dimensions} dimensions` : ''}.`;
}

const valueOf = (settings: Setting[], suffix: string): Setting | undefined => settings.find((s) => s.key.endsWith(suffix));
const shown = (s: Setting | undefined): string | null => (s && !s.secret && s.effective.value ? s.effective.value : null);

/** One line saying what a model group is set to now, so a collapsed group still answers "what is it running?". */
export function groupSummary(group: string, settings: Setting[]): string | null {
  if (group.startsWith('Models: endpoint')) {
    const name = shown(valueOf(settings, '_NAME'));
    const url = shown(valueOf(settings, '_BASE_URL'));
    if (!name && !url) return 'Not in use.';
    return [name ?? 'unnamed', url].filter(Boolean).join(', ');
  }
  if (slotOfGroup(group) === null) return null;
  const model = shown(valueOf(settings, '_MODEL'));
  const endpoint = shown(valueOf(settings, '_ENDPOINT'));
  const timeout = shown(valueOf(settings, '_TIMEOUT_SECONDS'));
  const parts = [
    model ? `model ${model}` : 'model from the provider settings',
    endpoint ? `endpoint ${endpoint}` : group === 'Models: scoring' ? 'provider endpoint' : 'the scoring endpoint',
    timeout ? `${timeout} s timeout` : null,
  ];
  return parts.filter(Boolean).join(', ');
}
