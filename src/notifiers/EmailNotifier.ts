import logger from '../logger.js';
import type { DeliveryOutcome } from './delivery.js';
import nodemailer from 'nodemailer';
import { getSetting } from '../config/settings.js';
import { Discovery, IntelligenceLevel } from '../types/index.js';
import type { AcceptedProposal } from './ChatNotifier.js';

function escapeHtml(text: string | null | undefined): string {
  return (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export interface EmailConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  fromName: string;
  secure?: boolean;
}

export class EmailNotifier {
  private transporter: any;
  private fromAddress: string;
  private fromName: string;

  /** ALERT_EMAIL is a live setting, so it is read at each send. */
  private get toAddress(): string {
    return getSetting('ALERT_EMAIL') || 'alerts@example.com';
  }

  constructor(config?: EmailConfig) {
    const smtpConfig = config || {
      host: getSetting('SMTP_HOST') || 'smtp.example.com',
      port: parseInt(getSetting('SMTP_PORT') || '587'),
      user: getSetting('SMTP_USER') || '',
      password: getSetting('SMTP_PASSWORD') || '',
      from: getSetting('SMTP_USER') || '',
      fromName: process.env.EMAIL_FROM_NAME || 'RRDA Intelligence',
      secure: process.env.SMTP_SECURE === 'true',
    };

    this.fromAddress = smtpConfig.from;
    this.fromName = smtpConfig.fromName;

    if (!smtpConfig.user || !smtpConfig.password) {
      logger.warn('⚠️  Email not configured');
      return;
    }

    // SMTP_SECURE controls implicit TLS (true = port 465-style, connect over TLS
    // immediately). When not using implicit TLS on port 587, require STARTTLS
    // rather than silently allowing a plaintext fallback.
    const secure = smtpConfig.secure ?? false;
    const requireTLS = !secure && smtpConfig.port === 587;

    this.transporter = nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      secure,
      ...(requireTLS ? { requireTLS: true } : {}),
      auth: {
        user: smtpConfig.user,
        pass: smtpConfig.password,
      },
    });

    logger.info('📧 Email Notifier initialized');
  }

  /**
   * Send daily digest email
   */
  async sendDailyDigest(stats: {
    date: Date;
    totalDiscoveries: number;
    critical: number;
    high: number;
    medium: number;
    discoveries: Discovery[];
  }): Promise<DeliveryOutcome> {
    const html = this.generateDailyDigestHTML(stats);

    const mailOptions = {
      from: `"${this.fromName}" <${this.fromAddress}>`,
      to: this.toAddress,
      subject: `RRDA Daily Digest - ${stats.date.toLocaleDateString()}`,
      html,
    };

    return this.send(mailOptions);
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
    const html = this.generateWeeklyReportHTML(report);

    const mailOptions = {
      from: `"${this.fromName}" <${this.fromAddress}>`,
      to: this.toAddress,
      subject: `RRDA Weekly Strategic Report - Week of ${report.weekStart.toLocaleDateString()}`,
      html,
    };

    return this.send(mailOptions);
  }

  /**
   * G-04: a person accepted a proposal. Every value is escaped, because a
   * proposal's text is model output built from third-party content.
   */
  async sendProposalAccepted(proposal: AcceptedProposal): Promise<DeliveryOutcome> {
    const html = `<!DOCTYPE html>
<html><body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
  <div style="max-width: 600px; margin: 0 auto; padding: 20px;">
    <h1>Proposal accepted</h1>
    <h2>${escapeHtml(proposal.name)}</h2>
    <p>${escapeHtml(proposal.concept)}</p>
    ${proposal.problemStatement ? `<p><strong>Problem:</strong> ${escapeHtml(proposal.problemStatement)}</p>` : ''}
    <p><strong>Proposal:</strong> #${proposal.id} &middot; <strong>Evidence:</strong> ${proposal.evidenceCount} discoveries${proposal.noveltyScore !== null ? ` &middot; <strong>Novelty:</strong> ${proposal.noveltyScore}/10` : ''}</p>
    ${proposal.note ? `<p><strong>Note:</strong> ${escapeHtml(proposal.note)}</p>` : ''}
    <p style="text-align: center; color: #999; margin-top: 20px;">RRDA Intelligence System</p>
  </div>
</body></html>`;
    return this.send({
      from: `"${this.fromName}" <${this.fromAddress}>`,
      to: this.toAddress,
      subject: `RRDA proposal accepted: ${proposal.name.replace(/[\r\n]+/g, ' ').slice(0, 120)}`,
      html,
    });
  }

  /**
   * Send critical alert email
   */
  async sendCriticalAlert(discovery: Discovery, assessment: IntelligenceLevel): Promise<DeliveryOutcome> {
    const html = `
<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
    .header { background: #FF0000; color: white; padding: 20px; border-radius: 5px; }
    .content { padding: 20px; background: #f9f9f9; margin-top: 20px; border-radius: 5px; }
    .threat-score { font-size: 24px; font-weight: bold; color: #FF0000; }
    .action { background: #FFA500; color: white; padding: 15px; margin-top: 20px; border-radius: 5px; }
    a { color: #0066cc; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>🚨 CRITICAL COMPETITIVE THREAT</h1>
    </div>
    <div class="content">
      <h2>${discovery.title}</h2>
      <p><strong>Source:</strong> ${discovery.source}</p>
      <p><strong>URL:</strong> <a href="${discovery.url}">${discovery.url}</a></p>
      <p><strong>Stars/Engagement:</strong> ${discovery.stars || discovery.upvotes || 0}</p>
      
      <div style="margin: 20px 0;">
        <p><strong>Threat Score:</strong> <span class="threat-score">${assessment.threatScore}/10</span></p>
        <p><strong>Opportunity Score:</strong> ${assessment.opportunityScore}/10</p>
      </div>
      
      <p><strong>Analysis:</strong></p>
      <p>${assessment.reasoning}</p>
      
      <div class="action">
        <strong>Recommended Action:</strong><br>
        ${assessment.recommendedAction}
      </div>
    </div>
    <p style="text-align: center; color: #999; margin-top: 20px;">
      RRDA Intelligence System
    </p>
  </div>
</body>
</html>
    `;

    const mailOptions = {
      from: `"${this.fromName}" <${this.fromAddress}>`,
      to: this.toAddress,
      subject: `🚨 CRITICAL THREAT: ${discovery.title}`,
      html,
    };

    return this.send(mailOptions);
  }

  /**
   * Generate daily digest HTML
   */
  private generateDailyDigestHTML(stats: any): string {
    const discoveryRows = stats.discoveries.slice(0, 10).map((d: Discovery) => `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #ddd;">
          <strong><a href="${d.url}">${d.title}</a></strong><br>
          <small>${d.description?.substring(0, 100) || ''}</small>
        </td>
        <td style="padding: 10px; border-bottom: 1px solid #ddd;">${d.source}</td>
        <td style="padding: 10px; border-bottom: 1px solid #ddd;">${d.stars || d.upvotes || 0}</td>
      </tr>
    `).join('');

    return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
    .container { max-width: 800px; margin: 0 auto; padding: 20px; }
    .header { background: #4A90E2; color: white; padding: 20px; border-radius: 5px; }
    .stats { display: flex; justify-content: space-around; margin: 20px 0; }
    .stat { text-align: center; padding: 15px; background: #f0f0f0; border-radius: 5px; }
    .stat-value { font-size: 32px; font-weight: bold; color: #4A90E2; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; }
    th { background: #f0f0f0; padding: 10px; text-align: left; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>📊 RRDA Daily Intelligence Digest</h1>
      <p>${stats.date.toLocaleDateString()}</p>
    </div>
    
    <div class="stats">
      <div class="stat">
        <div class="stat-value">${stats.totalDiscoveries}</div>
        <div>Total Discoveries</div>
      </div>
      <div class="stat">
        <div class="stat-value" style="color: #FF0000;">${stats.critical}</div>
        <div>Critical</div>
      </div>
      <div class="stat">
        <div class="stat-value" style="color: #FFA500;">${stats.high}</div>
        <div>High Priority</div>
      </div>
    </div>
    
    <h2>Top Discoveries</h2>
    <table>
      <thead>
        <tr>
          <th>Discovery</th>
          <th>Source</th>
          <th>Engagement</th>
        </tr>
      </thead>
      <tbody>
        ${discoveryRows}
      </tbody>
    </table>
    
    <p style="text-align: center; color: #999; margin-top: 30px;">
      RRDA Intelligence System
    </p>
  </div>
</body>
</html>
    `;
  }

  /**
   * Generate weekly report HTML
   */
  private generateWeeklyReportHTML(report: any): string {
    const threats = report.topThreats.slice(0, 5).map((d: Discovery, i: number) => `
      <li style="margin: 10px 0;">
        <strong><a href="${d.url}">${d.title}</a></strong><br>
        <small>${d.description?.substring(0, 150) || ''}</small>
      </li>
    `).join('');

    const opportunities = report.topOpportunities.slice(0, 5).map((d: Discovery, i: number) => `
      <li style="margin: 10px 0;">
        <strong><a href="${d.url}">${d.title}</a></strong><br>
        <small>${d.description?.substring(0, 150) || ''}</small>
      </li>
    `).join('');

    return `
<!DOCTYPE html>
<html>
<head>
  <style>
    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
    .container { max-width: 800px; margin: 0 auto; padding: 20px; }
    .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 30px; border-radius: 5px; }
    .section { margin: 30px 0; padding: 20px; background: #f9f9f9; border-radius: 5px; }
    .metric { font-size: 28px; font-weight: bold; color: #667eea; }
    h2 { color: #667eea; border-bottom: 2px solid #667eea; padding-bottom: 10px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>📈 Weekly Strategic Intelligence Report</h1>
      <p>${report.weekStart.toLocaleDateString()} - ${report.weekEnd.toLocaleDateString()}</p>
    </div>
    
    <div class="section">
      <h2>Executive Summary</h2>
      <p><span class="metric">${report.totalDiscoveries}</span> discoveries analyzed this week</p>
      <p><span class="metric" style="color: #FF0000;">${report.critical}</span> critical competitive threats identified</p>
      <p><span class="metric" style="color: #36A64F;">${report.high}</span> high-value opportunities detected</p>
    </div>
    
    <div class="section">
      <h2>🚨 Top Competitive Threats</h2>
      <ol>${threats || '<li>No critical threats this week</li>'}</ol>
    </div>
    
    <div class="section">
      <h2>💡 Top Opportunities</h2>
      <ol>${opportunities || '<li>No major opportunities identified</li>'}</ol>
    </div>
    
    <div class="section">
      <h2>📈 Market Trends</h2>
      <ul>
        ${report.trends.map((t: string) => `<li>${t}</li>`).join('') || '<li>No significant trends</li>'}
      </ul>
    </div>
    
    <p style="text-align: center; color: #999; margin-top: 40px;">
      <strong>RRDA Intelligence System</strong>
    </p>
  </div>
</body>
</html>
    `;
  }

  /**
   * Send email
   */
  private async send(mailOptions: any): Promise<DeliveryOutcome> {
    if (!this.transporter) {
      logger.info('⚠️  Email not configured, skipping');
      return 'skipped';
    }

    try {
      await this.transporter.sendMail(mailOptions);
      logger.info(`✅ Email sent to ${mailOptions.to}`);
      return 'sent';
    } catch (error: any) {
      logger.error('❌ Failed to send email:', error.message);
      throw error;
    }
  }

  /**
   * Test connection
   */
  async testConnection(): Promise<boolean> {
    if (!this.transporter) {
      return false;
    }

    try {
      await this.transporter.verify();
      logger.info('✅ Email configuration verified');
      return true;
    } catch (error) {
      logger.error(`❌ Email test failed: ${error}`);
      return false;
    }
  }
}
