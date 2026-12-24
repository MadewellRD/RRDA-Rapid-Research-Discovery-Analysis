import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Proposals } from '../../console/screens/Proposals';

const iso = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000).toISOString();
const proposal = (over: Record<string, unknown>) => ({
  id: 1, name: 'Signal Ledger', concept: 'A ledger of what changed.', problem_statement: null, inspiration_sources: [], target_users: null,
  capabilities: [], novelty_score: 7, reasoning: null, status: 'proposed', created_at: iso(3), evidence: [], evidence_count: 0, ...over,
});

const ALL = [
  proposal({ id: 4, name: 'Drift Ledger', status: 'proposed' }),
  proposal({ id: 3, name: 'Quiet Replay', status: 'in_review' }),
  proposal({ id: 2, name: 'Rubric Diff', status: 'accepted' }),
  proposal({ id: 1, name: 'Old Idea', status: 'archived' }),
];

function install(over: { lifecycle?: number; events?: unknown[]; list?: (status: string | null) => unknown[] } = {}) {
  const calls: Array<{ method: string; path: string; search: string; body?: unknown }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    calls.push({ method, path: url.pathname, search: url.search, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const respond = (status: number, body: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => body }) as Response;
    if (url.pathname === '/api/v1/proposals/0') return respond(over.lifecycle ?? 400, { error: 'Invalid' });
    if (url.pathname === '/api/v1/proposals') {
      const status = url.searchParams.get('status');
      return respond(200, over.list ? over.list(status) : ALL.filter((p) => status === null || p.status === status));
    }
    const detail = url.pathname.match(/^\/api\/v1\/proposals\/(\d+)$/);
    if (detail) return respond(200, { ...ALL.find((p) => p.id === Number(detail[1])), allowedTransitions: [], events: over.events ?? [] });
    if (url.pathname.startsWith('/api/v1/admin/proposals/') && method === 'PATCH') return respond(200, { id: 4, previousStatus: 'proposed', status: 'in_review', note: null, changedAt: iso(0), allowedTransitions: ['accepted', 'archived'] });
    return respond(404, { error: 'not found' });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('Proposals', () => {
  it('opens on what is waiting and asks the API for exactly that status', async () => {
    const calls = install();
    const caption = vi.fn();
    render(<Proposals apiKey="" onCaption={caption} />);
    expect(await screen.findByText('Drift Ledger')).toBeInTheDocument();
    expect(screen.queryByText('Quiet Replay')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path === '/api/v1/proposals' && c.search.includes('status=proposed'))).toBe(true);
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith('1 proposal, waiting.'));
  });

  it('switches status and says plainly what each decided proposal is', async () => {
    install();
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Drift Ledger');
    await userEvent.click(screen.getByRole('button', { name: 'Accepted' }));
    const accepted = await screen.findByRole('article', { name: 'Rubric Diff' });
    expect(within(accepted).getByText(/^Accepted, proposed/)).toBeInTheDocument();
    expect(within(accepted).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rejected' }));
    expect(within(await screen.findByRole('article', { name: 'Old Idea' })).getByText(/^Rejected, proposed/)).toBeInTheDocument();
  });

  it('shows every status under All, without a status filter in the request', async () => {
    const calls = install();
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Drift Ledger');
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByText('Old Idea')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(4);
    expect(calls.some((c) => c.path === '/api/v1/proposals' && !c.search.includes('status='))).toBe(true);
  });

  it('says what an empty status means instead of showing a blank', async () => {
    install({ list: () => [] });
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText('Nothing is waiting for a first look.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Kept for review' }));
    expect(await screen.findByText('Nothing is kept for review.')).toBeInTheDocument();
  });

  it('records a verdict through the lifecycle API with the admin key', async () => {
    const calls = install();
    render(<Proposals apiKey="good" onCaption={() => undefined} />);
    const card = await screen.findByRole('article', { name: 'Drift Ledger' });
    await userEvent.click(within(card).getByRole('button', { name: 'Keep for review' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toBe('/api/v1/admin/proposals/4');
    expect(patch.body).toEqual({ status: 'in_review' });
  });

  it('loads the verdict history, with notes, only when asked', async () => {
    const calls = install({ events: [{ previousStatus: 'proposed', newStatus: 'in_review', note: 'worth a look', createdAt: iso(1) }] });
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Drift Ledger');
    expect(calls.some((c) => c.path === '/api/v1/proposals/4')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Verdict history' }));
    expect(await screen.findByText('Proposed, then kept for review: worth a look')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/api/v1/proposals/4')).toBe(true);
  });

  it('says when a proposal has no recorded verdict', async () => {
    install({ events: [] });
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Drift Ledger');
    await userEvent.click(screen.getByRole('button', { name: 'Verdict history' }));
    expect(await screen.findByText('No verdict has been recorded on this proposal.')).toBeInTheDocument();
  });

  it('names the page limit when the read comes back full', async () => {
    install({ list: () => Array.from({ length: 100 }, (_, i) => proposal({ id: i + 1, name: `P${i + 1}` })) });
    render(<Proposals apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/returns the newest 100 at most/)).toBeInTheDocument();
  });
});
