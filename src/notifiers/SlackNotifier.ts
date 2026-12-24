import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import type { DeliveryOutcome } from './delivery.js';
import type { AcceptedProposal, ChatNotifier } from './ChatNotifier.js';

export interface SlackAlert {
  type: 'critical' | 'high' | 'daily_digest' | 'weekly_report';
  title: string;
  message: string;
  discoveries?: Discovery[];
  color?: string;
}

// Block Kit has no native "color bar" the way legacy attachments did, so severity
// is communicated via a colored-square emoji in a context block instead.
const SEVERITY_INDICATOR: Record<SlackAlert['type'], string> = {
  critical: '🟥',
  high: '🟧',
  daily_digest: '🟩',
  weekly_report: '🟦',
};

export class SlackNotifier implements ChatNotifier {
  private webhookUrl: string;

  constructor(webhookUrl?: string) {
    this.webhookUrl = webhookUrl || getSetting('SLACK_WEBHOOK_URL') || '';

    if (!this.webhookUrl) {
      logger.warn('⚠️  Slack webhook URL not configured');
    } else {
      logger.info('📱 Slack Notifier initialized');
    }
  }

  /**
   * Send critical threat alert
   */
  async sendCriticalAlert(discovery: Discovery): Promise<DeliveryOutcome> {
    const message = {
      text: '🚨 CRITICAL COMPETITIVE THREAT DETECTED',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '🚨 CRITICAL COMPETITIVE THREAT DETECTED', emoji: true },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*<${discovery.url}|${discovery.title}>*` },
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Source:*\n${discovery.source}` },
            { type: 'mrkdwn', text: `*Stars/Upvotes:*\n${discovery.stars || discovery.upvotes || 0}` },
          ],
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Description:*\n${discovery.description?.substring(0, 200) || 'No description'}`,
          },
        },
        {
          type: 'context',
          elements: [
            { type: 'mrkdwn', text: `${SEVERITY_INDICATOR.critical} Severity: CRITICAL  ·  RRDA Intelligence` },
          ],
        },
      ],
    };

    return this.send(message);
  }

  /**
   * Send high priority alert
   */
  async sendHighPriorityAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryOutcome> {
    const message = {
      text: '⚠️ High Priority Discovery',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '⚠️ High Priority Discovery', emoji: true },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*<${discovery.url}|${discovery.title}>*` },
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Threat Score:*\n${assessment.threatScore}/10` },
            { type: 'mrkdwn', text: `*Opportunity Score:*\n${assessment.opportunityScore}/10` },
          ],
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Recommended Action:*\n${assessment.recommendedAction}` },
        },
        {
          type: 'context',
          elements: [
            { type: 'mrkdwn', text: `${SEVERITY_INDICATOR.high} Severity: HIGH  ·  RRDA Intelligence` },
          ],
        },
      ],
    };

    return this.send(message);
  }

  /**
   * Send daily digest
   */
  async sendDailyDigest(stats: {
    totalDiscoveries: number;
    critical: number;
    high: number;
    topDiscoveries: Discovery[];
  }): Promise<DeliveryOutcome> {
    const discoveries = stats.topDiscoveries
      .slice(0, 5)
      .map((d, i) => `${i + 1}. *${d.title}* (${d.stars || d.upvotes || 0} ⭐)\n   ${d.url}`)
      .join('\n\n');

    const message = {
      text: '📊 RRDA Daily Intelligence Digest',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '📊 RRDA Daily Intelligence Digest', emoji: true },
        },
        {
          type: 'section',
          fields: [
            { type: 'mrkdwn', text: `*Total Discoveries:*\n${stats.totalDiscoveries}` },
            { type: 'mrkdwn', text: `*Critical Threats:*\n${stats.critical}` },
            { type: 'mrkdwn', text: `*High Priority:*\n${stats.high}` },
          ],
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Top 5 Discoveries:*\n\n${discoveries}` },
        },
        {
          type: 'context',
          elements: [
            { type: 'mrkdwn', text: `${SEVERITY_INDICATOR.daily_digest} RRDA Daily Report` },
          ],
        },
      ],
    };

    return this.send(message);
  }

  /**
   * Send weekly report
   */
  async sendWeeklyReport(report: {
    weekStart: Date;
    weekEnd: Date;
    totalDiscoveries: number;
    critical: number;
    high: number;
    topThreats: Discovery[];
    topOpportunities: Discovery[];
    trends: string[];
  }): Promise<DeliveryOutcome> {
    const threats = report.topThreats.slice(0, 3).map((d, i) => `${i + 1}. ${d.title}`).join('\n');
    const opportunities = report.topOpportunities.slice(0, 3).map((d, i) => `${i + 1}. ${d.title}`).join('\n');

    const message = {
      text: '📈 Weekly Strategic Intelligence Report',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: '📈 Weekly Strategic Intelligence Report', emoji: true },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Week of ${report.weekStart.toLocaleDateString()}*` },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*📊 Overview*\nTotal: ${report.totalDiscoveries} | Critical: ${report.critical} | High: ${report.high}`,
          },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*🚨 Top Competitive Threats*\n${threats || 'None'}` },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*💡 Top Opportunities*\n${opportunities || 'None'}` },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*📈 Market Trends*\n${report.trends.join('\n') || 'No significant trends'}`,
          },
        },
        {
          type: 'context',
          elements: [
            { type: 'mrkdwn', text: `${SEVERITY_INDICATOR.weekly_report} RRDA Weekly Report` },
          ],
        },
      ],
    };

    return this.send(message);
  }

  /**
   * G-04: a person accepted a proposal.
   */
  async sendProposalAccepted(proposal: AcceptedProposal): Promise<DeliveryOutcome> {
    const clip = (text: string | null | undefined, max: number) => {
      const value = (text ?? '').trim();
      return value.length > max ? `${value.slice(0, max - 1)}…` : value;
    };
    const fields = [
      { type: 'mrkdwn', text: `*Evidence:*\n${proposal.evidenceCount} discoveries` },
      ...(proposal.noveltyScore !== null ? [{ type: 'mrkdwn', text: `*Novelty:*\n${proposal.noveltyScore}/10` }] : []),
    ];
    const message = {
      text: `Proposal accepted: ${proposal.name}`,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: '✅ Proposal accepted', emoji: true } },
        { type: 'section', text: { type: 'mrkdwn', text: `*${clip(proposal.name, 200)}*\n${clip(proposal.concept, 600)}` } },
        ...(proposal.problemStatement ? [{ type: 'section', text: { type: 'mrkdwn', text: `*Problem:*\n${clip(proposal.problemStatement, 500)}` } }] : []),
        { type: 'section', fields },
        ...(proposal.note ? [{ type: 'section', text: { type: 'mrkdwn', text: `*Note:*\n${clip(proposal.note, 500)}` } }] : []),
        { type: 'context', elements: [{ type: 'mrkdwn', text: `${SEVERITY_INDICATOR.daily_digest} Proposal #${proposal.id}  ·  RRDA Intelligence` }] },
      ],
    };
    return this.send(message);
  }

  /**
   * Send custom alert
   */
  async sendCustomAlert(alert: SlackAlert): Promise<DeliveryOutcome> {
    const indicator = SEVERITY_INDICATOR[alert.type];

    const message = {
      text: alert.title,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: alert.title, emoji: true },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: alert.message },
        },
        {
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `${indicator} RRDA Intelligence` }],
        },
      ],
    };

    return this.send(message);
  }

  /**
   * Test connection
   */
  async testConnection(): Promise<boolean> {
    try {
      const message = {
        text: '✅ RRDA Alert System Test',
        blocks: [
          {
            type: 'section',
            text: { type: 'mrkdwn', text: '✅ *RRDA Alert System Test*\nSlack notifications are working correctly!' },
          },
          {
            type: 'context',
            elements: [{ type: 'mrkdwn', text: `${SEVERITY_INDICATOR.daily_digest} RRDA Test` }],
          },
        ],
      };

      return (await this.send(message)) === 'sent';
    } catch (error) {
      logger.error(`❌ Slack test failed: ${error}`);
      return false;
    }
  }

  /**
   * Send message to Slack
   */
  private async send(message: any): Promise<DeliveryOutcome> {
    if (!this.webhookUrl) {
      logger.info('⚠️  Slack not configured, skipping notification');
      return 'skipped';
    }

    try {
      const response = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(message),
      });

      if (!response.ok) {
        throw new Error(`Slack API error: ${response.status}`);
      }

      logger.info('✅ Slack notification sent');
      return 'sent';
    } catch (error: any) {
      logger.error('❌ Failed to send Slack notification:', error.message);
      throw error;
    }
  }
}
