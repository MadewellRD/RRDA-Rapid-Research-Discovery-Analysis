import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Home } from '../../console/screens/Home';

type Route = (url: URL, init?: RequestInit) => { status: number; body: unknown } | undefined;

const job = (over: Record<string, unknown>) => ({
  id: 'j', source: 'github', status: 'completed', startedAt: new Date().toISOString(), completedAt: new Date().toISOString(),
  discoveredCount: 5, storedCount: 2, error: null, ...over,
});

const OVERVIEW = {
  asOf: '2026-12-23T12:00:00Z', windowDays: 7,
  totals: { discoveries: 12, unscored: 2 },
  window: {
    byLevel: { CRITICAL: 1, HIGH: 1, MEDIUM: 1, LOW: 1, NOISE: 0, UNSCORED: 2 },
    byStatus: { discovered: 2, analyzed: 2, archived: 0 },
    bySource: [{ source: 'github', count: 3 }],
  },
  daily: [],
  latestJobs: [job({ source: 'github' }), job({ id: 'r', source: 'reddit', status: 'failed', error: 'Reddit returned HTTP 403', storedCount: null })],
};
const PLATE = {
  columns: ['id', 'sourceIndex', 'levelIndex', 'threat', 'opportunity', 'epochSeconds'],
  levels: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'NOISE'],
  sources: ['github'],
  points: [[1, 0, 0, 9, 8, 1], [2, 0, 3, 2, 3, 1], [3, 0, 2, 5, 5, 1]],
  count: 3, total: 3, truncated: false,
};
const ITEM = {
  id: 1, source: 'github', url: 'https://example.test/1', title: 'Critical thing', description: 'About it.',
  discovered_at: new Date(Date.now() - 2 * 3_600_000).toISOString(), intelligence_level: 'CRITICAL',
  threat_score: '9.00', opportunity_score: '8.00', status: 'analyzed',
};

function install(overrides: Route = () => undefined) {
  const calls: Array<{ url: URL; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    calls.push({ url, init });
    const custom = overrides(url, init);
    const hit = custom ?? (
      url.pathname === '/api/v1/overview' ? { status: 200, body: OVERVIEW }
      : url.pathname === '/api/v1/discoveries/plate' ? { status: 200, body: PLATE }
      : url.pathname === '/api/v1/discoveries' ? { status: 200, body: { items: [ITEM], page: 1, limit: 3, total: 1 } }
      : url.pathname === '/api/v1/discoveries/1' ? { status: 200, body: ITEM }
      : url.pathname === '/api/v1/admin/queue/stats' ? { status: 404, body: { error: 'not found' } }
      : { status: 404, body: { error: 'unexpected ' + url.pathname } }
    );
    return { ok: hit.status < 400, status: hit.status, statusText: String(hit.status), json: async () => hit.body } as Response;
  }));
  return calls;
}

