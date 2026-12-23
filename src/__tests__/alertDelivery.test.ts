import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockQuery = vi.fn();

vi.mock('pg', () => {
  class MockPool {
    query = mockQuery;
    on = vi.fn();
    end = vi.fn().mockResolvedValue(undefined);
  }
  return { Pool: MockPool };
});

const discovery = { id: 5, source: 'github_trending', url: 'https://github.com/o/r', title: 'A rival', stars: 10 };
const critical = { level: 'CRITICAL' as const, threatScore: 9, opportunityScore: 5, reasoning: 'r', recommendedAction: 'a' };
const stats = { totalDiscoveries: 3, critical: 1, high: 1, discoveries: [] };

describe('alert delivery record (G-17)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    mockQuery.mockResolvedValue({ rows: [] });
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: 'postgres://test:test@localhost:5432/test',
      SLACK_WEBHOOK_URL: '',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      ALERT_EMAIL: 'ops@example.org',
    };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  async function orchestrator(slack: Record<string, unknown>, email: Record<string, unknown>) {
    const { AlertOrchestrator } = await import('../notifiers/AlertOrchestrator.js');
    const orch = new AlertOrchestrator() as unknown as Record<string, unknown>;
    orch.slack = slack;
    orch.email = email;
    orch.reports = { generateDailyStats: vi.fn().mockResolvedValue(stats) };
    return orch as unknown as InstanceType<typeof AlertOrchestrator>;
  }

  function lastAlertRow() {
    const call = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO alerts'));
    if (!call) throw new Error('no alert row written');
    const p = call[1] as unknown[];
    return {
      type: p[0], discoveryId: p[1], channel: p[2], recipient: p[3], delivered: p[5],
      metadata: JSON.parse(p[6] as string) as { delivery: Record<string, { outcome: string; error?: string }> },
    };
  }

  it('records channel none and delivered false when nothing is configured', async () => {
    const orch = await orchestrator(
      { sendCriticalAlert: vi.fn().mockResolvedValue('skipped') },
      { sendCriticalAlert: vi.fn().mockResolvedValue('skipped') }
    );
    await orch.processDiscovery(discovery, critical);
    const row = lastAlertRow();
    expect(row.channel).toBe('none');
    expect(row.delivered).toBe(false);
    expect(row.recipient).toBeNull();
    expect(row.metadata.delivery).toEqual({ slack: { outcome: 'skipped' }, email: { outcome: 'skipped' } });
  });

  it('records only the channels that sent, and the recipient only when email sent', async () => {
    const slackOnly = await orchestrator(
      { sendCriticalAlert: vi.fn().mockResolvedValue('sent') },
      { sendCriticalAlert: vi.fn().mockResolvedValue('skipped') }
    );
    await slackOnly.processDiscovery(discovery, critical);
    expect(lastAlertRow()).toMatchObject({ channel: 'slack', delivered: true, recipient: null });

    mockQuery.mockClear();
    const both = await orchestrator(
      { sendCriticalAlert: vi.fn().mockResolvedValue('sent') },
      { sendCriticalAlert: vi.fn().mockResolvedValue('sent') }
    );
    await both.processDiscovery(discovery, critical);
    expect(lastAlertRow()).toMatchObject({ channel: 'slack+email', delivered: true, recipient: 'ops@example.org' });
  });

  it('a failing channel is recorded as failed and does not stop the other one', async () => {
    const email = { sendCriticalAlert: vi.fn().mockResolvedValue('sent') };
    const orch = await orchestrator({ sendCriticalAlert: vi.fn().mockRejectedValue(new Error('Slack API error: 500')) }, email);
    await expect(orch.processDiscovery(discovery, critical)).resolves.toBeUndefined();
    expect(email.sendCriticalAlert).toHaveBeenCalledTimes(1);
    const row = lastAlertRow();
    expect(row).toMatchObject({ channel: 'email', delivered: true });
    expect(row.metadata.delivery.slack).toEqual({ outcome: 'failed', error: 'Slack API error: 500' });
  });

  it('a HIGH alert goes to Slack only and an item below HIGH sends nothing', async () => {
    const slack = { sendHighPriorityAlert: vi.fn().mockResolvedValue('sent') };
    const email = { sendCriticalAlert: vi.fn() };
    const orch = await orchestrator(slack, email);
    await orch.processDiscovery(discovery, { ...critical, level: 'HIGH' });
    expect(lastAlertRow().channel).toBe('slack');
    expect(email.sendCriticalAlert).not.toHaveBeenCalled();

    mockQuery.mockClear();
    await orch.processDiscovery(discovery, { ...critical, level: 'LOW' });
    expect(lastAlertRow()).toMatchObject({ channel: 'none', delivered: false });
  });

  it('daily digest: throws when every attempted channel failed, still writes the row', async () => {
    const orch = await orchestrator(
      { sendDailyDigest: vi.fn().mockRejectedValue(new Error('down')) },
      { sendDailyDigest: vi.fn().mockRejectedValue(new Error('smtp refused')) }
    );
    await expect(orch.sendDailyDigest()).rejects.toThrow(/Daily digest was not delivered: slack failed, email failed/);
    expect(lastAlertRow()).toMatchObject({ type: 'daily_digest', channel: 'none', delivered: false });
  });

  it('daily digest: all channels unconfigured is a warning, not an error, and is recorded as none', async () => {
    const orch = await orchestrator(
      { sendDailyDigest: vi.fn().mockResolvedValue('skipped') },
      { sendDailyDigest: vi.fn().mockResolvedValue('skipped') }
    );
    await expect(orch.sendDailyDigest()).resolves.toBeUndefined();
    expect(lastAlertRow()).toMatchObject({ channel: 'none', delivered: false });
  });
});

