import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Briefing } from '../../console/screens/Briefing';
import { LAST_SEEN_KEY } from '../../console/briefing/since';

type Route = (url: URL, init?: RequestInit) => { status: number; body: unknown } | undefined;

const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const job = (over: Record<string, unknown>) => ({
  id: 'j', source: 'github', status: 'completed', startedAt: iso(1), completedAt: iso(1), discoveredCount: 5, storedCount: 2, error: null, ...over,
});
const OVERVIEW = {
  asOf: iso(0), windowDays: 1, totals: { discoveries: 12, unscored: 2, markedForReview: 1 },
  window: {
    byLevel: { CRITICAL: 1, HIGH: 2, MEDIUM: 3, LOW: 1, NOISE: 0, UNSCORED: 4 },
    byStatus: { discovered: 0, analyzed: 7, archived: 0 }, bySource: [],
  },
  daily: [],
  latestJobs: [job({ source: 'github' }), job({ id: 'r', source: 'reddit', status: 'failed', error: 'Reddit returned HTTP 403', storedCount: null })],
};
const proposal = (over: Record<string, unknown>) => ({
  id: 7, name: 'Signal Ledger', concept: 'A ledger of what changed.', problem_statement: 'Nobody sees the change.',
  inspiration_sources: ['A paper on drift', 'A repo that tracks forks'], target_users: 'Platform teams', capabilities: [],
  novelty_score: 8, reasoning: 'Three signals point at the same gap.', status: 'proposed', created_at: iso(2), ...over,
});
const discovery = (id: number, level: string, threat: string, hoursAgo: number) => ({
  id, source: 'github', url: `https://example.test/${id}`, title: `Signal ${id}`, description: `About ${id}.`,
  discovered_at: iso(hoursAgo), intelligence_level: level, threat_score: threat, opportunity_score: '6.00', status: 'analyzed', mark: null, mark_note: null,
});

