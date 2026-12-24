import logger from '../logger.js';
import { getSetting } from '../config/settings.js';
import { SlackNotifier } from './SlackNotifier.js';
import { TeamsNotifier } from './TeamsNotifier.js';
import type { AcceptedProposal, ChatName, ChatNotifier } from './ChatNotifier.js';
import { EmailNotifier } from './EmailNotifier.js';
import { ReportGenerator } from './ReportGenerator.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import { getPool } from '../database/pool.js';
import { Pool } from 'pg';
import type { DeliveryReport } from './delivery.js';

/** G-02: default cap on real-time alerts sent per rolling hour (ALERT_MAX_PER_HOUR). */
export const DEFAULT_ALERT_MAX_PER_HOUR = 10;

/** G-04: attempts at telling the team about one accepted proposal before giving up. */
export const ACCEPTED_PROPOSAL_MAX_ATTEMPTS = 3;

export class AlertOrchestrator {
  private slack: ChatNotifier;
  private teams: ChatNotifier;
  private email: EmailNotifier;
  private reports: ReportGenerator;
  private pool: Pool;

  constructor() {
    this.slack = new SlackNotifier();
    this.teams = new TeamsNotifier();
    this.email = new EmailNotifier();
    this.reports = new ReportGenerator();
    this.pool = getPool();

    logger.info('🔔 Alert Orchestrator initialized');
  }

  /**
   * G-02: the team chat product alerts go to, chosen live by ALERT_CHAT. The
   * delivery record names it (`slack` or `teams`), and email is independent.
   */
  private get chat(): { name: ChatName; notifier: ChatNotifier } {
    return getSetting('ALERT_CHAT') === 'teams'
      ? { name: 'teams', notifier: this.teams }
      : { name: 'slack', notifier: this.slack };
  }

