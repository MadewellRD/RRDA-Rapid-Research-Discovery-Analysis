/**
 * Settings registry (DEC-20261223-007, DEF-20261222-001).
 *
 * The single declaration of every operator-visible setting: what it is, who
 * may change it, and when a change takes effect. A key appears here only if
 * running code reads it, through getSetting(). The console renders this
 * registry; it never invents keys.
 *
 * apply modes:
 *   live      a stored override takes effect in each process within one refresh
 *             interval, because the reader calls getSetting() at every use.
 *   restart   a stored override is picked up when a process starts; until then
 *             the process keeps the value it started with and the console shows
 *             the key as pending restart.
 *   env-only  never writable through the API. The value comes from the
 *             environment (a security control, or the bootstrap value that
 *             protects everything else).
 *
 * Secrets are writable and database-authoritative. They are stored only as
 * authenticated ciphertext (src/config/secretBox.ts), are never returned by
 * any endpoint, and are reported as set or unset.
 */

import { ENDPOINT_KEYS, SLOT_KEYS, SLOT_LABELS, SLOT_NAMES, type SlotName } from '../llm/slotKeys.js';

export type SettingType = 'string' | 'int' | 'bool' | 'url' | 'email' | 'enum';
export type ProcessName = 'api' | 'scheduler';
export type ApplyMode = 'live' | 'restart' | 'env-only';

export interface SettingDefinition {
  key: string;
  /** Short user-facing name. */
  label: string;
  /** Processes whose code reads this key at runtime. */
  readBy: readonly ProcessName[];
  group: string;
  description: string;
  type: SettingType;
  apply: ApplyMode;
  secret: boolean;
  /** Value used when neither an override nor the environment supplies one. */
  default?: string;
  /** Allowed values for type enum. */
  options?: readonly string[];
  /** Inclusive bounds for type int. */
  min?: number;
  max?: number;
}

/**
 * G-11: one group of five settings per model slot. Unset fields inherit as
 * documented on resolveSlot() in src/llm/slots.ts, so an unchanged .env keeps
 * resolving to the endpoint and model it always did. The API key is a secret
 * and, like every secret, applies on restart; the rest apply live.
 */
function endpointSettings(index: number): SettingDefinition[] {
  const n = index + 1;
  const keys = ENDPOINT_KEYS[index];
  const group = `Models: endpoint ${n}`;
  const where = `Slots choose it by this name. The name "default" is reserved for the provider settings above.`;
  return [
    { key: keys.NAME, label: `Endpoint ${n}: name`, readBy: ['api', 'scheduler'], group, description: `Name of model endpoint ${n}, for example laptop or openai. ${where} Unset: this endpoint is unused.`, type: 'string', apply: 'live', secret: false },
    { key: keys.BASE_URL, label: `Endpoint ${n}: server URL`, readBy: ['api', 'scheduler'], group, description: `OpenAI-compatible base URL, for example http://127.0.0.1:8080/v1 for a local server or https://api.openai.com/v1.`, type: 'url', apply: 'live', secret: false },
    { key: keys.API_KEY, label: `Endpoint ${n}: API key`, readBy: ['api', 'scheduler'], group, description: `API key for this server. Leave unset for a local server that needs none. The key is sent only to this endpoint's URL.`, type: 'string', apply: 'restart', secret: true },
    { key: keys.CONCURRENCY, label: `Endpoint ${n}: concurrent calls`, readBy: ['api', 'scheduler'], group, description: `Most simultaneous calls to this server, across every slot that uses it. Unset: 1 for a private or loopback address (a single local model queues parallel calls and times out), 4 for any other.`, type: 'int', min: 1, max: 64, apply: 'live', secret: false },
  ];
}

function slotSettings(slot: SlotName): SettingDefinition[] {
  const label = SLOT_LABELS[slot];
  const group = `Models: ${label}`;
  const keys = SLOT_KEYS[slot];
  const inherits = slot === 'scoring' ? 'Unset: the provider settings above (the endpoint named "default").' : 'Unset: the scoring slot\'s endpoint.';
  return [
    { key: keys.ENDPOINT, label: `${label}: endpoint`, readBy: ['api', 'scheduler'], group, description: `Name of the model endpoint ${label} calls. ${inherits}`, type: 'string', apply: 'live', secret: false },
    { key: keys.MODEL, label: `${label}: model`, readBy: ['api', 'scheduler'], group, description: `Model name for ${label}. ${slot === 'embeddings' ? 'Unset: text-embedding-3-small.' : 'Unset: the model the provider settings chose for this task.'}`, type: 'string', apply: 'live', secret: false },
    { key: keys.TIMEOUT_SECONDS, label: `${label}: timeout (seconds)`, readBy: ['api', 'scheduler'], group, description: `Request timeout for ${label}. A local model on modest hardware needs 600 to 1800; a hosted one 60. Unset: LLM_TIMEOUT_SECONDS, else 1800.`, type: 'int', min: 1, max: 86400, apply: 'live', secret: false },
  ];
}

