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
  /** Present from API stage 2 (C-10). */
  mark?: 'review' | null;
  mark_note?: string | null;
};

export type DiscoveryPage = { items: DiscoverySummary[]; page: number; limit: number; total: number };

export type MarkResult = { discoveryId: number; state: 'review' | 'none'; note: string | null; updatedAt: string | null; changed: boolean };
export type BulkArchiveResult = { archived: number[]; alreadyArchived: number[]; notFound: number[] };

export const PROPOSAL_STATUSES = ['proposed', 'in_review', 'accepted', 'archived'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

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
};

export type ProposalMove = {
  id: number;
  previousStatus: ProposalStatus;
  status: ProposalStatus;
  note: string | null;
  changedAt: string;
  allowedTransitions: ProposalStatus[];
};