beforeEach(() => sessionStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('Home', () => {
  it('shows the summary line, the selected discovery, the ranked list and scanner status from the API', async () => {
    install();
    const onCaption = vi.fn();
    render(<Home apiKey="" onCaption={onCaption} />);

    await screen.findByRole('link', { name: 'Critical thing' });
    expect(onCaption).toHaveBeenCalledWith('Last 7 days. 6 discoveries. 1 critical.');
    expect(screen.getAllByText('9.0')).toHaveLength(2); // selected numeral and ranked list
    expect(screen.getByRole('img', { name: /3 scored discoveries/ })).toBeInTheDocument();
    expect(screen.getByText(/ok, just now, 2 stored/)).toBeInTheDocument();
    expect(screen.getByText('failing: Reddit returned HTTP 403')).toBeInTheDocument();
  });

  it('says what is missing instead of showing a number it does not have', async () => {
    install();
    render(<Home apiKey="" onCaption={() => undefined} />);
    await screen.findByText(/2 discoveries have no score yet/);
    expect(screen.getByText(/it needs the assessment queue \(UPG-08\)/)).toBeInTheDocument();
  });

  it('drops the queue gap note when the server provides the queue endpoint', async () => {
    install((url) => (url.pathname === '/api/v1/admin/queue/stats' ? { status: 401, body: { error: 'Unauthorized' } } : undefined));
    render(<Home apiKey="" onCaption={() => undefined} />);
    await screen.findByText(/2 discoveries have no score yet/);
    expect(screen.queryByText(/assessment queue/)).not.toBeInTheDocument();
  });

  it('asks the API for the window the person picked', async () => {
    const calls = install();
    render(<Home apiKey="" onCaption={() => undefined} />);
    await screen.findByRole('link', { name: 'Critical thing' });
    await userEvent.click(screen.getByRole('button', { name: '30 d' }));
    await waitFor(() => expect(calls.some((c) => c.url.pathname === '/api/v1/overview' && c.url.searchParams.get('days') === '30')).toBe(true));
    const plateCall = calls.filter((c) => c.url.pathname === '/api/v1/discoveries/plate').pop()!;
    const since = Date.parse(plateCall.url.searchParams.get('since')!);
    expect(Date.now() - since).toBeGreaterThan(29.9 * 86_400_000);
    expect(Date.now() - since).toBeLessThan(30.1 * 86_400_000);
  });

  it('keeps Archive unavailable without the admin key and says why', async () => {
    install();
    render(<Home apiKey="" onCaption={() => undefined} />);
    await screen.findByRole('link', { name: 'Critical thing' });
    expect(screen.getByRole('button', { name: 'Archive' })).toBeDisabled();
    expect(screen.getByText(/Archiving needs the admin key/)).toBeInTheDocument();
  });

  it('archives only after a second confirmation, sends the key, then reloads the plate', async () => {
    const calls = install((url, init) =>
      url.pathname === '/api/v1/admin/discoveries/1/archive' && init?.method === 'PATCH'
        ? { status: 200, body: { id: 1, status: 'archived' } }
        : undefined
    );
    render(<Home apiKey="k" onCaption={() => undefined} />);
    await screen.findByRole('link', { name: 'Critical thing' });
    const platesBefore = calls.filter((c) => c.url.pathname === '/api/v1/discoveries/plate').length;

    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(false);
    expect(screen.getByText(/Archiving is one-way/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Archive for good' }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.init?.method === 'PATCH')!;
    expect((patch.init!.headers as Record<string, string>)['x-api-key']).toBe('k');
    await waitFor(() => expect(calls.filter((c) => c.url.pathname === '/api/v1/discoveries/plate').length).toBeGreaterThan(platesBefore));
  });

  it('shows the server refusal in words when the key is wrong', async () => {
    install((url, init) =>
      init?.method === 'PATCH' ? { status: 401, body: { error: 'Unauthorized' } } : undefined
    );
    render(<Home apiKey="bad" onCaption={() => undefined} />);
    await screen.findByRole('link', { name: 'Critical thing' });
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await userEvent.click(screen.getByRole('button', { name: 'Archive for good' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The admin key was refused');
  });

  it('says the plate could not load, in words, with a retry', async () => {
    install((url) => (url.pathname === '/api/v1/discoveries/plate' ? { status: 500, body: { error: 'database down' } } : undefined));
    render(<Home apiKey="" onCaption={() => undefined} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The plate could not load. The API answered: database down');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says when nothing has been scored in the window', async () => {
    install((url) =>
      url.pathname === '/api/v1/discoveries/plate' ? { status: 200, body: { ...PLATE, points: [], count: 0, total: 0 } } : undefined
    );
    render(<Home apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/No scored discoveries in the last 7 days/)).toBeInTheDocument();
  });

  it('reports truncation with the real counts', async () => {
    install((url) =>
      url.pathname === '/api/v1/discoveries/plate' ? { status: 200, body: { ...PLATE, total: 9000, truncated: true } } : undefined
    );
    render(<Home apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByText(/Showing the newest 3 of 9000 scored discoveries/)).toBeInTheDocument();
  });
});
