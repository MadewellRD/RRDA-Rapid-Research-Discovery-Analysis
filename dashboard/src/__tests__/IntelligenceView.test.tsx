import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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
