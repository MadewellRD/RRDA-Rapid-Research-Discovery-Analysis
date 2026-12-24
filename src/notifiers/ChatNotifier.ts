import type { Discovery, IntelligenceLevel } from '../types/index.js';
import type { DeliveryOutcome } from './delivery.js';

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
  testConnection(): Promise<boolean>;
}

export type ChatName = 'slack' | 'teams';
