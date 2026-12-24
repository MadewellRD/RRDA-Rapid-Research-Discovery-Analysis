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

const proposal = { id: 4, name: 'Local-first <b>scanner</b>', concept: 'A scanner that never leaves the laptop.', problemStatement: 'Cloud lock-in.', noveltyScore: 8.5, note: 'Build it', evidenceCount: 12 };
const eventRow = { event_id: 31, note: 'Build it', id: 4, name: proposal.name, concept: proposal.concept, problem_statement: 'Cloud lock-in.', novelty_score: '8.50', evidence_count: 12 };

describe('accepted proposal notices (G-04)', () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    mockQuery.mockReset();
    mockQuery.mockResolvedValue({ rows: [] });
    process.env = { ...ORIGINAL_ENV, DATABASE_URL: 'postgres://test:test@localhost:5432/test', SLACK_WEBHOOK_URL: '', TEAMS_WEBHOOK_URL: '', SMTP_USER: '', SMTP_PASSWORD: '', ALERT_CHAT: '' };
  });
  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  async function orchestrator(chat: Record<string, unknown>, email: Record<string, unknown>) {
    const { AlertOrchestrator } = await import('../notifiers/AlertOrchestrator.js');
    const orch = new AlertOrchestrator() as unknown as Record<string, unknown>;
    orch.slack = chat;
    orch.email = email;
    return orch as unknown as InstanceType<typeof AlertOrchestrator>;
  }

  const alertRow = () => {
    const call = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO alerts'));
    if (!call) throw new Error('no alert row');
    const p = call[1] as unknown[];
    return { type: p[0], discoveryId: p[1], channel: p[2], delivered: p[5], metadata: JSON.parse(p[6] as string) };
  };

  function withEvents(rows: unknown[]) {
    mockQuery.mockImplementation(async (sql: string) => (String(sql).includes('FROM proposal_events') ? { rows } : { rows: [] }));
  }

  it('reads accepted events from the last 24 hours that have no finished alert, at most three attempts each', async () => {
    const orch = await orchestrator({}, {});
    await orch.processAcceptedProposals(5);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("e.new_status = 'accepted'");
    expect(String(sql)).toContain("INTERVAL '24 hours'");
    expect(String(sql)).toContain("a.alert_type = 'proposal_accepted'");
    expect(String(sql)).toContain("a.delivered = TRUE OR COALESCE(a.metadata->>'retry', 'false') <> 'true'");
    expect(String(sql)).toContain(') < $2');
    expect(params).toEqual([5, 3]);
  });

  it('sends to the chat and email with the proposal, and records one alert row with the delivery', async () => {
    withEvents([eventRow]);
    const chat = { sendProposalAccepted: vi.fn(async () => 'sent') };
    const email = { sendProposalAccepted: vi.fn(async () => 'sent') };
    const orch = await orchestrator(chat, email);
    await expect(orch.processAcceptedProposals()).resolves.toBe(1);
    expect(chat.sendProposalAccepted).toHaveBeenCalledWith({ id: 4, name: proposal.name, concept: proposal.concept, problemStatement: 'Cloud lock-in.', noveltyScore: 8.5, note: 'Build it', evidenceCount: 12 });
    expect(email.sendProposalAccepted).toHaveBeenCalledTimes(1);
    const row = alertRow();
    expect(row).toMatchObject({ type: 'proposal_accepted', discoveryId: null, channel: 'slack+email', delivered: true });
    expect(row.metadata).toMatchObject({ eventId: 31, proposalId: 4, retry: false, delivery: { slack: { outcome: 'sent' }, email: { outcome: 'sent' } } });
  });

  it('uses Teams when ALERT_CHAT is teams, and names it in the record', async () => {
    process.env.ALERT_CHAT = 'teams';
    withEvents([eventRow]);
    const { AlertOrchestrator } = await import('../notifiers/AlertOrchestrator.js');
    const orch = new AlertOrchestrator() as unknown as Record<string, unknown>;
    orch.teams = { sendProposalAccepted: vi.fn(async () => 'sent') };
    orch.email = { sendProposalAccepted: vi.fn(async () => 'skipped') };
    await (orch as unknown as InstanceType<typeof AlertOrchestrator>).processAcceptedProposals();
    expect(alertRow()).toMatchObject({ channel: 'teams', delivered: true });
  });

  it('marks a total failure for retry and a total skip as final, so an unconfigured channel is not retried', async () => {
    withEvents([eventRow]);
    const failing = await orchestrator({ sendProposalAccepted: vi.fn(async () => { throw new Error('webhook 500'); }) }, { sendProposalAccepted: vi.fn(async () => 'skipped') });
    await expect(failing.processAcceptedProposals()).resolves.toBe(0);
    expect(alertRow()).toMatchObject({ channel: 'none', delivered: false });
    expect(alertRow().metadata).toMatchObject({ retry: true, delivery: { slack: { outcome: 'failed', error: 'webhook 500' } } });

    mockQuery.mockClear();
    withEvents([eventRow]);
    const quiet = await orchestrator({ sendProposalAccepted: vi.fn(async () => 'skipped') }, { sendProposalAccepted: vi.fn(async () => 'skipped') });
    await quiet.processAcceptedProposals();
    expect(alertRow().metadata).toMatchObject({ retry: false });
  });

  it('one channel failing does not stop the other and still counts as notified', async () => {
    withEvents([eventRow]);
    const orch = await orchestrator({ sendProposalAccepted: vi.fn(async () => { throw new Error('down'); }) }, { sendProposalAccepted: vi.fn(async () => 'sent') });
    await expect(orch.processAcceptedProposals()).resolves.toBe(1);
    expect(alertRow()).toMatchObject({ channel: 'email', delivered: true });
    expect(alertRow().metadata).toMatchObject({ retry: false });
  });

  it('does nothing when there are no new accepted events', async () => {
    const chat = { sendProposalAccepted: vi.fn() };
    const orch = await orchestrator(chat, { sendProposalAccepted: vi.fn() });
    await expect(orch.processAcceptedProposals()).resolves.toBe(0);
    expect(chat.sendProposalAccepted).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO alerts'))).toBe(false);
  });
});

