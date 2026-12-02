import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';

function mockEndpointAwareFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const path = String(url);
      let body: unknown = {};
      if (path.includes('/api/v1/stats')) {
        body = {
          totalDiscoveries: 0,
          criticalDiscoveries: 0,
          highPriorityDiscoveries: 0,
          deepAnalyses: 0,
          proposals: 0,
          lastDiscoveryAt: null,
          activeJobs: 0,
        };
      } else if (path.includes('/api/v1/sources')) {
        body = [];
      } else if (path.includes('/api/v1/discoveries')) {
        body = { items: [], total: 0 };
      } else if (path.includes('/api/v1/admin/config')) {
        body = [];
      } else if (path.includes('/health')) {
        body = { status: 'ok' };
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(body),
      });
    })
  );
}

describe('App (hash routing)', () => {
  beforeEach(() => {
    window.location.hash = '';
    mockEndpointAwareFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.location.hash = '';
  });

  it('defaults to the Overview view with no hash set', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Overview' })).toHaveClass('active');
    });
  });

  it('honors a deep-linked hash on first render', async () => {
    window.location.hash = '#intelligence';
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Intelligence' })).toHaveClass('active');
    });
  });

  it('switches views when a sidebar item is clicked, updating the hash', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Configuration' }));

    await waitFor(() => {
      expect(window.location.hash).toBe('#config');
      expect(screen.getByRole('button', { name: 'Configuration' })).toHaveClass('active');
    });
  });

  it('falls back to Overview for an unrecognized hash', async () => {
    window.location.hash = '#not-a-real-view';
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Overview' })).toHaveClass('active');
    });
  });
});
