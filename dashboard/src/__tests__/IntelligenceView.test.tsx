import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IntelligenceView } from '../App';

const SAMPLE_RESPONSE = {
  items: [
    {
      id: 1,
      source: 'github',
      title: 'rrda-scanner: new discovery engine',
      description: 'A scanner rewrite.',
      url: 'https://github.com/example/rrda-scanner',
      discovered_at: '2026-11-01T00:00:00.000Z',
      intelligence_level: 'critical',
      threat_score: 7.2,
      opportunity_score: 8.1,
    },
  ],
  total: 1,
};

describe('IntelligenceView (intelligence feed)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(SAMPLE_RESPONSE),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fetches discoveries and renders the feed', async () => {
    render(<IntelligenceView apiKey="" />);

    await waitFor(() => {
      expect(screen.getByText('rrda-scanner: new discovery engine')).toBeInTheDocument();
    });

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/discoveries?'),
      expect.any(Object)
    );
    expect(screen.getByText('critical')).toBeInTheDocument();
    expect(screen.getByText('github', { selector: '.badge.source' })).toBeInTheDocument();
    expect(screen.getByText('1 discoveries')).toBeInTheDocument();
  });

  it('surfaces a fetch failure as an error banner instead of crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({}),
      })
    );

    render(<IntelligenceView apiKey="" />);

    await waitFor(() => {
      expect(screen.getByText(/500 Internal Server Error/)).toBeInTheDocument();
    });
  });
});

describe('IntelligenceView source filter (G-14)', () => {
  const FAMILIES = {
    families: [
      { family: 'github', count: 5, sources: [{ source: 'github_trending', count: 3 }, { source: 'github_search', count: 2 }] },
      { family: 'arxiv', count: 4, sources: [{ source: 'arxiv_category', count: 4 }] },
    ],
  };
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url);
      const body = url.includes('/discoveries/sources') ? FAMILIES : SAMPLE_RESPONSE;
      return { ok: true, status: 200, statusText: 'OK', json: async () => body } as Response;
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers the sources that hold rows, grouped by family, and never a fixed list', async () => {
    render(<IntelligenceView apiKey="" />);
    const select = await screen.findByRole('combobox', { name: 'Source' });
    await waitFor(() => expect(screen.getByRole('option', { name: 'All github' })).toBeInTheDocument());
    const names = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(names).toEqual(['All sources', 'All github', 'github_trending (3)', 'github_search (2)', 'arxiv_category (4)']);
    expect(names.some((n) => /reddit|hackernews/.test(n ?? ''))).toBe(false);
  });

  it('filters by the family name so GitHub matches both kinds', async () => {
    render(<IntelligenceView apiKey="" />);
    await waitFor(() => expect(screen.getByRole('option', { name: 'All github' })).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Source' }), 'github');
    await waitFor(() => expect(calls.some((c) => c.includes('/api/v1/discoveries?') && c.includes('source=github') && !c.includes('source=github_'))).toBe(true));
  });

  it('keeps working when the server cannot list its sources', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (
      url.includes('/discoveries/sources')
        ? ({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({}) } as Response)
        : ({ ok: true, status: 200, statusText: 'OK', json: async () => SAMPLE_RESPONSE } as Response)
    )));
    render(<IntelligenceView apiKey="" />);
    await screen.findByText('rrda-scanner: new discovery engine');
    const select = screen.getByRole('combobox', { name: 'Source' });
    expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['All sources']);
  });
});
