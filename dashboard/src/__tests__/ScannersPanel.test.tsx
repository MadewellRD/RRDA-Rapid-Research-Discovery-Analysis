import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigurationView } from '../App';
import { ScannersPanel } from '../scanners/ScannersPanel';
import { KINDS, SCANNERS } from './fixtures/scannerKinds';

type Call = { method: string; path: string; body?: unknown; headers: Record<string, string> };

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: () => Promise.resolve(body),
  };
}

/** Routes fetch calls by "METHOD path" to handlers; records every call. */
function mockApi(routes: Record<string, (body: unknown) => [number, unknown]>) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body as string) : undefined;
    calls.push({ method, path, body, headers: (init.headers ?? {}) as Record<string, string> });
    const handler = routes[`${method} ${path}`];
    if (!handler) return jsonResponse(404, { error: `no route ${method} ${path}` });
    const [status, payload] = handler(body);
    return status === 204 ? { ok: true, status: 204, statusText: 'No Content', json: () => Promise.reject(new Error('empty')) } : jsonResponse(status, payload);
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const baseRoutes = () => ({
  'GET /api/v1/scanners': () => [200, { scanners: SCANNERS }] as [number, unknown],
  'GET /api/v1/scanners/kinds': () => [200, { kinds: KINDS }] as [number, unknown],
});

const sampleResult = {
  scannerId: null,
  health: { healthy: true, checkedAt: '2026-12-19T07:00:00.000Z', latencyMs: 80, message: 'rss2 feed, 3 entries' },
  sample: [{ source: 'rss:new-feed', url: 'https://blog.example.com/a', title: 'First post' }],
  totalFound: 3,
  durationMs: 95,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Scanners tab (UPG-04)', () => {
  it('is a tab in dashboard settings and lists scanners with type, status, schedule, last run and health', async () => {
    const calls = mockApi({ 'GET /api/v1/admin/config': () => [200, []], ...baseRoutes() });
    const user = userEvent.setup();
    render(<ConfigurationView apiKey="k" setApiKey={() => {}} clearApiKey={() => {}} />);
    await user.click(screen.getByRole('tab', { name: /scanners/i }));

    const hn = await screen.findByTestId('scanner-hackernews');
    expect(within(hn).getByText('Hacker News')).toBeInTheDocument();
    expect(within(hn).getByText('built-in')).toBeInTheDocument();
    expect(within(hn).getByLabelText('Enabled Hacker News')).toBeChecked();
    expect(within(hn).getByLabelText('Cron schedule')).toHaveValue('0 * * * *');
    expect(within(hn).getByText('success')).toBeInTheDocument();
    expect(within(hn).getByRole('img', { name: /^Healthy/ })).toBeInTheDocument();

    const blog = screen.getByTestId('scanner-eng-blog');
    expect(within(blog).getByText('Never')).toBeInTheDocument();
    expect(within(blog).getByRole('img', { name: 'Health not checked yet' })).toBeInTheDocument();

    expect(calls.filter((c) => c.path.startsWith('/api/v1/scanners')).every((c) => c.headers['x-api-key'] === 'k')).toBe(true);
  });

  it('built-ins offer Disable instead of Delete; custom scanners delete only after confirmation', async () => {
    const calls = mockApi({ ...baseRoutes(), 'DELETE /api/v1/scanners/eng-blog': () => [204, null] });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const hn = await screen.findByTestId('scanner-hackernews');
    expect(within(hn).queryByRole('button', { name: /delete/i })).toBeNull();
    expect(within(hn).getByRole('button', { name: /disable/i })).toBeInTheDocument();

    const blog = screen.getByTestId('scanner-eng-blog');
    await user.click(within(blog).getByRole('button', { name: /delete/i }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(blog).getByRole('button', { name: 'Cancel' }));
    expect(within(blog).queryByRole('button', { name: 'Confirm delete' })).toBeNull();

    await user.click(within(blog).getByRole('button', { name: /delete/i }));
    await user.click(within(blog).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(screen.queryByTestId('scanner-eng-blog')).toBeNull());
    expect(calls.filter((c) => c.method === 'DELETE').map((c) => c.path)).toEqual(['/api/v1/scanners/eng-blog']);
  });

  it('disabling a built-in and toggling enabled send PUT {enabled}', async () => {
    const calls = mockApi({
      ...baseRoutes(),
      'PUT /api/v1/scanners/hackernews': (body) => [200, { ...SCANNERS[0], ...(body as object) }],
      'PUT /api/v1/scanners/eng-blog': (body) => [200, { ...SCANNERS[1], ...(body as object) }],
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const hn = await screen.findByTestId('scanner-hackernews');
    await user.click(within(hn).getByRole('button', { name: /disable/i }));
    await waitFor(() => expect(within(hn).getByLabelText('Enabled Hacker News')).not.toBeChecked());
    await user.click(within(screen.getByTestId('scanner-eng-blog')).getByLabelText('Enabled Engineering blog'));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(2));
    expect(calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body])).toEqual([
      ['/api/v1/scanners/hackernews', { enabled: false }],
      ['/api/v1/scanners/eng-blog', { enabled: false }],
    ]);
  });

  it('edits a schedule inline via a preset and saves it', async () => {
    const calls = mockApi({ ...baseRoutes(), 'PUT /api/v1/scanners/eng-blog': (body) => [200, { ...SCANNERS[1], ...(body as object) }] });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const blog = await screen.findByTestId('scanner-eng-blog');
    expect(within(blog).queryByRole('button', { name: 'Save' })).toBeNull();
    await user.selectOptions(within(blog).getByLabelText('Schedule preset'), '*/15 * * * *');
    await user.click(within(blog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(blog).getByText('Schedule saved.')).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ schedule: '*/15 * * * *' });
  });

  it('Test runs a dry run of a saved scanner and shows sample results', async () => {
    mockApi({ ...baseRoutes(), 'POST /api/v1/scanners/eng-blog/test': () => [200, { ...sampleResult, scannerId: 'eng-blog' }] });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const blog = await screen.findByTestId('scanner-eng-blog');
    await user.click(within(blog).getByRole('button', { name: /test/i }));
    const result = await within(blog).findByTestId('test-result');
    expect(within(result).getByText('Test passed')).toBeInTheDocument();
    expect(within(result).getByText('3 found in 95 ms')).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'First post' })).toHaveAttribute('href', 'https://blog.example.com/a');
  });

  it('edits config through the kind form and saves it with PUT {config}', async () => {
    const calls = mockApi({
      ...baseRoutes(),
      'GET /api/v1/scanners/eng-blog': () => [200, { ...SCANNERS[1], config: { feedUrl: 'https://blog.example.com/feed.xml', maxItems: 20 }, lastRunError: null }],
      'PUT /api/v1/scanners/eng-blog': (body) => [200, { ...SCANNERS[1], ...(body as object) }],
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const blog = await screen.findByTestId('scanner-eng-blog');
    await user.click(within(blog).getByRole('button', { name: /edit config/i }));
    const maxItems = await within(blog).findByLabelText(/Max Items/);
    expect(within(blog).getByLabelText(/Feed Url/)).toHaveValue('https://blog.example.com/feed.xml');
    await user.clear(maxItems);
    await user.type(maxItems, '5');
    await user.type(within(blog).getByLabelText(/Title Filter/), 'agent');
    await user.click(within(blog).getByRole('button', { name: /save configuration/i }));
    await waitFor(() => expect(within(blog).getByText('Configuration saved.')).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      config: { feedUrl: 'https://blog.example.com/feed.xml', maxItems: 5, titleFilter: 'agent' },
    });
  });
});

