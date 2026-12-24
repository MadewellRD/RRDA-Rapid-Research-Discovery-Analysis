// Shapes of the console read API (docs/engineering-spec/console-api-contract.md, openapi.yaml).

export const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE'] as const;
export type Level = (typeof LEVELS)[number];

export type ScanJob = {
  id: string;
  source: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  startedAt: string;
  completedAt: string | null;
  discoveredCount: number | null;
  storedCount: number | null;
  error: string | null;
};

export type Overview = {
  asOf: string;
  windowDays: number;
  totals: { discoveries: number; unscored: number; markedForReview?: number };
  window: {
    byLevel: Record<Level | 'UNSCORED', number>;
    byStatus: Record<'discovered' | 'analyzed' | 'archived', number>;
    bySource: Array<{ source: string; count: number }>;
  };
  daily: Array<{ day: string; count: number; critical: number; maxThreat: number }>;
  latestJobs: ScanJob[];
  /** Stage 4. Absent on servers before it. */
  agent?: AgentActivity;
  filter?: { dropped: number; bySource: Array<{ source: string; count: number }> };
};

export const CYCLE_OUTCOMES = ['proposed', 'insufficient_signals', 'no_concept', 'duplicate', 'failed'] as const;
export type CycleOutcome = (typeof CYCLE_OUTCOMES)[number];

export type AgentActivity = {
  cycles: number;
  byOutcome: Record<CycleOutcome, number>;
  lastCycle: {
    startedAt: string;
    finishedAt: string;
    outcome: CycleOutcome;
    reason: string | null;
    error: string | null;
    proposalId: number | null;
  } | null;
};

export type Plate = {
  columns: ['id', 'sourceIndex', 'levelIndex', 'threat', 'opportunity', 'epochSeconds'];
  levels: Level[];
  sources: string[];
  points: Array<[number, number, number, number, number, number]>;
  count: number;
  total: number;
  truncated: boolean;
};

export type DiscoverySummary = {
  id: number;
  source: string;
  url: string;
  title: string;
  description: string | null;
  discovered_at: string;
  intelligence_level: string | null;
  threat_score: string | number | null;
  opportunity_score: string | number | null;
  status: 'discovered' | 'analyzed' | 'archived';
  /** The model's stated reason, recommended action and deep-analysis flag. Null for rows scored before they were kept. */
  reasoning?: string | null;
  recommended_action?: string | null;
  should_analyze_deep?: boolean | null;
  assessed_model?: string | null;
  assessed_at?: string | null;
  /** Present from API stage 2 (C-10). */
  mark?: 'review' | null;
  mark_note?: string | null;
};

export type DiscoveryPage = { items: DiscoverySummary[]; page: number; limit: number; total: number };

export type MarkResult = { discoveryId: number; state: 'review' | 'none'; note: string | null; updatedAt: string | null; changed: boolean };
export type BulkArchiveResult = { archived: number[]; alreadyArchived: number[]; notFound: number[] };

export const PROPOSAL_STATUSES = ['proposed', 'in_review', 'accepted', 'archived'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export type ProposalEvidence = {
  id: number;
  title: string;
  url: string;
  source: string;
  level: string | null;
  threat: string | number | null;
  opportunity: string | number | null;
  theme: string | null;
};

export type Proposal = {
  id: number;
  name: string;
  concept: string;
  problem_statement: string | null;
  /** Free text written by the agent. Not linked to discovery rows. */
  inspiration_sources: string[] | null;
  target_users: string | null;
  capabilities: string[] | null;
  novelty_score: number | null;
  reasoning: string | null;
  status: ProposalStatus;
  created_at: string;
  /** Discoveries the agent was shown when it wrote the proposal. Absent on servers before G-04, empty for older proposals. */
  evidence?: ProposalEvidence[];
  evidence_count?: number;
};

export type ProposalMove = {
  id: number;
  previousStatus: ProposalStatus;
  status: ProposalStatus;
  note: string | null;
  changedAt: string;
  allowedTransitions: ProposalStatus[];
};

/** Settings (CON-05). Contract: docs/engineering-spec/settings-contract.md. The registry in the API is the source of truth. */
export type SettingSource = 'database' | 'environment' | 'default' | 'unset';
export type SettingKind = 'string' | 'int' | 'bool' | 'url' | 'email' | 'enum';
export type ApplyMode = 'live' | 'restart' | 'env-only';

export type ProcessRuntime = {
  value: string | null;
  set: boolean;
  source: SettingSource;
  appliedUpdatedAt: string | null;
  pendingRestart: boolean;
  reportedAt: string;
};

export type Setting = {
  key: string;
  group: string;
  label: string;
  description: string;
  readBy: string[];
  type: SettingKind;
  options?: string[];
  min?: number;
  max?: number;
  secret: boolean;
  apply: ApplyMode;
  writable: boolean;
  readOnlyReason: string | null;
  controlledBy: 'database' | 'environment';
  default: string | null;
  effective: { value: string | null; isSet: boolean; source: SettingSource; updatedAt: string | null };
  stored: { value?: string; updatedAt: string } | null;
  runtime: Record<string, ProcessRuntime>;
};

export type SettingsView = {
  generatedAt: string;
  encryption: { configured: boolean; activeKeyVersion: number | null; keyVersionsInUse: number[] };
  processes: Record<string, { startedAt: string; reportedAt: string }>;
  settings: Setting[];
};

export type SettingsUpdate = {
  ok: boolean;
  changed: Array<{ key: string; apply: ApplyMode; secret: boolean }>;
  unchanged: string[];
  settings: Setting[];
};

export type SettingRejection = { key: string; code: 'unknown_key' | 'env_only' | 'invalid_value' | 'master_key_missing'; message: string };

export type SettingHistoryEntry = {
  id: number;
  key: string;
  action: 'set' | 'reset';
  secret: boolean;
  oldValue: string | null;
  newValue: string | null;
  changedAt: string;
  actor: string;
};

export type SlotName = 'scoring' | 'clustering' | 'synthesis' | 'deep_analysis' | 'embeddings';

export type SlotTestResult = {
  slot: string;
  ok: boolean;
  endpoint?: string;
  model?: string;
  server?: string;
  latencyMs: number;
  dimensions?: number;
  error?: string;
};

/** GET /api/v1/reports/deep-analyses: the newest 20, one row per repository analysis. */
export type DeepReport = {
  id: number;
  discovery_id: number;
  analyzed_at: string;
  total_loc: number | null;
  file_count: number | null;
  frameworks: unknown;
  architecture_pattern: string | null;
  ai_competitive_analysis: string | null;
  title: string;
  source: string;
  url: string;
};

/** C-15 feed. Contract: docs/engineering-spec/console-api-contract.md, stage 4. */
export type EventType = 'discovery.mark' | 'discovery.archive' | 'proposal.status' | 'config.change' | 'agent.cycle';
export type EventGroup = 'discovery' | 'proposal' | 'config' | 'agent';

export type LedgerEvent = {
  key: string;
  type: EventType;
  at: string;
  subjectKind: 'discovery' | 'proposal' | 'setting' | 'agent';
  subjectId: string;
  detail: Record<string, unknown>;
};

export type EventPage = { items: LedgerEvent[]; nextBefore: string | null };

export type ScanQueued = { id: string; status: 'queued'; source: string };

/** GET /api/v1/sources: per configured scanner, what is stored from it. `name` is the scanner id. */
export type SourceStatus = {
  name: string;
  enabled: boolean;
  last_scan: string | null;
  total_discoveries: number;
  recent_discoveries: number;
};
