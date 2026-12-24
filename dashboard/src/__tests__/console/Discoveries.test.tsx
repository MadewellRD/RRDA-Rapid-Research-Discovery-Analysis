import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Discoveries as Home } from '../../console/screens/Discoveries';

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
      : url.pathname === '/api/v1/discoveries' && url.searchParams.get('mark') === 'review' ? { status: 200, body: { items: [], page: 1, limit: 100, total: 0 } }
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

describe('Discoveries', () => {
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

  describe('mark for review', () => {
    it('shows the empty marked list in words', async () => {
      install();
      render(<Home apiKey="" onCaption={() => undefined} />);
      expect(await screen.findByText(/Nothing is marked/)).toBeInTheDocument();
    });

    it('keeps marking unavailable without the key and says why', async () => {
      install();
      render(<Home apiKey="" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      expect(screen.getByRole('button', { name: 'Mark for review' })).toBeDisabled();
      expect(screen.getByText(/Marking needs the admin key/)).toBeInTheDocument();
    });

    it('sends the mark with its note and the key, then reloads the marked list', async () => {
      const calls = install((url, init) =>
        url.pathname === '/api/v1/admin/discoveries/1/mark' && init?.method === 'PUT'
          ? { status: 200, body: { discoveryId: 1, state: 'review', note: 'check licence', updatedAt: '2026-12-23T00:00:00Z', changed: true } }
          : undefined
      );
      render(<Home apiKey="k" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      const before = calls.filter((c) => c.url.searchParams.get('mark') === 'review').length;
      await userEvent.click(screen.getByRole('button', { name: 'Mark for review' }));
      await userEvent.type(screen.getByLabelText(/Note, optional/), 'check licence');
      await userEvent.click(screen.getByRole('button', { name: 'Save mark' }));
      await waitFor(() => expect(calls.some((c) => c.init?.method === 'PUT')).toBe(true));
      const put = calls.find((c) => c.init?.method === 'PUT')!;
      expect(JSON.parse(String(put.init!.body))).toEqual({ state: 'review', note: 'check licence' });
      expect((put.init!.headers as Record<string, string>)['x-api-key']).toBe('k');
      await waitFor(() => expect(calls.filter((c) => c.url.searchParams.get('mark') === 'review').length).toBeGreaterThan(before));
    });

    it('shows a marked discovery with its note and clears it with a state-only request', async () => {
      const marked = { ...ITEM, mark: 'review', mark_note: 'check licence' };
      const calls = install((url, init) =>
        url.pathname === '/api/v1/discoveries/1' ? { status: 200, body: marked }
        : url.pathname === '/api/v1/discoveries' && url.searchParams.get('mark') === 'review' ? { status: 200, body: { items: [marked], page: 1, limit: 100, total: 1 } }
        : init?.method === 'PUT' ? { status: 200, body: { discoveryId: 1, state: 'none', note: null, updatedAt: null, changed: true } }
        : undefined
      );
      render(<Home apiKey="k" onCaption={() => undefined} />);
      expect(await screen.findByText(/Marked for review: check licence/)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Marked for review, 1' })).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Clear mark' }));
      await waitFor(() => expect(calls.some((c) => c.init?.method === 'PUT')).toBe(true));
      expect(JSON.parse(String(calls.find((c) => c.init?.method === 'PUT')!.init!.body))).toEqual({ state: 'none' });
    });

    it('shows a refused key in words', async () => {
      install((url, init) => (init?.method === 'PUT' ? { status: 401, body: { error: 'Unauthorized' } } : undefined));
      render(<Home apiKey="bad" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      await userEvent.click(screen.getByRole('button', { name: 'Mark for review' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save mark' }));
      expect(await screen.findByText(/The admin key was refused/)).toBeInTheDocument();
    });
  });

  describe('what changed view', () => {
    const NOW = Math.floor(Date.now() / 1000);
    const CHANGE_PLATE = {
      ...PLATE,
      points: [
        [1, 0, 0, 9, 8, NOW - 3600], [2, 0, 1, 8.5, 8, NOW - 7200],
        [3, 0, 3, 2, 3, NOW - 3 * 86_400], [4, 0, 3, 2.2, 3, NOW - 4 * 86_400], [5, 0, 2, 5, 5, NOW - 5 * 86_400],
      ],
      count: 5, total: 5,
    };

    it('reads one plate from 8 days back and says what it compared', async () => {
      const calls = install((url) => (url.pathname === '/api/v1/discoveries/plate' && url.searchParams.get('limit') ? { status: 200, body: CHANGE_PLATE } : undefined));
      render(<Home apiKey="" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      await userEvent.click(screen.getByRole('button', { name: 'What changed' }));
      await screen.findByText(/2 in the last 24 hours against 3 in the 7 days before, compared per day/);
      const call = calls.filter((c) => c.url.pathname === '/api/v1/discoveries/plate' && c.url.searchParams.get('limit') === '5000').pop()!;
      const ageDays = (Date.now() - Date.parse(call.url.searchParams.get('since')!)) / 86_400_000;
      expect(ageDays).toBeGreaterThan(7.9);
      expect(ageDays).toBeLessThan(8.1);
      expect(screen.queryByRole('group', { name: 'Time window' })).not.toBeInTheDocument();
    });

    it('says there is no usual rate when nothing was scored before the last day', async () => {
      install((url) =>
        url.pathname === '/api/v1/discoveries/plate' && url.searchParams.get('limit')
          ? { status: 200, body: { ...CHANGE_PLATE, points: CHANGE_PLATE.points.slice(0, 2), count: 2, total: 2 } }
          : undefined
      );
      render(<Home apiKey="" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      await userEvent.click(screen.getByRole('button', { name: 'What changed' }));
      expect(await screen.findByText(/no usual rate to compare with/)).toBeInTheDocument();
    });

    it('names the row cap when the baseline is cut short', async () => {
      install((url) =>
        url.pathname === '/api/v1/discoveries/plate' && url.searchParams.get('limit')
          ? { status: 200, body: { ...CHANGE_PLATE, truncated: true, total: 8000 } }
          : undefined
      );
      render(<Home apiKey="" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      await userEvent.click(screen.getByRole('button', { name: 'What changed' }));
      expect(await screen.findByText(/hit its 5000 row cap \(8000 scored in 8 days\)/)).toBeInTheDocument();
    });
  });

  describe('brush to act', () => {
    // Default plate at width 900: x runs 52 to 882 for threat 0 to 10, y runs 592 to 30 for opportunity 0 to 10.
    const drag = (svg: Element, from: [number, number], to: [number, number]) => {
      fireEvent.pointerDown(svg, { clientX: from[0], clientY: from[1], pointerType: 'mouse', button: 0, pointerId: 1 });
      fireEvent.pointerMove(svg, { clientX: to[0], clientY: to[1], pointerType: 'mouse', pointerId: 1 });
      fireEvent.pointerUp(svg, { clientX: to[0], clientY: to[1], pointerType: 'mouse', pointerId: 1 });
    };
    // Box over threat 8 to 10, opportunity 6 to 8.75: contains only point 1 (9, 8).
    const BOX: [[number, number], [number, number]] = [[716, 255], [882, 100]];

    it('selects the marks inside the box and describes them', async () => {
      install();
      render(<Home apiKey="k" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), BOX[0], BOX[1]);
      const panel = await screen.findByRole('region', { name: 'Selected area' });
      expect(panel).toHaveTextContent(/1 discovery/);
      expect(within(panel).getByText(/1 github\. 1 critical\. Threat 9\.0 to 9\.0\./)).toBeInTheDocument();
    });

    it('archives the brushed ids only after a second confirmation, then reports the result', async () => {
      const calls = install((url, init) =>
        url.pathname === '/api/v1/admin/discoveries/archive' && init?.method === 'POST'
          ? { status: 200, body: { archived: [1], alreadyArchived: [], notFound: [] } }
          : undefined
      );
      render(<Home apiKey="k" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), BOX[0], BOX[1]);
      await userEvent.click(await screen.findByRole('button', { name: 'Archive 1' }));
      expect(calls.some((c) => c.init?.method === 'POST')).toBe(false);
      expect(screen.getByText(/Archiving is one-way/)).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Archive 1 for good' }));
      await waitFor(() => expect(calls.some((c) => c.init?.method === 'POST')).toBe(true));
      const post = calls.find((c) => c.init?.method === 'POST')!;
      expect(JSON.parse(String(post.init!.body))).toEqual({ ids: [1] });
      expect((post.init!.headers as Record<string, string>)['x-api-key']).toBe('k');
      expect(await screen.findByText('Archived 1.')).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Selected area' })).not.toBeInTheDocument();
    });

    it('keeps Archive unavailable without the key and says why', async () => {
      install();
      render(<Home apiKey="" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), BOX[0], BOX[1]);
      const panel = await screen.findByRole('region', { name: 'Selected area' });
      expect(within(panel).getByRole('button', { name: 'Archive 1' })).toBeDisabled();
      expect(within(panel).getByText(/Archiving needs the admin key/)).toBeInTheDocument();
    });

    it('refuses more than 200 at once and says how many are selected', async () => {
      const many = Array.from({ length: 201 }, (_, i) => [1000 + i, 0, 3, 2, 2, 1]);
      install((url) =>
        url.pathname === '/api/v1/discoveries/plate' ? { status: 200, body: { ...PLATE, points: many, count: 201, total: 201 } } : undefined
      );
      render(<Home apiKey="k" onCaption={() => undefined} />);
      // 201 plotted points is the heaviest render in this file; give it room on a busy shared runner.
      await screen.findByRole('link', { name: 'Critical thing' }, { timeout: 5000 });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), [52, 592], [882, 30]);
      const panel = await screen.findByRole('region', { name: 'Selected area' }, { timeout: 5000 });
      expect(within(panel).getByRole('button', { name: 'Archive 201' })).toBeDisabled();
      expect(within(panel).getByText(/up to 200 discoveries and 201 are selected/)).toBeInTheDocument();
    }, 15_000);

    it('shows the server refusal in words and keeps the selection', async () => {
      install((url, init) => (init?.method === 'POST' ? { status: 401, body: { error: 'Unauthorized' } } : undefined));
      render(<Home apiKey="bad" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), BOX[0], BOX[1]);
      await userEvent.click(await screen.findByRole('button', { name: 'Archive 1' }));
      await userEvent.click(screen.getByRole('button', { name: 'Archive 1 for good' }));
      expect(await screen.findByText(/The admin key was refused/)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Selected area' })).toBeInTheDocument();
    });

    it('clears with Escape, and says so when the box holds nothing', async () => {
      install();
      render(<Home apiKey="k" onCaption={() => undefined} />);
      await screen.findByRole('link', { name: 'Critical thing' });
      drag(screen.getByRole('img', { name: /scored discoveries/ }), [52, 592], [100, 560]);
      expect(await screen.findByText(/Nothing inside that box/)).toBeInTheDocument();
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByText(/Nothing inside that box/)).not.toBeInTheDocument());
    });
  });
});