describe('Add scanner (UPG-04)', () => {
  it('requires a passing test of the current config before save, then creates the scanner', async () => {
    const calls = mockApi({
      ...baseRoutes(),
      'POST /api/v1/scanners/test': () => [200, sampleResult],
      'POST /api/v1/scanners': (body) => {
        const b = body as { id: string; name: string; kind: string; schedule: string; enabled: boolean };
        return [201, { ...SCANNERS[1], id: b.id, name: b.name, kind: b.kind, schedule: b.schedule, enabled: b.enabled, config: {}, lastRunError: null }];
      },
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    await screen.findByTestId('scanner-hackernews');
    await user.click(screen.getByRole('button', { name: /add scanner/i }));
    const form = screen.getByLabelText('Add scanner');

    await user.selectOptions(within(form).getByLabelText('Type'), 'rss');
    await user.type(within(form).getByLabelText(/^ID/), 'new-feed');
    await user.type(within(form).getByLabelText('Name'), 'New feed');
    await user.type(within(form).getByLabelText(/Feed Url/), 'https://blog.example.com/feed.xml');
    const save = within(form).getByRole('button', { name: /save scanner/i });
    expect(save).toBeDisabled();

    await user.click(within(form).getByRole('button', { name: /^test$/i }));
    await within(form).findByText('Test passed');
    expect(save).toBeEnabled();
    expect(calls.find((c) => c.path === '/api/v1/scanners/test')?.body).toEqual({
      kind: 'rss',
      config: { feedUrl: 'https://blog.example.com/feed.xml' },
    });

    // Changing config invalidates the test.
    await user.type(within(form).getByLabelText(/Title Filter/), 'x');
    expect(save).toBeDisabled();
    expect(within(form).getByText(/Test again before saving/)).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: /^test$/i }));
    await waitFor(() => expect(save).toBeEnabled());

    await user.click(save);
    await screen.findByTestId('scanner-new-feed');
    expect(calls.find((c) => c.method === 'POST' && c.path === '/api/v1/scanners')?.body).toEqual({
      id: 'new-feed',
      kind: 'rss',
      name: 'New feed',
      enabled: true,
      schedule: '0 * * * *',
      config: { feedUrl: 'https://blog.example.com/feed.xml', titleFilter: 'x' },
    });
    expect(screen.getByText('Scanner New feed created.')).toBeInTheDocument();
  });

  it('keeps save disabled after a failing test and shows validation details from the API', async () => {
    mockApi({
      ...baseRoutes(),
      'POST /api/v1/scanners/test': (body) =>
        (body as { config: { feedUrl?: string } }).config.feedUrl
          ? [200, { ...sampleResult, health: { healthy: false, checkedAt: 'x', message: 'HTTP 404 from blog.example.com' }, sample: [], totalFound: 0 }]
          : [400, { error: 'Invalid config', details: [{ path: ['feedUrl'], message: 'Required' }] }],
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    await screen.findByTestId('scanner-hackernews');
    await user.click(screen.getByRole('button', { name: /add scanner/i }));
    const form = screen.getByLabelText('Add scanner');
    await user.selectOptions(within(form).getByLabelText('Type'), 'rss');
    await user.type(within(form).getByLabelText(/^ID/), 'bad-feed');
    await user.type(within(form).getByLabelText('Name'), 'Bad');

    await user.click(within(form).getByRole('button', { name: /^test$/i }));
    const alert = await within(form).findByRole('alert');
    expect(alert).toHaveTextContent('Invalid config');
    expect(alert).toHaveTextContent('feedUrl: Required');

    await user.type(within(form).getByLabelText(/Feed Url/), 'https://blog.example.com/missing.xml');
    await user.click(within(form).getByRole('button', { name: /^test$/i }));
    await within(form).findByText('Test failed');
    expect(within(form).getByText('HTTP 404 from blog.example.com')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: /save scanner/i })).toBeDisabled();
  });

  it('treats a healthy probe with a failed scan (TestResult.error) as a failing test', async () => {
    mockApi({
      ...baseRoutes(),
      'POST /api/v1/scanners/test': () => [200, { ...sampleResult, sample: [], totalFound: 0, error: 'Scan exceeded SCANNER_TEST_TIMEOUT_MS (60000 ms)' }],
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    await screen.findByTestId('scanner-hackernews');
    await user.click(screen.getByRole('button', { name: /add scanner/i }));
    const form = screen.getByLabelText('Add scanner');
    await user.selectOptions(within(form).getByLabelText('Type'), 'rss');
    await user.type(within(form).getByLabelText(/^ID/), 'slow-feed');
    await user.type(within(form).getByLabelText('Name'), 'Slow');
    await user.type(within(form).getByLabelText(/Feed Url/), 'https://slow.example.com/feed.xml');
    await user.click(within(form).getByRole('button', { name: /^test$/i }));
    await within(form).findByText('Test failed');
    expect(within(form).getByText(/Scan error: Scan exceeded/)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: /save scanner/i })).toBeDisabled();
  });

  it('shows the 422 reason when a stored scanner no longer validates', async () => {
    mockApi({
      ...baseRoutes(),
      'POST /api/v1/scanners/eng-blog/test': () => [422, { error: 'Stored config no longer validates', details: [{ path: ['feedUrl'], message: 'Invalid URL' }] }],
    });
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    const blog = await screen.findByTestId('scanner-eng-blog');
    await user.click(within(blog).getByRole('button', { name: /test/i }));
    const alert = await within(blog).findByRole('alert');
    expect(alert).toHaveTextContent('Stored config no longer validates');
    expect(alert).toHaveTextContent('feedUrl: Invalid URL');
  });

  it('rejects malformed and duplicate ids client-side', async () => {
    mockApi(baseRoutes());
    const user = userEvent.setup();
    render(<ScannersPanel apiKey="k" />);
    await screen.findByTestId('scanner-hackernews');
    await user.click(screen.getByRole('button', { name: /add scanner/i }));
    const form = screen.getByLabelText('Add scanner');
    await user.type(within(form).getByLabelText(/^ID/), 'Bad_ID');
    expect(within(form).getByText(/Lowercase letters/)).toBeInTheDocument();
    await user.clear(within(form).getByLabelText(/^ID/));
    await user.type(within(form).getByLabelText(/^ID/), 'eng-blog');
    expect(within(form).getByText('Already in use')).toBeInTheDocument();
  });
});
