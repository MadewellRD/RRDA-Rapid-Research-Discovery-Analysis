import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import App from '../App';

type Job = { id: string; source: string; status: string; startedAt: string };

function json(body: unknown) {
  return Promise.resolve({ ok: true, status: 200, statusText: 'OK', json: () => Promise.resolve(body) });
}

function stubApi(state: { jobs: Job[] }, scanners: unknown[]) {
  const fetchMock = vi.fn((url: string) => {
    const path = String(url);
    if (path.includes('/api/v1/jobs')) return json(state.jobs);
    if (path.includes('/api/v1/scanners')) return json({ scanners });
    if (path.includes('/api/v1/sources')) return json([]);
    if (path.includes('/api/v1/stats')) {
      return json({ totalDiscoveries: 0, criticalDiscoveries: 0, highPriorityDiscoveries: 0, deepAnalyses: 0, proposals: 0, lastDiscoveryAt: null, activeJobs: 0 });
    }
    return json({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const scanner = (id: string, name: string, enabled = true) => ({
  id, name, kind: id, type: 'api', enabled, schedule: '0 * * * *', builtIn: false,
  lastRunAt: null, lastRunStatus: null, health: null, createdAt: '', updatedAt: '',
});

const jobCalls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.filter(([u]) => String(u).includes('/api/v1/jobs')).length;

describe('Operations view (G-16)', () => {
  beforeEach(() => {
    window.location.hash = '#operations';
    sessionStorage.setItem('rrda_api_key', 'k');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    sessionStorage.clear();
    window.location.hash = '';
  });

  it('builds the trigger buttons from the configured scanners, including operator-defined ones', async () => {
    stubApi({ jobs: [] }, [scanner('github', 'GitHub'), scanner('my-feed', 'My feed')]);
    render(<App />);
    expect(await screen.findByRole('button', { name: /My feed/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /GitHub/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^arxiv$/ })).not.toBeInTheDocument();
  });

  it('polls the job list while a job is running and stops when none is', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const state = { jobs: [{ id: 'a-1', source: 'github', status: 'running', startedAt: '2026-12-23T00:00:00Z' }] };
    const fetchMock = stubApi(state, [scanner('github', 'GitHub')]);
    render(<App />);
    await screen.findByText('running');

    const before = jobCalls(fetchMock);
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(jobCalls(fetchMock)).toBeGreaterThan(before);

    state.jobs = [{ ...state.jobs[0], status: 'completed' }];
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    await waitFor(() => expect(screen.getByText('completed')).toBeInTheDocument());

    const settled = jobCalls(fetchMock);
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(jobCalls(fetchMock)).toBe(settled);
  });
});