describe('accepted proposal messages (G-04)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('Slack posts a Block Kit message with the proposal, evidence count and note', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { SlackNotifier } = await import('../notifiers/SlackNotifier.js');
    await expect(new SlackNotifier('https://hooks.example/slack').sendProposalAccepted(proposal)).resolves.toBe('sent');
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.text).toBe(`Proposal accepted: ${proposal.name}`);
    const text = JSON.stringify(body);
    expect(text).toContain('12 discoveries');
    expect(text).toContain('8.5/10');
    expect(text).toContain('Build it');
  });

  it('Slack with no webhook is skipped without a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { SlackNotifier } = await import('../notifiers/SlackNotifier.js');
    const n = new SlackNotifier('');
    await expect(n.sendProposalAccepted(proposal)).resolves.toBe('skipped');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('Teams posts an Adaptive Card in the Workflows envelope, clamped, and throws on a non-2xx answer', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const { TeamsNotifier } = await import('../notifiers/TeamsNotifier.js');
    const n = new TeamsNotifier('https://prod.example/workflows/x');
    await expect(n.sendProposalAccepted({ ...proposal, concept: 'x'.repeat(5000) })).resolves.toBe('sent');
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.type).toBe('message');
    expect(body.attachments[0].content.type).toBe('AdaptiveCard');
    expect(JSON.stringify(body).length).toBeLessThan(5000);
    fetchMock.mockResolvedValueOnce({ ok: false, status: 400 } as never);
    await expect(n.sendProposalAccepted(proposal)).rejects.toThrow('Teams API error: 400');
  });

  it('email escapes the proposal text and keeps newlines out of the subject', async () => {
    const sendMail = vi.fn(async () => undefined);
    const { EmailNotifier } = await import('../notifiers/EmailNotifier.js');
    const n = new EmailNotifier({ host: 'smtp.example', port: 587, user: 'u', password: 'p', from: 'u@example.org', fromName: 'RRDA' });
    (n as unknown as { transporter: unknown }).transporter = { sendMail };
    await expect(n.sendProposalAccepted({ ...proposal, name: 'Bad\r\nBcc: x@y <script>alert(1)</script>' })).resolves.toBe('sent');
    const mail = (sendMail.mock.calls[0] as unknown as [{ subject: string; html: string }])[0];
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
  });
});
