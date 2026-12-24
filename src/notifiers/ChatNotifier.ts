import type { Discovery, IntelligenceLevel } from '../types/index.js';
import type { DeliveryOutcome } from './delivery.js';

/** G-04: a proposal a person accepted, as the notifiers show it. */
export interface AcceptedProposal {
  id: number;
  name: string;
  concept: string;
  problemStatement: string | null;
  noveltyScore: number | null;
  /** The note the person left with the verdict, if any. */
  note: string | null;
  /** How many discoveries the agent was shown when it wrote the proposal. */
  evidenceCount: number;
}

export interface DailyDigestStats {
  totalDiscoveries: number;
  critical: number;
  high: number;
  topDiscoveries: Discovery[];
}

export interface WeeklyReportData {
  weekStart: Date;
  weekEnd: Date;
  totalDiscoveries: number;
  critical: number;
  high: number;
  topThreats: Discovery[];
  topOpportunities: Discovery[];
  trends: string[];
}

/**
 * G-02: the team chat transport. Slack and Microsoft Teams implement the same
 * four messages, and ALERT_CHAT selects which one the orchestrator uses, so the
 * rest of the alert path does not know which chat product it is talking to.
 * Each method resolves `sent` or `skipped` (not configured) and throws on a
 * transport error, which the orchestrator records as `failed`.
 */
export interface ChatNotifier {
  sendCriticalAlert(discovery: Discovery): Promise<DeliveryOutcome>;
  sendHighPriorityAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryOutcome>;
  sendDailyDigest(stats: DailyDigestStats): Promise<DeliveryOutcome>;
  sendWeeklyReport(report: WeeklyReportData): Promise<DeliveryOutcome>;
  /** G-04: a person accepted a proposal. */
  sendProposalAccepted(proposal: AcceptedProposal): Promise<DeliveryOutcome>;
  testConnection(): Promise<boolean>;
}

export type ChatName = 'slack' | 'teams';