export const SETTINGS: readonly SettingDefinition[] = [
  // LLM provider
  { key: 'LLM_PROVIDER', label: 'LLM provider', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'Provider for scoring, analysis and innovation: openai or bitnet (any OpenAI-compatible local endpoint).', type: 'enum', options: ['openai', 'bitnet'], apply: 'restart', secret: false, default: 'openai' },
  { key: 'BITNET_BASE_URL', label: 'Local model endpoint', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'OpenAI-compatible base URL used when LLM_PROVIDER is bitnet.', type: 'url', apply: 'restart', secret: false, default: 'http://localhost:8080/v1' },
  { key: 'BITNET_MODEL', label: 'Local model name', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'Model name sent to the local endpoint, for both scoring and creative synthesis.', type: 'string', apply: 'restart', secret: false, default: 'bitnet-b1.58-2B-4T' },
  { key: 'INNOVATION_MODEL', label: 'Hosted scoring model', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'Hosted-provider model for scoring and clustering.', type: 'string', apply: 'restart', secret: false, default: 'gpt-4o-mini' },
  { key: 'INNOVATION_CREATIVE_MODEL', label: 'Hosted creative model', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'Hosted-provider model for creative synthesis.', type: 'string', apply: 'restart', secret: false, default: 'gpt-4o' },
  { key: 'OPENAI_API_KEY', label: 'OpenAI API key', readBy: ['api', 'scheduler'], group: 'LLM provider', description: 'OpenAI API key.', type: 'string', apply: 'restart', secret: true },

  // Notifications
  { key: 'ALERT_CHAT', label: 'Alert chat product', readBy: ['scheduler'], group: 'Notifications', description: 'Which team chat receives alerts, digests and reports: slack (SLACK_WEBHOOK_URL) or teams (TEAMS_WEBHOOK_URL). Email is independent of this choice.', type: 'enum', options: ['slack', 'teams'], apply: 'live', secret: false, default: 'slack' },
  { key: 'TEAMS_WEBHOOK_URL', label: 'Teams webhook', readBy: ['scheduler'], group: 'Notifications', description: 'Microsoft Teams Workflows webhook URL ("When a Teams webhook request is received"). The retired Office 365 connector URLs do not work.', type: 'url', apply: 'restart', secret: true },
  { key: 'ALERT_MAX_PER_HOUR', label: 'Real-time alerts per hour', readBy: ['scheduler'], group: 'Notifications', description: 'Most CRITICAL and HIGH alerts sent in a rolling hour. Further ones are recorded as not delivered and stay in the daily digest.', type: 'int', min: 1, max: 1000, apply: 'live', secret: false, default: '10' },
  { key: 'ALERT_EMAIL', label: 'Alert recipient', readBy: ['scheduler'], group: 'Notifications', description: 'Recipient for alert and digest email.', type: 'email', apply: 'live', secret: false, default: 'alerts@example.com' },
  { key: 'SMTP_HOST', label: 'SMTP host', readBy: ['scheduler'], group: 'Notifications', description: 'SMTP server hostname.', type: 'string', apply: 'restart', secret: false, default: 'smtp.example.com' },
  { key: 'SMTP_PORT', label: 'SMTP port', readBy: ['scheduler'], group: 'Notifications', description: 'SMTP server port.', type: 'int', min: 1, max: 65535, apply: 'restart', secret: false, default: '587' },
  { key: 'SMTP_USER', label: 'SMTP user', readBy: ['scheduler'], group: 'Notifications', description: 'SMTP username, also used as the From address.', type: 'string', apply: 'restart', secret: false, default: '' },
  { key: 'SMTP_PASSWORD', label: 'SMTP password', readBy: ['scheduler'], group: 'Notifications', description: 'SMTP password.', type: 'string', apply: 'restart', secret: true },
  { key: 'SLACK_WEBHOOK_URL', label: 'Slack webhook', readBy: ['scheduler'], group: 'Notifications', description: 'Slack incoming webhook URL.', type: 'url', apply: 'restart', secret: true },

  // Deep analysis storage
  { key: 'ENABLE_AUTO_ANALYSIS', label: 'Automatic deep analysis', readBy: ['scheduler'], group: 'Deep analysis', description: 'When on, the scheduler deep-analyses HIGH and CRITICAL GitHub discoveries by itself, a few at a time. Off stops it before the next clone.', type: 'bool', apply: 'live', secret: false, default: 'true' },
  { key: 'DEEP_ANALYSIS_MAX_PER_RUN', label: 'Deep analyses per run', readBy: ['scheduler'], group: 'Deep analysis', description: 'Most repositories the scheduler deep-analyses in one ten-minute run. Each takes a clone and one model call, so on a slow local model keep it low.', type: 'int', min: 1, max: 20, apply: 'live', secret: false, default: '2' },
  { key: 'MAX_CLONE_SIZE_MB', label: 'Largest clone (MB)', readBy: ['scheduler'], group: 'Deep analysis', description: 'Largest repository clone accepted for deep analysis, in MB.', type: 'int', min: 1, max: 20000, apply: 'restart', secret: false, default: '500' },
  { key: 'CLONE_RETENTION_HOURS', label: 'Clone retention (hours)', readBy: ['scheduler'], group: 'Deep analysis', description: 'How long a clone is kept on disk, in hours.', type: 'int', min: 1, max: 720, apply: 'restart', secret: false, default: '1' },

  // GitHub
  { key: 'GITHUB_TOKEN_1', label: 'GitHub token 1', readBy: ['api', 'scheduler'], group: 'GitHub', description: 'Primary GitHub API token.', type: 'string', apply: 'restart', secret: true },
  { key: 'GITHUB_TOKEN_2', label: 'GitHub token 2', readBy: ['api', 'scheduler'], group: 'GitHub', description: 'Secondary GitHub API token for rate-limit rotation.', type: 'string', apply: 'restart', secret: true },
  { key: 'GITHUB_USERNAME_1', label: 'GitHub label 1', readBy: ['api', 'scheduler'], group: 'GitHub', description: 'Optional log label for the primary token.', type: 'string', apply: 'restart', secret: false },
  { key: 'GITHUB_USERNAME_2', label: 'GitHub label 2', readBy: ['api', 'scheduler'], group: 'GitHub', description: 'Optional log label for the secondary token.', type: 'string', apply: 'restart', secret: false },

  // Bootstrap and security controls: environment only, shown so they are visibly not editable
  { key: 'SETTINGS_MASTER_KEY', label: 'Master encryption key', readBy: ['api', 'scheduler'], group: 'Security', description: 'Master key that encrypts secret settings at rest. Cannot live in the database it protects.', type: 'string', apply: 'env-only', secret: true },
  { key: 'INNOVATION_CYCLE_MINUTES', label: 'Innovation cycle (minutes)', readBy: ['scheduler'], group: 'Scheduling', description: 'How often the Innovation Agent runs. A change is applied by the running scheduler within one config poll interval, with no restart.', type: 'enum', options: ['5', '10', '15', '20', '30', '60', '120', '180', '360', '720', '1440'], apply: 'live', secret: false, default: '20' },
  { key: 'ENABLE_SCHEDULER', label: 'Scheduler enabled', readBy: ['scheduler'], group: 'Scheduling', description: 'When false the scheduler process exits at start without scheduling scans. Read before settings load, so it is environment only.', type: 'bool', apply: 'env-only', secret: false, default: 'true' },
  { key: 'API_KEY', label: 'Admin API key', readBy: ['api'], group: 'Security', description: 'Admin API key for the console and admin endpoints.', type: 'string', apply: 'env-only', secret: true },
  // API
  { key: 'CORS_ORIGINS', label: 'Allowed browser origins', readBy: ['api'], group: 'API', description: 'Comma-separated browser origins allowed to call the API. Environment only: it is a security control.', type: 'string', apply: 'env-only', secret: false },
  // Model slots (G-11)
  ...ENDPOINT_KEYS.flatMap((_, i) => endpointSettings(i)),
  ...SLOT_NAMES.flatMap(slotSettings),
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

export function getDefinition(key: string): SettingDefinition | undefined {
  return BY_KEY.get(key);
}

export function isWritable(def: SettingDefinition): boolean {
  return def.apply !== 'env-only';
}

/** Plain-words reason a key cannot be edited through the API, or null when it can. */
export function readOnlyReason(def: SettingDefinition): string | null {
  if (isWritable(def)) return null;
  return 'Environment only: set it in the deployment environment and restart. It is deliberately not stored in the database.';
}

export type ValidationResult = { ok: true; value: string } | { ok: false; message: string };

/** Validates and normalises a proposed override for a writable key. */
export function validateValue(def: SettingDefinition, raw: unknown): ValidationResult {
  if (typeof raw !== 'string') return { ok: false, message: 'value must be a string' };
  const value = raw.trim();
  if (value === '') return { ok: false, message: 'value must not be empty; send null to remove the override' };
  switch (def.type) {
    case 'enum':
      return def.options?.includes(value) ? { ok: true, value } : { ok: false, message: `must be one of: ${def.options?.join(', ')}` };
    case 'bool':
      return value === 'true' || value === 'false' ? { ok: true, value } : { ok: false, message: 'must be true or false' };
    case 'int': {
      if (!/^-?\d+$/.test(value)) return { ok: false, message: 'must be a whole number' };
      const n = Number.parseInt(value, 10);
      if (def.min !== undefined && n < def.min) return { ok: false, message: `must be at least ${def.min}` };
      if (def.max !== undefined && n > def.max) return { ok: false, message: `must be at most ${def.max}` };
      return { ok: true, value: String(n) };
    }
    case 'url': {
      try {
        const u = new URL(value);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, message: 'must be an http or https URL' };
        return { ok: true, value };
      } catch {
        return { ok: false, message: 'must be a valid URL' };
      }
    }
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? { ok: true, value } : { ok: false, message: 'must be an email address' };
    default:
      return value.length <= 500 ? { ok: true, value } : { ok: false, message: 'must be at most 500 characters' };
  }
}
