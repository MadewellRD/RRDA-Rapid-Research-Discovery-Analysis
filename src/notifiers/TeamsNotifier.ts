import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import type { Discovery, IntelligenceLevel } from '../types/index.js';
import type { DeliveryOutcome } from './delivery.js';
import type { AcceptedProposal, ChatNotifier, DailyDigestStats, WeeklyReportData } from './ChatNotifier.js';

/** Teams rejects a message over 28 KB; text is clamped well below that. */
const MAX_FIELD_CHARS = 400;
const REQUEST_TIMEOUT_MS = 15_000;

type Block = Record<string, unknown>;

function clamp(text: string | undefined | null, max = MAX_FIELD_CHARS): string {
  const value = (text ?? '').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/**
 * Microsoft Teams transport (G-02). Posts an Adaptive Card to a Teams Workflows
 * webhook ("When a Teams webhook request is received"). The retired Office 365
 * connector URLs are not supported. Not configured means `skipped`; a non-2xx
 * answer throws.
 */
export class TeamsNotifier implements ChatNotifier {
  private webhookUrl: string;

  constructor(webhookUrl?: string) {
    this.webhookUrl = webhookUrl || getSetting('TEAMS_WEBHOOK_URL') || '';
    if (this.webhookUrl) logger.info('📱 Teams Notifier initialized');
  }

  async sendCriticalAlert(discovery: Discovery): Promise<DeliveryOutcome> {
    return this.send(
      this.card('🚨 CRITICAL COMPETITIVE THREAT DETECTED', 'attention', [
        { type: 'TextBlock', text: clamp(discovery.title, 200), weight: 'Bolder', wrap: true },
        {
          type: 'FactSet',
          facts: [
            { title: 'Source', value: discovery.source },
            { title: 'Stars/Upvotes', value: String(discovery.stars || discovery.upvotes || 0) },
          ],
        },
        { type: 'TextBlock', text: clamp(discovery.description, 200) || 'No description', wrap: true },
      ], discovery.url)
    );
  }

  async sendHighPriorityAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryOutcome> {
    return this.send(
      this.card('⚠️ High Priority Discovery', 'warning', [
        { type: 'TextBlock', text: clamp(discovery.title, 200), weight: 'Bolder', wrap: true },
        {
          type: 'FactSet',
          facts: [
            { title: 'Threat score', value: `${assessment.threatScore}/10` },
            { title: 'Opportunity score', value: `${assessment.opportunityScore}/10` },
          ],
        },
        { type: 'TextBlock', text: `Recommended action: ${clamp(assessment.recommendedAction)}`, wrap: true },
      ], discovery.url)
    );
  }

  async sendDailyDigest(stats: DailyDigestStats): Promise<DeliveryOutcome> {
    const top = stats.topDiscoveries.slice(0, 5).map((d, i) => `${i + 1}. ${clamp(d.title, 120)} (${d.stars || d.upvotes || 0})`).join('\n');
    return this.send(
      this.card('📊 RRDA Daily Intelligence Digest', 'good', [
        {
          type: 'FactSet',
          facts: [
            { title: 'Discoveries', value: String(stats.totalDiscoveries) },
            { title: 'Critical', value: String(stats.critical) },
            { title: 'High', value: String(stats.high) },
          ],
        },
        ...(top ? [{ type: 'TextBlock', text: top, wrap: true }] : []),
      ])
    );
  }

  async sendWeeklyReport(report: WeeklyReportData): Promise<DeliveryOutcome> {
    const threats = report.topThreats.slice(0, 3).map((d, i) => `${i + 1}. ${clamp(d.title, 120)}`).join('\n');
    const opportunities = report.topOpportunities.slice(0, 3).map((d, i) => `${i + 1}. ${clamp(d.title, 120)}`).join('\n');
    const trends = report.trends.slice(0, 5).map((t) => `- ${clamp(t, 120)}`).join('\n');
    return this.send(
      this.card('📈 Weekly Strategic Intelligence Report', 'accent', [
        {
          type: 'FactSet',
          facts: [
            { title: 'Week', value: `${report.weekStart.toLocaleDateString()} to ${report.weekEnd.toLocaleDateString()}` },
            { title: 'Discoveries', value: String(report.totalDiscoveries) },
            { title: 'Critical', value: String(report.critical) },
            { title: 'High', value: String(report.high) },
          ],
        },
        ...(threats ? [{ type: 'TextBlock', text: `Top threats\n${threats}`, wrap: true }] : []),
        ...(opportunities ? [{ type: 'TextBlock', text: `Top opportunities\n${opportunities}`, wrap: true }] : []),
        ...(trends ? [{ type: 'TextBlock', text: `Trends\n${trends}`, wrap: true }] : []),
      ])
    );
  }

  async sendProposalAccepted(proposal: AcceptedProposal): Promise<DeliveryOutcome> {
    return this.send(
      this.card('✅ Proposal accepted', 'good', [
        { type: 'TextBlock', text: clamp(proposal.name, 200), weight: 'Bolder', wrap: true },
        { type: 'TextBlock', text: clamp(proposal.concept, 600), wrap: true },
        ...(proposal.problemStatement ? [{ type: 'TextBlock', text: `Problem: ${clamp(proposal.problemStatement, 500)}`, wrap: true }] : []),
        {
          type: 'FactSet',
          facts: [
            { title: 'Proposal', value: `#${proposal.id}` },
            { title: 'Evidence', value: `${proposal.evidenceCount} discoveries` },
            ...(proposal.noveltyScore !== null ? [{ title: 'Novelty', value: `${proposal.noveltyScore}/10` }] : []),
          ],
        },
        ...(proposal.note ? [{ type: 'TextBlock', text: `Note: ${clamp(proposal.note, 500)}`, wrap: true }] : []),
      ])
    );
  }

  async testConnection(): Promise<boolean> {
    try {
      const outcome = await this.send(
        this.card('✅ RRDA Alert System Test', 'good', [
          { type: 'TextBlock', text: 'Teams notifications are working correctly.', wrap: true },
        ])
      );
      return outcome === 'sent';
    } catch (error) {
      logger.error(`❌ Teams test failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /** Adaptive Card message in the envelope a Teams Workflows webhook expects. */
  private card(title: string, style: string, body: Block[], url?: string): Record<string, unknown> {
    return {
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
            type: 'AdaptiveCard',
            version: '1.2',
            body: [
              { type: 'TextBlock', text: title, size: 'Medium', weight: 'Bolder', color: style === 'attention' ? 'Attention' : style === 'warning' ? 'Warning' : style === 'good' ? 'Good' : 'Accent', wrap: true },
              ...body,
            ],
            ...(url && /^https?:\/\//i.test(url) ? { actions: [{ type: 'Action.OpenUrl', title: 'Open', url }] } : {}),
          },
        },
      ],
    };
  }

  private async send(message: Record<string, unknown>): Promise<DeliveryOutcome> {
    if (!this.webhookUrl) {
      logger.info('⚠️  Teams not configured, skipping notification');
      return 'skipped';
    }
    const response = await fetch(this.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Teams API error: ${response.status}`);
    }
    logger.info('✅ Teams notification sent');
    return 'sent';
  }
}