function install(overrides: Route = () => undefined) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const custom = overrides(url, init);
    const status = url.searchParams.get('status');
    const hit = custom ?? (
      url.pathname === '/api/v1/overview' ? { status: 200, body: OVERVIEW }
      : url.pathname === '/api/v1/proposals/0' ? { status: 400, body: { error: 'Invalid request' } }
      : url.pathname === '/api/v1/proposals' && status === 'proposed' ? { status: 200, body: [proposal({})] }
      : url.pathname === '/api/v1/proposals' && status === 'in_review' ? { status: 200, body: [proposal({ id: 8, name: 'Kept One', status: 'in_review' })] }
      : url.pathname === '/api/v1/proposals' ? { status: 200, body: [proposal({}), proposal({ id: 8, status: 'in_review' })] }
      : url.pathname === '/api/v1/discoveries' && url.searchParams.get('level') === 'CRITICAL' ? { status: 200, body: { items: [discovery(1, 'CRITICAL', '9.50', 2), discovery(3, 'CRITICAL', '8.00', 100)], page: 1, limit: 100, total: 2 } }
      : url.pathname === '/api/v1/discoveries' && url.searchParams.get('level') === 'HIGH' ? { status: 200, body: { items: [discovery(2, 'HIGH', '7.00', 3)], page: 1, limit: 100, total: 1 } }
      : url.pathname === '/api/v1/admin/queue/stats' ? { status: 404, body: { error: 'not found' } }
      : { status: 404, body: { error: 'not found' } }
    );
    return { ok: hit.status >= 200 && hit.status < 300, status: hit.status, statusText: '', json: async () => hit.body } as Response;
  }));
  return calls;
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('Briefing', () => {
  it('opens with the health of the system in words, naming the failing scanner and the gaps', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText('1 of 2 scanners finished the last run without an error.')).toBeInTheDocument();
    expect(screen.getByText(/reddit failed .*Reddit returned HTTP 403/)).toBeInTheDocument();
    expect(screen.getByText('2 stored discoveries have no score.')).toBeInTheDocument();
    expect(screen.getByText(/needs the assessment queue \(UPG-08\)/)).toBeInTheDocument();
    expect(screen.getByText(/This server does not record what the Innovation Agent did in each cycle/)).toBeInTheDocument();
    expect(screen.getByText('1 proposal is waiting for a first look and 1 is kept for review.')).toBeInTheDocument();
  });

  it('shows each proposal with the agent reasoning and, for one that predates the link, its sources as free text', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    expect(within(card).getByText('Three signals point at the same gap.')).toBeInTheDocument();
    expect(within(card).getByText('A paper on drift')).toBeInTheDocument();
    expect(within(card).getByText(/This proposal predates the recorded link to discoveries/)).toBeInTheDocument();
    expect(within(card).getByLabelText('Novelty 8 out of 10')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Kept One' })).toBeInTheDocument();
  });

  it('shows the recorded evidence first, with links, and the free text as the agent\'s own words', async () => {
    install((url) =>
      url.pathname === '/api/v1/proposals' && url.searchParams.get('status') === 'proposed'
        ? { status: 200, body: [proposal({ evidence_count: 12, evidence: [
            { id: 1, title: 'Agent SDK breaking change', url: 'https://example.test/1', source: 'github', level: 'CRITICAL', threat: '9.40', opportunity: '7.00', theme: 'contracts' },
            { id: 2, title: 'Registry signs manifests', url: 'https://example.test/2', source: 'arxiv', level: 'HIGH', threat: '7.00', opportunity: '8.00', theme: 'registries' },
          ] })] }
        : undefined
    );
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    expect(within(card).getByRole('link', { name: 'Agent SDK breaking change' })).toHaveAttribute('href', 'https://example.test/1');
    expect(within(card).getByText(/2 of 12 shown, highest threat first/)).toBeInTheDocument();
    expect(within(card).getByText(/in its own words/)).toBeInTheDocument();
    expect(within(card).queryByText(/predates the recorded link/)).not.toBeInTheDocument();
  });

  it('shows the model\'s reason and suggested action when they were stored', async () => {
    install((url) =>
      url.pathname === '/api/v1/discoveries' && url.searchParams.get('level') === 'HIGH'
        ? { status: 200, body: { items: [{ ...discovery(2, 'HIGH', '7.00', 3), reasoning: 'Signed manifests change trust.', recommended_action: 'Evaluate for adoption.' }], page: 1, limit: 100, total: 1 } }
        : undefined
    );
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText('Signed manifests change trust.')).toBeInTheDocument();
    expect(screen.getByText('Evaluate for adoption.')).toBeInTheDocument();
  });

  it('shows no verdict, mark or archive controls without the admin key and says why', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    expect(await within(card).findByText(/Giving a verdict needs the admin key/)).toBeInTheDocument();
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Marking and archiving need the admin key/).length).toBeGreaterThan(0);
  });

  it('offers accept only on a proposal that is already in review', async () => {
    install();
    render(<Briefing apiKey="k" onCaption={() => undefined} />);
    const fresh = await screen.findByRole('article', { name: 'Signal Ledger' });
    expect(within(fresh).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    const kept = screen.getByRole('article', { name: 'Kept One' });
    expect(within(kept).getByRole('button', { name: 'Accept' })).toBeInTheDocument();
  });

  it('sends the verdict with the key and the note, then reloads the proposals', async () => {
    const calls = install((url, init) =>
      url.pathname === '/api/v1/admin/proposals/7' && init?.method === 'PATCH'
        ? { status: 200, body: { id: 7, previousStatus: 'proposed', status: 'in_review', note: 'worth a look', changedAt: iso(0), allowedTransitions: ['accepted', 'archived'] } }
        : undefined
    );
    render(<Briefing apiKey="k" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Keep for review' })).toBeEnabled());
    const before = calls.filter((c) => c.url.pathname === '/api/v1/proposals').length;
    await userEvent.type(within(card).getByLabelText(/Note, optional/), 'worth a look');
    await userEvent.click(within(card).getByRole('button', { name: 'Keep for review' }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.init?.method === 'PATCH')!;
    expect((patch.init!.headers as Record<string, string>)['x-api-key']).toBe('k');
    expect(JSON.parse(patch.init!.body as string)).toEqual({ status: 'in_review', note: 'worth a look' });
    await waitFor(() => expect(calls.filter((c) => c.url.pathname === '/api/v1/proposals').length).toBeGreaterThan(before));
  });

  it('rejects only after a second confirmation', async () => {
    const calls = install((url, init) =>
      url.pathname === '/api/v1/admin/proposals/7' && init?.method === 'PATCH'
        ? { status: 200, body: { id: 7, previousStatus: 'proposed', status: 'archived', note: null, changedAt: iso(0), allowedTransitions: [] } }
        : undefined
    );
    render(<Briefing apiKey="k" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Reject' })).toBeEnabled());
    await userEvent.click(within(card).getByRole('button', { name: 'Reject' }));
    expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
    expect(within(card).getByText(/cannot be brought back/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: 'Reject for good' }));
    await waitFor(() => expect(JSON.parse(calls.find((c) => c.init?.method === 'PATCH')!.init!.body as string)).toEqual({ status: 'archived' }));
  });

  it('shows the server reason in words when a move is refused', async () => {
    install((url, init) =>
      init?.method === 'PATCH' ? { status: 409, body: { error: 'A archived proposal cannot change status' } } : undefined
    );
    render(<Briefing apiKey="k" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Keep for review' })).toBeEnabled());
    await userEvent.click(within(card).getByRole('button', { name: 'Keep for review' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent('A archived proposal cannot change status');
  });

  it('shows no verdict buttons and names the missing API when the server has no lifecycle', async () => {
    install((url) => (url.pathname === '/api/v1/proposals/0' ? { status: 404, body: { error: 'not found' } } : undefined));
    render(<Briefing apiKey="k" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Signal Ledger' });
    expect(await within(card).findByText(/needs the proposal lifecycle API \(C-12\)/)).toBeInTheDocument();
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  });

  it('lists critical and high discoveries from the last 24 hours on a first visit, highest threat first', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    const titles = await screen.findAllByRole('heading', { level: 3, name: /^Signal \d/ });
    expect(titles.map((h) => h.textContent)).toEqual(['Signal 1', 'Signal 2']);
    expect(screen.getAllByText(/was not kept for this one/).length).toBe(2);
    expect(screen.getByText(/last 24 hours/)).toBeInTheDocument();
  });

  it('remembers being caught up in this browser and then shows only what is newer', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    await screen.findByRole('heading', { level: 3, name: 'Signal 1' });
    await userEvent.click(screen.getByRole('button', { name: 'I am caught up' }));
    expect(window.localStorage.getItem(LAST_SEEN_KEY)).toMatch(/^\d+$/);
    expect(await screen.findByText('No critical or high discovery has arrived since then.')).toBeInTheDocument();
  });

  it('puts only real conditions under Needs you, and reports the last 24 hours from the overview', async () => {
    install();
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    const rail = await screen.findByRole('complementary');
    await within(rail).findByText('reddit is failing');
    expect(within(rail).getByText('2 proposals wait for a verdict')).toBeInTheDocument();
    expect(within(rail).getByText('1 marked for review')).toBeInTheDocument();
    expect(within(rail).getByText(/The admin key is not set/)).toBeInTheDocument();
    const scored = within(rail).getByText('Scored').parentElement!;
    expect(scored).toHaveTextContent('7');
    expect(within(rail).getByText('Critical or high').parentElement).toHaveTextContent('3');
    expect(within(rail).getByText(/not counted on this server yet/)).toBeInTheDocument();
    expect(within(rail).queryByText('Dropped by the keyword filter')).not.toBeInTheDocument();
  });

  it('reports what the agent did and the filter dropped when the server records them', async () => {
    const withStage4 = {
      ...OVERVIEW,
      agent: {
        cycles: 5,
        byOutcome: { proposed: 1, insufficient_signals: 2, no_concept: 1, duplicate: 0, failed: 1 },
        lastCycle: { startedAt: iso(0.4), finishedAt: iso(0.3), outcome: 'failed', reason: null, error: 'model unreachable', proposalId: null },
      },
      filter: { dropped: 137, bySource: [{ source: 'hackernews', count: 137 }] },
    };
    install((url) => (url.pathname === '/api/v1/overview' ? { status: 200, body: withStage4 } : undefined));
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText('The Innovation Agent ran 5 cycles in the last 24 hours: 1 wrote a proposal, 2 had too few signals, 1 found nothing new, 1 failed.')).toBeInTheDocument();
    expect(screen.getByText(/Its last cycle failed .*model unreachable/)).toBeInTheDocument();
    expect(screen.queryByText(/does not record what the Innovation Agent did/)).not.toBeInTheDocument();
    const rail = screen.getByRole('complementary');
    expect(within(rail).getByText('Dropped by the keyword filter').parentElement).toHaveTextContent('137');
    expect(within(rail).getByText('The last Innovation Agent cycle failed')).toBeInTheDocument();
    expect(within(rail).getByText(/How many items the scanners looked at in total is not counted yet/)).toBeInTheDocument();
  });

  it('says the briefing could not load, with the reason, when the API is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    render(<Briefing apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/The briefing could not load\. Cannot reach the API/)).toBeInTheDocument();
  });
});
