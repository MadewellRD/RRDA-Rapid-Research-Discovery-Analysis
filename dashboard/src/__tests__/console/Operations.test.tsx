import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Operations } from '../../console/screens/Operations';

const iso = (minAgo: number) => new Date(Date.now() - minAgo * 60_000).toISOString();
const job = (over: Record<string, unknown>) => ({ id: 'hn-1', source: 'hackernews', status: 'completed', startedAt: iso(30), completedAt: iso(29), discoveredCount: 20, storedCount: 3, error: null, ...over });
const scanner = (id: string, enabled = true) => ({ id, name: id === 'hackernews' ? 'Hacker News' : 'GitHub', kind: id, type: id, enabled, schedule: '0 * * * *', builtIn: true, lastRunAt: null, lastRunStatus: null, health: null, createdAt: iso(999), updatedAt: iso(999) });
const event = (n: number, over: Record<string, unknown> = {}) => ({ key: `discovery_events:${n}`, type: 'discovery.archive', at: iso(n), subjectKind: 'discovery', subjectId: String(n), detail: { previousState: 'active', newState: 'archived', note: null }, ...over });

type Over = { jobs?: () => unknown[]; events?: (q: URLSearchParams) => unknown; scanStatus?: number };

function install(over: Over = {}) {
  const calls: Array<{ method: string; path: string; search: string; body?: unknown; key: string | null }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = (init.headers ?? {}) as Record<string, string>;
    calls.push({ method, path: url.pathname, search: url.search, body: init.body ? JSON.parse(String(init.body)) : undefined, key: headers['x-api-key'] ?? null });
    const respond = (status: number, body: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => body }) as Response;
    if (url.pathname === '/api/v1/jobs') return respond(200, over.jobs ? over.jobs() : [job({})]);
    if (url.pathname === '/api/v1/sources') return respond(200, [{ name: 'hackernews', enabled: true, last_scan: iso(5), total_discoveries: 1234, recent_discoveries: 56 }]);
    if (url.pathname === '/api/v1/scanners') return respond(200, { scanners: [scanner('hackernews'), scanner('github', false)] });
    if (url.pathname === '/api/v1/admin/scans' && method === 'POST') {
      if (over.scanStatus && over.scanStatus >= 400) return respond(over.scanStatus, { error: 'Too many requests, please try again later.' });
      return respond(202, { id: 'hackernews-99', status: 'queued', source: (JSON.parse(String(init.body)) as { source: string }).source });
    }
    if (url.pathname === '/api/v1/admin/events') return respond(200, over.events ? over.events(url.searchParams) : { items: [event(1)], nextBefore: null });
    return respond(404, { error: 'not found' });
  }));
  return calls;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Operations', () => {
  it('without a key shows scan history and says what the key unlocks, and asks for no admin route', async () => {
    const calls = install();
    render(<Operations apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/stored 3 of 20 found/)).toBeInTheDocument();
    expect(screen.getByText(/Starting a scan needs the admin key/)).toBeInTheDocument();
    expect(screen.getByText(/The ledger is behind the admin key/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Scan .* now/ })).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith('/api/v1/admin') || c.path === '/api/v1/scanners')).toBe(false);
  });

  it('starts a scan for the scanner chosen, sends the key, and reloads the job list', async () => {
    const calls = install();
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Scan Hacker News now' }));
    expect(await screen.findByText('Scan hackernews-99 is queued.')).toBeInTheDocument();
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post).toMatchObject({ path: '/api/v1/admin/scans', body: { source: 'hackernews' }, key: 'k1' });
    expect(calls.filter((c) => c.path === '/api/v1/jobs').length).toBeGreaterThanOrEqual(2);
  });

  it('says what is stored from each scanner that has a source row', async () => {
    install();
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    expect(await screen.findByText(/1,234 stored, 56 in the last 7 days\./)).toBeInTheDocument();
  });

  it('says a disabled scanner can still be run by hand', async () => {
    install();
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    expect(await screen.findByText(/GitHub \(disabled on schedule, a manual scan still runs\)/)).toBeInTheDocument();
  });

  it('quotes a refused start instead of pretending it queued', async () => {
    install({ scanStatus: 429 });
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Scan Hacker News now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not start a scan of hackernews. The API answered: Too many requests, please try again later.');
    expect(screen.queryByText(/is queued/)).not.toBeInTheDocument();
  });

  it('disables the button of a scanner that already has a job running and polls fast while one is active', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let status = 'running';
    const calls = install({ jobs: () => [job({ id: 'hn-2', status, completedAt: null, discoveredCount: null, storedCount: null })] });
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    const button = await screen.findByRole('button', { name: 'Scan Hacker News now' });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('Running');
    const before = calls.filter((c) => c.path === '/api/v1/jobs').length;
    status = 'completed';
    await act(async () => { await vi.advanceTimersByTimeAsync(3_500); });
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/v1/jobs').length).toBeGreaterThan(before));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Scan Hacker News now' })).toBeEnabled());
  });

  it('puts a failed job in words with its error', async () => {
    install({ jobs: () => [job({ status: 'failed', error: 'HTTP 403 from reddit', source: 'reddit', discoveredCount: null, storedCount: null })] });
    render(<Operations apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/failed .* ago: HTTP 403 from reddit/)).toBeInTheDocument();
  });

  it('reads the ledger with the key, filters by group, and pages older entries with the cursor it was given', async () => {
    const calls = install({
      events: (q) => (q.get('before') ? { items: [event(50)], nextBefore: null } : { items: [event(1), event(2)], nextBefore: '2026-12-24T00:00:00.000Z|discovery_events:2' }),
    });
    render(<Operations apiKey="k1" onCaption={() => undefined} />);
    const ledger = await screen.findByRole('region', { name: 'Ledger' });
    expect(await within(ledger).findByText('Discovery 1 archived.')).toBeInTheDocument();
    await userEvent.click(within(ledger).getByRole('button', { name: 'Show older entries' }));
    expect(await within(ledger).findByText('Discovery 50 archived.')).toBeInTheDocument();
    expect(within(ledger).getByText('Discovery 1 archived.')).toBeInTheDocument();
    expect(within(ledger).getByText('That is the start of the record.')).toBeInTheDocument();
    const paged = calls.find((c) => c.path === '/api/v1/admin/events' && c.search.includes('before='))!;
    expect(decodeURIComponent(paged.search)).toContain('before=2026-12-24T00:00:00.000Z|discovery_events:2');
    expect(paged.key).toBe('k1');

    await userEvent.click(within(ledger).getByRole('button', { name: 'Proposals' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/api/v1/admin/events' && c.search.includes('type=proposal'))).toBe(true));
  });

  it('says an empty ledger is empty, and a ledger failure is a failure', async () => {
    install({ events: () => ({ items: [], nextBefore: null }) });
    const { unmount } = render(<Operations apiKey="k1" onCaption={() => undefined} />);
    expect(await screen.findByText('Nothing has been recorded under this filter.')).toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const path = new URL(input).pathname;
      const respond = (status: number, body: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => body }) as Response;
      if (path === '/api/v1/admin/events') return respond(401, { error: 'Unauthorized' });
      if (path === '/api/v1/jobs') return respond(200, []);
      return respond(200, []);
    }));
    render(<Operations apiKey="bad" onCaption={() => undefined} />);
    expect(await screen.findByText(/The ledger could not load. The API answered: Unauthorized/)).toBeInTheDocument();
  });

  it('puts a one-sentence summary in the caption', async () => {
    install();
    const caption = vi.fn();
    render(<Operations apiKey="" onCaption={caption} />);
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith(expect.stringMatching(/^Nothing is running\. The last scan was hackernews/)));
  });
});
