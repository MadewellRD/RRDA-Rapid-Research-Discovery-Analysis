import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Search } from '../../console/screens/Search';
import { isFiltered, resultsSentence, searchQuery } from '../../console/search/logic';

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const row = (id: number, over: Record<string, unknown> = {}) => ({
  id, source: 'github_trending', url: `https://example.test/${id}`, title: `Repo ${id}`, description: `About ${id}`, discovered_at: ago(id), intelligence_level: 'HIGH',
  threat_score: '7.5', opportunity_score: '6.0', status: 'analyzed', reasoning: 'It ships what we plan.', recommended_action: 'Watch the next release.', mark: null, ...over,
});

type Opts = { total?: number; items?: (q: URLSearchParams) => unknown[]; families?: unknown; failList?: boolean };
function install(o: Opts = {}) {
  const calls: Array<{ method: string; path: string; q: URLSearchParams }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ method: (init.method ?? 'GET').toUpperCase(), path: url.pathname, q: url.searchParams });
    const respond = (status: number, body: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => body }) as Response;
    if (url.pathname === '/api/v1/discoveries/sources') {
      return respond(200, o.families ?? { families: [{ family: 'github', count: 9, sources: [{ source: 'github_search', count: 4 }, { source: 'github_trending', count: 5 }] }, { family: 'hackernews', count: 3, sources: [{ source: 'hackernews_show', count: 3 }] }] });
    }
    if (url.pathname === '/api/v1/discoveries') {
      if (o.failList) return respond(500, { error: 'db down' });
      const items = o.items ? o.items(url.searchParams) : [row(1), row(2)];
      return respond(200, { items, page: Number(url.searchParams.get('page')), limit: 25, total: o.total ?? items.length });
    }
    const detail = url.pathname.match(/^\/api\/v1\/discoveries\/(\d+)$/);
    if (detail) return respond(200, row(Number(detail[1])));
    return respond(404, { error: 'not found' });
  }));
  return calls;
}
const lastList = (calls: ReturnType<typeof install>) => [...calls].reverse().find((c) => c.path === '/api/v1/discoveries')!;
afterEach(() => vi.unstubAllGlobals());

describe('Search', () => {
  it('opens on the newest discoveries with nothing filtered and says how many there are', async () => {
    const calls = install();
    const caption = vi.fn();
    render(<Search apiKey="" onCaption={caption} />);
    expect(await screen.findByText('Repo 1')).toBeInTheDocument();
    const q = lastList(calls).q;
    expect([q.get('sort'), q.get('dir'), q.get('page'), q.get('limit')]).toEqual(['discovered_at', 'desc', '1', '25']);
    expect(q.has('query') || q.has('level') || q.has('source')).toBe(false);
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith('2 discoveries stored.'));
  });

  it('sends the typed words after typing pauses, level and source family, and returns to page 1', async () => {
    const calls = install({ total: 80 });
    render(<Search apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Repo 1');
    await userEvent.click(screen.getByRole('button', { name: 'Older page' }));
    await waitFor(() => expect(lastList(calls).q.get('page')).toBe('2'));
    await userEvent.type(screen.getByLabelText('Words in the title or description'), 'mcp');
    await waitFor(() => expect(lastList(calls).q.get('query')).toBe('mcp'));
    expect(lastList(calls).q.get('page')).toBe('1');
    await userEvent.selectOptions(screen.getByLabelText('Level'), 'CRITICAL');
    await userEvent.selectOptions(screen.getByLabelText('Source'), 'github');
    await userEvent.selectOptions(screen.getByLabelText('Order'), 'threat');
    await waitFor(() => {
      const q = lastList(calls).q;
      expect([q.get('query'), q.get('level'), q.get('source'), q.get('sort'), q.get('dir'), q.get('page')]).toEqual(['mcp', 'CRITICAL', 'github', 'threat', 'desc', '1']);
    });
  });

  it('fills the source list from the server and offers a family and its sources', async () => {
    install();
    render(<Search apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Repo 1');
    const select = screen.getByLabelText('Source');
    await waitFor(() => expect(within(select).getByRole('option', { name: 'All github, 9' })).toBeInTheDocument());
    expect(within(select).getByRole('option', { name: 'github_search, 4' })).toBeInTheDocument();
    expect(within(select).getByRole('option', { name: 'hackernews, 3' })).toBeInTheDocument();
  });

  it('pages with Newer and Older and says where it is', async () => {
    const calls = install({ total: 60 });
    render(<Search apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Repo 1');
    expect(screen.getByText('1 to 25 of 60 discoveries stored.')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Newer page' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Older page' }));
    await waitFor(() => expect(lastList(calls).q.get('page')).toBe('2'));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
  });

  it('opens a result with the score reason and recommended action, and offers the admin key hint instead of dead controls', async () => {
    install();
    render(<Search apiKey="" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: /Repo 2/ }));
    expect(await screen.findByText(/It ships what we plan\./)).toBeInTheDocument();
    expect(screen.getByText(/Watch the next release\./)).toBeInTheDocument();
    expect(screen.getByText('Marking needs the admin key. Set it at the top right.')).toBeInTheDocument();
  });

  it('says what a row is: archived, marked, or not scored', async () => {
    install({ items: () => [row(1, { status: 'archived' }), row(2, { mark: 'review' }), row(3, { intelligence_level: null, threat_score: null })] });
    render(<Search apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Repo 1');
    expect(screen.getByText(/high, archived/)).toBeInTheDocument();
    expect(screen.getByText(/high, marked for review/)).toBeInTheDocument();
    expect(screen.getByText(/not scored/)).toBeInTheDocument();
  });

  it('says nothing matches when the filter is empty, and clears the filters', async () => {
    const calls = install({ items: (q) => (q.get('level') === 'NOISE' ? [] : [row(1)]) });
    render(<Search apiKey="" onCaption={() => undefined} />);
    await screen.findByText('Repo 1');
    await userEvent.selectOptions(screen.getByLabelText('Level'), 'NOISE');
    expect(await screen.findByText('Nothing matches. Loosen a filter.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByText('Repo 1')).toBeInTheDocument();
    expect(lastList(calls).q.has('level')).toBe(false);
  });

  it('quotes a failure and offers a retry', async () => {
    install({ failList: true });
    render(<Search apiKey="" onCaption={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Search could not load. The API answered: db down');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('search logic', () => {
  it('leaves blank filters out of the query', () => {
    expect(searchQuery({ text: '  ', level: '', source: '', sort: 'newest' }, 1)).toBe('sort=discovered_at&dir=desc&page=1&limit=25');
    expect(isFiltered({ text: ' ', level: '', source: '', sort: 'threat' })).toBe(false);
  });
  it('words the result count', () => {
    expect(resultsSentence(1, 1, 25, true)).toBe('1 discovery matches.');
    expect(resultsSentence(7, 1, 25, true)).toBe('7 discoveries match.');
    expect(resultsSentence(0, 1, 25, false)).toBe('No discoveries have been stored yet.');
    expect(resultsSentence(60, 3, 25, false)).toBe('51 to 60 of 60 discoveries stored.');
  });
});