describe('notifiers report what they did (G-17)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', SMTP_USER: '', SMTP_PASSWORD: '', SLACK_WEBHOOK_URL: '' };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  it('unconfigured Slack and email return skipped; testConnection is false for Slack', async () => {
    const { SlackNotifier } = await import('../notifiers/SlackNotifier.js');
    const { EmailNotifier } = await import('../notifiers/EmailNotifier.js');
    const slack = new SlackNotifier();
    expect(await slack.sendCriticalAlert(discovery)).toBe('skipped');
    expect(await slack.testConnection()).toBe(false);
    expect(await new EmailNotifier().sendCriticalAlert(discovery, critical)).toBe('skipped');
  });

  it('a configured Slack webhook returns sent on 200 and throws on an error status', async () => {
    const { SlackNotifier } = await import('../notifiers/SlackNotifier.js');
    const slack = new SlackNotifier('https://hooks.example.test/x');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, status: 200 }).mockResolvedValueOnce({ ok: false, status: 500 }));
    expect(await slack.sendCriticalAlert(discovery)).toBe('sent');
    await expect(slack.sendCriticalAlert(discovery)).rejects.toThrow('Slack API error: 500');
  });

  it('the weekly email no longer prints a cost savings figure', async () => {
    const { EmailNotifier } = await import('../notifiers/EmailNotifier.js');
    const email = new EmailNotifier();
    const sendMail = vi.fn().mockResolvedValue({});
    (email as unknown as { transporter: unknown }).transporter = { sendMail };
    const outcome = await email.sendWeeklyReport({
      weekStart: new Date('2026-12-14'), weekEnd: new Date('2026-12-20'),
      totalDiscoveries: 4, critical: 1, high: 1, topThreats: [], topOpportunities: [], trends: [],
    });
    expect(outcome).toBe('sent');
    const html = sendMail.mock.calls[0][0].html as string;
    expect(html).not.toMatch(/cost savings/i);
    expect(html).not.toContain('$0');
  });
});