  /**
   * Real-time alert for one newly stored discovery (G-02). Only CRITICAL and
   * HIGH alert. Guards: a discovery alerts once (an `alerts` row for it already
   * exists), and at most ALERT_MAX_PER_HOUR alerts are sent per rolling hour so
   * a local model scoring a backlog cannot flood the channel. A suppressed alert
   * is still recorded, as not delivered, and stays in the daily digest.
   */
  async processDiscovery(discovery: Discovery, assessment: IntelligenceLevel): Promise<void> {
    if (assessment.level !== 'CRITICAL' && assessment.level !== 'HIGH') return;

    if (discovery.id) {
      const existing = await this.pool.query(
        `SELECT 1 FROM alerts WHERE alert_type = 'discovery' AND discovery_id = $1 LIMIT 1`,
        [discovery.id]
      );
      if ((existing.rowCount ?? existing.rows.length) > 0) {
        logger.info(`Alert for discovery ${discovery.id} already recorded, not sending again`);
        return;
      }
    }

    const cap = this.maxPerHour();
    const sentLastHour = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM alerts
        WHERE alert_type = 'discovery' AND delivered = TRUE AND sent_at > NOW() - INTERVAL '1 hour'`
    );
    if ((sentLastHour.rows[0]?.count ?? 0) >= cap) {
      logger.warn(`Alert rate limit reached (${cap} per hour): "${discovery.title}" not sent, it stays in the daily digest`);
      await this.logAlert(
        'discovery',
        discovery.id || null,
        { level: assessment.level, threatScore: assessment.threatScore },
        { [this.chat.name]: { outcome: 'skipped', error: `rate limit of ${cap} alerts per hour reached` } }
      );
      return;
    }

    // Send alerts based on intelligence level, then record what each channel did.
    let delivery: DeliveryReport = {};
    if (assessment.level === 'CRITICAL') {
      delivery = await this.sendCriticalAlert(discovery, assessment);
    } else {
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
   * G-04: tells the team when a person accepts a proposal. Reads the
   * append-only proposal_events log, so it works from the scheduler even though
   * the verdict is written by the API process. An accepted event is notified
   * once: any alerts row for it that delivered, or that tried and found nothing
   * to try (every channel unconfigured), or three failed attempts, ends it.
   * Only events from the last 24 hours are considered, so turning this on, or
   * configuring a channel later, does not announce old verdicts.
   */
  async processAcceptedProposals(limit = 5): Promise<number> {
    const { rows } = await this.pool.query(
      `SELECT e.id AS event_id, e.note, p.id, p.name, p.concept, p.problem_statement,
              p.novelty_score,
              (SELECT COUNT(*)::int FROM proposal_discoveries pd WHERE pd.proposal_id = p.id) AS evidence_count
         FROM proposal_events e
         JOIN innovation_proposals p ON p.id = e.proposal_id
        WHERE e.new_status = 'accepted'
          AND e.created_at > NOW() - INTERVAL '24 hours'
          AND NOT EXISTS (
            SELECT 1 FROM alerts a
             WHERE a.alert_type = 'proposal_accepted' AND a.metadata->>'eventId' = e.id::text
               AND (a.delivered = TRUE OR COALESCE(a.metadata->>'retry', 'false') <> 'true')
          )
          AND (SELECT COUNT(*) FROM alerts a
                WHERE a.alert_type = 'proposal_accepted' AND a.metadata->>'eventId' = e.id::text) < $2
        ORDER BY e.id
        LIMIT $1`,
      [limit, ACCEPTED_PROPOSAL_MAX_ATTEMPTS]
    );

    let notified = 0;
    for (const row of rows) {
      const proposal: AcceptedProposal = {
        id: Number(row.id),
        name: String(row.name),
        concept: String(row.concept ?? ''),
        problemStatement: row.problem_statement ?? null,
        noveltyScore: row.novelty_score === null || row.novelty_score === undefined ? null : Number(row.novelty_score),
        note: row.note ?? null,
        evidenceCount: Number(row.evidence_count ?? 0),
      };
      logger.info(`✅ Proposal ${proposal.id} accepted, notifying: ${proposal.name}`);
      const report: DeliveryReport = {};
      const { name, notifier } = this.chat;
      await this.deliver(report, name, () => notifier.sendProposalAccepted(proposal));
      await this.deliver(report, 'email', () => this.email.sendProposalAccepted(proposal));
      logger.info(`Proposal accepted delivery: ${describeDelivery(report)}`);

      const anySent = Object.values(report).some((r) => r.outcome === 'sent');
      const anyFailed = Object.values(report).some((r) => r.outcome === 'failed');
      await this.logAlert(
        'proposal_accepted',
        null,
        { eventId: row.event_id, proposalId: proposal.id, proposalName: proposal.name, retry: !anySent && anyFailed },
        report
      );
      if (anySent) notified++;
    }
    return notified;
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
    const { name, notifier } = this.chat;
    await this.deliver(report, name, () => notifier.sendCriticalAlert(discovery));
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
    const { name, notifier } = this.chat;
    await this.deliver(report, name, () => notifier.sendHighPriorityAlert(discovery, assessment));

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
    const chat = this.chat;
    await this.deliver(delivery, chat.name, () =>
      chat.notifier.sendDailyDigest({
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
    const chat = this.chat;
    await this.deliver(delivery, chat.name, () => chat.notifier.sendWeeklyReport(report));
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

    // Test the configured chat product
    const { name, notifier } = this.chat;
    logger.info(`Testing ${name}...`);
    const slackOk = await notifier.testConnection();
    logger.info(slackOk ? `✅ ${name} working` : `❌ ${name} failed`);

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

  private maxPerHour(): number {
    const parsed = Number.parseInt(getSetting('ALERT_MAX_PER_HOUR') ?? '', 10);
    return Number.isInteger(parsed) && parsed >= 1 ? parsed : DEFAULT_ALERT_MAX_PER_HOUR;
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
