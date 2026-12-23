import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import { SlackNotifier } from './SlackNotifier.js';
import { EmailNotifier } from './EmailNotifier.js';
import { ReportGenerator } from './ReportGenerator.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import { getPool } from '../database/pool.js';
import { Pool } from 'pg';
import type { DeliveryReport } from './delivery.js';

export class AlertOrchestrator {
  private slack: SlackNotifier;
  private email: EmailNotifier;
  private reports: ReportGenerator;
  private pool: Pool;

  constructor() {
    this.slack = new SlackNotifier();
    this.email = new EmailNotifier();
    this.reports = new ReportGenerator();
    this.pool = getPool();

    logger.info('🔔 Alert Orchestrator initialized');
  }

  /**
   * Process new discovery and send appropriate alerts
   */
  async processDiscovery(discovery: Discovery, assessment: IntelligenceLevel): Promise<void> {
    // Send alerts based on intelligence level, then record what each channel did.
    let delivery: DeliveryReport = {};
    if (assessment.level === 'CRITICAL') {
      delivery = await this.sendCriticalAlert(discovery, assessment);
    } else if (assessment.level === 'HIGH') {
      delivery = await this.sendHighPriorityAlert(discovery, assessment);
    }

    await this.logAlert(
      'discovery',
      discovery.id || null,
      { level: assessment.level, threatScore: assessment.threatScore },
      delivery
    );
  }

  /**
   * G-17: runs one channel and reports what it did. A transport error is caught
   * and recorded as `failed` so the other channel still runs and the audit row
   * says what happened. An unconfigured channel reports `skipped`.
   */
  private async deliver(
    report: DeliveryReport,
    channel: string,
    send: () => Promise<'sent' | 'skipped'>
  ): Promise<void> {
    try {
      report[channel] = { outcome: await send() };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.error(`❌ ${channel} delivery failed: ${message}`);
      report[channel] = { outcome: 'failed', error: message.substring(0, 300) };
    }
  }

  /**
   * Send critical threat alert (immediate)
   */
  private async sendCriticalAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryReport> {
    logger.info(`🚨 Sending CRITICAL alert for: ${discovery.title}`);

    const report: DeliveryReport = {};
    await this.deliver(report, 'slack', () => this.slack.sendCriticalAlert(discovery));
    await this.deliver(report, 'email', () => this.email.sendCriticalAlert(discovery, assessment));

    logger.info(`Critical alert delivery: ${describeDelivery(report)}`);
    return report;
  }

  /**
   * Send high priority alert
   */
  private async sendHighPriorityAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryReport> {
    logger.info(`⚠️  Sending HIGH priority alert for: ${discovery.title}`);

    // Email is batched in the daily digest
    const report: DeliveryReport = {};
    await this.deliver(report, 'slack', () => this.slack.sendHighPriorityAlert(discovery, assessment));

    logger.info(`High priority alert delivery: ${describeDelivery(report)}`);
    return report;
  }

  /**
   * Send daily digest (scheduled for 6am EST)
   */
  async sendDailyDigest(): Promise<void> {
    logger.info('📊 Generating daily digest...');

    const stats = await this.reports.generateDailyStats();

    if (stats.totalDiscoveries === 0) {
      logger.info('No discoveries today, skipping digest');
      return;
    }

    const delivery: DeliveryReport = {};
    await this.deliver(delivery, 'slack', () =>
      this.slack.sendDailyDigest({
        totalDiscoveries: stats.totalDiscoveries,
        critical: stats.critical,
        high: stats.high,
        topDiscoveries: stats.discoveries,
      })
    );
    await this.deliver(delivery, 'email', () => this.email.sendDailyDigest(stats));

    await this.logAlert('daily_digest', null, stats, delivery);
    logger.info(`Daily digest delivery: ${describeDelivery(delivery)}`);
    assertSomethingDelivered('Daily digest', delivery);
  }

  /**
   * Send weekly report (scheduled for Monday 9am EST)
   */
  async sendWeeklyReport(): Promise<void> {
    logger.info('📈 Generating weekly report...');

    const report = await this.reports.generateWeeklyReport();

    const delivery: DeliveryReport = {};
    await this.deliver(delivery, 'slack', () => this.slack.sendWeeklyReport(report));
    await this.deliver(delivery, 'email', () => this.email.sendWeeklyReport(report));

    await this.logAlert('weekly_report', null, report, delivery);
    logger.info(`Weekly report delivery: ${describeDelivery(delivery)}`);
    assertSomethingDelivered('Weekly report', delivery);
  }

  /**
   * Test all notification channels
   */
  async testAllChannels(): Promise<void> {
    logger.info('🧪 Testing notification channels...\n');

    // Test Slack
    logger.info('Testing Slack...');
    const slackOk = await this.slack.testConnection();
    logger.info(slackOk ? '✅ Slack working' : '❌ Slack failed');

    // Test Email
    logger.info('\nTesting Email...');
    const emailOk = await this.email.testConnection();
    logger.info(emailOk ? '✅ Email working' : '❌ Email failed');

    logger.info('\n' + '='.repeat(50));
    logger.info(slackOk && emailOk ? '✅ All channels operational' : '⚠️  Some channels failed');
  }

  /**
   * Log alert to database. G-17: the row records what each channel did. `channel`
   * lists only the channels that sent (`slack`, `email`, `slack+email`) or `none`;
   * `delivered` is true only when at least one channel sent; the per-channel
   * outcome and any error are in `metadata.delivery`. The recipient is recorded
   * only when an email was actually sent.
   */
  private async logAlert(type: string, discoveryId: number | null, data: any, delivery: DeliveryReport): Promise<void> {
    try {
      const sent = Object.entries(delivery)
        .filter(([, result]) => result.outcome === 'sent')
        .map(([channel]) => channel);
      await this.pool.query(
        `INSERT INTO alerts (alert_type, discovery_id, channel, recipient, content, delivered, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          type,
          discoveryId,
          sent.length > 0 ? sent.join('+') : 'none',
          sent.includes('email') ? getSetting('ALERT_EMAIL') || null : null,
          JSON.stringify(data).substring(0, 500),
          sent.length > 0,
          JSON.stringify({ ...data, delivery }),
        ]
      );
    } catch (error) {
      logger.error(`Failed to log alert: ${error}`);
    }
  }

  // No more close() — pool lifecycle owned by database/pool.ts
}

/** "slack sent, email skipped" style summary for the log. */
export function describeDelivery(report: DeliveryReport): string {
  const parts = Object.entries(report).map(([channel, result]) => `${channel} ${result.outcome}`);
  return parts.length > 0 ? parts.join(', ') : 'no channel attempted';
}

/**
 * A scheduled digest or report that a channel tried and failed to send, with no
 * other channel succeeding, is an error the scheduler should log. If every
 * channel is simply unconfigured nothing was attempted: that is a warning, not
 * a failure, and the alert row says `none`.
 */
function assertSomethingDelivered(what: string, report: DeliveryReport): void {
  const results = Object.values(report);
  if (results.some((result) => result.outcome === 'sent')) return;
  if (results.some((result) => result.outcome === 'failed')) {
    throw new Error(`${what} was not delivered: ${describeDelivery(report)}`);
  }
  logger.warn(`${what} was not delivered: no alert channel is configured (${describeDelivery(report)})`);
}
