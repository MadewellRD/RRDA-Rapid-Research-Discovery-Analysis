export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

// GL-33: discoveries.status state machine. A discovery is inserted already
// 'analyzed' (RDACore.storeDiscovery() always runs after assessIntelligence(),
// so the transient pre-assessment 'discovered' default is never actually
// observed in a stored row today). 'archived' is a one-way terminal state
// set only by PATCH /api/v1/discoveries/:id/archive, and is preserved across
// re-scans (see RDACore.storeDiscovery()). Enforced at the database level by
// migrations/1796260000000_discovery-status-constraint.cjs. See
// docs/engineering-spec/index.md for the state transition diagram.
export const DISCOVERY_STATUSES = ['discovered', 'analyzed', 'archived'] as const;
export type DiscoveryStatus = typeof DISCOVERY_STATUSES[number];

export interface Discovery {
  id?: number;
  source: string;
  sourceId?: string;
  url: string;
  title: string;
  description?: string;
  stars?: number;
  forks?: number;
  upvotes?: number;
  comments?: number;
  discovered_at?: Date;
  status?: DiscoveryStatus;
  metadata?: any;
  
  // Analysis fields (added after AI assessment)
  intelligence_level?: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOISE';
  threat_score?: number;
  opportunity_score?: number;
  summary?: string;
  reasoning?: string;
  recommended_action?: string;
  should_analyze_deep?: boolean;
  assessed_model?: string;
  assessed_at?: Date;
}

export interface IntelligenceLevel {
  level: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NOISE';
  threatScore: number;
  opportunityScore: number;
  reasoning: string;
  recommendedAction: string;
  /** The model's recommendation that this discovery gets a deep analysis. Optional: older or smaller models may omit it. */
  shouldAnalyzeDeep?: boolean;
}

export interface ScanResult {
  discoveries: Discovery[];
  source: string;
  scannedAt: Date;
}

export interface CompetitiveAnalysisSummary {
  summary: string;
  strengths: string[];
  weaknesses: string[];
  marketImpact: string;
  recommendation: string;
}

export interface InnovationProposal {
  id?: number;
  name: string;
  concept: string;
  problemStatement: string;
  inspirationSources: string[];
  targetUsers: string;
  capabilities: string[];
  noveltyScore: number;
  reasoning: string;
  status: 'proposed' | 'in_review' | 'accepted' | 'archived';
  createdAt?: Date;
}
