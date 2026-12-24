import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scanners } from '../../console/screens/Scanners';
import { ScannerDetail, ScannerSummary, TestResult } from '../../scanners/api';
import { KINDS, SCANNERS } from '../fixtures/scannerKinds';

type Call = { method: string; path: string; body?: unknown; key: string | null };

const PASS: TestResult = { scannerId: 'hackernews', health: { healthy: true, checkedAt: new Date().toISOString(), latencyMs: 90 }, sample: [{ source: 'hackernews', url: 'https://example.test/a', title: 'A found item' }], totalFound: 12, durationMs: 640 };

function install(over: { testResult?: TestResult; failUpdate?: { status: number; body: unknown }; scanners?: ScannerSummary[] } = {}) {
  const calls: Call[] = [];
  let scanners = (over.scanners ?? SCANNERS).map((s) => ({ ...s }));
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const key = ((init.headers ?? {}) as Record<string, string>)['x-api-key'] ?? null;
    calls.push({ method, path: url.pathname, body, key });
    const respond = (status: number, payload: unknown) => ({
      ok: status < 300, status, statusText: String(status),
      json: async () => { if (status === 204) throw new Error('empty'); return payload; },
    }) as Response;
    if (key !== 'good') return respond(401, { error: 'Unauthorized' });
    const idMatch = url.pathname.match(/^\/api\/v1\/scanners\/([^/]+)(\/test)?$/);
    if (url.pathname === '/api/v1/scanners' && method === 'GET') return respond(200, { scanners });
    if (url.pathname === '/api/v1/scanners/kinds') return respond(200, { kinds: KINDS });
    if (url.pathname === '/api/v1/scanners/test') return respond(200, over.testResult ?? PASS);
    if (url.pathname === '/api/v1/scanners' && method === 'POST') {
      const created: ScannerSummary = { ...SCANNERS[1], id: body.id, name: body.name, kind: body.kind, schedule: body.schedule, enabled: body.enabled };
      scanners = [...scanners, created];
      return respond(201, { ...created, config: body.config, lastRunError: null });
    }
    if (idMatch && idMatch[2] === '/test') return respond(200, over.testResult ?? PASS);
    if (idMatch && method === 'GET') {
      const s = scanners.find((x) => x.id === idMatch[1])!;
      return respond(200, { ...s, config: { frontPageMinScore: 100, keywords: [] }, lastRunError: 'HTTP 429 from the source' } satisfies ScannerDetail);
    }
    if (idMatch && method === 'PUT') {
      if (over.failUpdate) return respond(over.failUpdate.status, over.failUpdate.body);
      scanners = scanners.map((s) => (s.id === idMatch[1] ? { ...s, ...(body.enabled !== undefined ? { enabled: body.enabled } : {}), ...(body.schedule ? { schedule: body.schedule } : {}) } : s));
      return respond(200, { ...scanners.find((s) => s.id === idMatch[1])!, config: {}, lastRunError: null });
    }
    if (idMatch && method === 'DELETE') { scanners = scanners.filter((s) => s.id !== idMatch[1]); return respond(204, null); }
    return respond(404, { error: 'not found' });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const rowOf = async (id: string) => await screen.findByTestId(`scanner-${id}`);

describe('Scanners', () => {
  it('asks for the admin key and makes no request without it', () => {
    const calls = install();
    render(<Scanners apiKey="" onCaption={() => undefined} />);
    expect(screen.getByText(/behind the admin key/)).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('says the key was refused on a 401', async () => {
    install();
    render(<Scanners apiKey="bad" onCaption={() => undefined} />);
    expect(await screen.findByText('The admin key was refused. Set the right key and try again.')).toBeInTheDocument();
  });

  it('describes each scanner in words and puts the summary in the caption', async () => {
    install();
    const caption = vi.fn();
    render(<Scanners apiKey="good" onCaption={caption} />);
    const hn = await rowOf('hackernews');
    expect(within(hn).getByText('Enabled')).toBeInTheDocument();
    expect(within(hn).getByText(/Healthy, checked .*, 120 ms\./)).toBeInTheDocument();
    expect(within(hn).getByText(/Its last run succeeded/)).toBeInTheDocument();
    expect(within(hn).getByText(/Runs hourly\./)).toBeInTheDocument();
    expect(within(hn).getByText('A built-in scanner cannot be deleted. Disable it instead.')).toBeInTheDocument();
    expect(within(hn).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    const blog = await rowOf('eng-blog');
    expect(within(blog).getByText('Health has not been checked yet.')).toBeInTheDocument();
    expect(within(blog).getByText('It has not run yet.')).toBeInTheDocument();
    expect(within(blog).getByText(/every 6 hours/)).toBeInTheDocument();
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith('2 of 2 scanners are enabled.'));
  });

  it('disables a scanner through PUT and reflects it from the next read', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const blog = await rowOf('eng-blog');
    await userEvent.click(within(blog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(within(blog).getByText('Disabled. The scheduler skips it.')).toBeInTheDocument());
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/api/v1/scanners/eng-blog');
    expect(put.body).toEqual({ enabled: false });
    expect(put.key).toBe('good');
    expect(within(blog).getByRole('button', { name: 'Enable' })).toBeInTheDocument();
    expect(within(blog).getByText(/stops it within 60 seconds/)).toBeInTheDocument();
  });

  it('changes a schedule with presets and sends only the schedule', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const blog = await rowOf('eng-blog');
    await userEvent.click(within(blog).getByRole('button', { name: 'Change schedule' }));
    expect(within(blog).getByRole('button', { name: 'Save schedule' })).toBeDisabled();
    await userEvent.selectOptions(within(blog).getByLabelText('Schedule preset'), '*/15 * * * *');
    await userEvent.click(within(blog).getByRole('button', { name: 'Save schedule' }));
    await waitFor(() => expect(within(blog).getByText(/Runs every 15 minutes\./)).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ schedule: '*/15 * * * *' });
  });

  it('shows the API reason on a refused change, line by line', async () => {
    install({ failUpdate: { status: 400, body: { error: 'Invalid scanner', details: [{ path: ['schedule'], message: 'not a valid cron expression' }] } } });
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const blog = await rowOf('eng-blog');
    await userEvent.click(within(blog).getByRole('button', { name: 'Disable' }));
    expect(await within(blog).findByText('Invalid scanner')).toBeInTheDocument();
    expect(within(blog).getByText('schedule: not a valid cron expression')).toBeInTheDocument();
  });

  it('runs a dry test and shows what it found without implying anything was stored', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const hn = await rowOf('hackernews');
    await userEvent.click(within(hn).getByRole('button', { name: 'Test now' }));
    expect(await within(hn).findByText('Test passed. 12 found in 640 ms.')).toBeInTheDocument();
    expect(within(hn).getByRole('link', { name: 'A found item' })).toHaveAttribute('href', 'https://example.test/a');
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/v1/scanners/hackernews/test')).toBe(true);
  });

  it('reports a test that hit a scan error as failed', async () => {
    install({ testResult: { ...PASS, sample: [], totalFound: 0, error: 'HTTP 403 from the source' } });
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const hn = await rowOf('hackernews');
    await userEvent.click(within(hn).getByRole('button', { name: 'Test now' }));
    expect(await within(hn).findByText(/Test failed/)).toBeInTheDocument();
    expect(within(hn).getByText('Scan error: HTTP 403 from the source')).toBeInTheDocument();
  });

  it('edits configuration with the schema form and saves it', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const hn = await rowOf('hackernews');
    await userEvent.click(within(hn).getByRole('button', { name: 'Edit configuration' }));
    expect(await within(hn).findByText('Last error: HTTP 429 from the source')).toBeInTheDocument();
    const score = within(hn).getByLabelText(/Front Page Min Score/) as HTMLInputElement;
    expect(score.value).toBe('100');
    await userEvent.clear(score);
    await userEvent.type(score, '250');
    await userEvent.click(within(hn).getByRole('button', { name: 'Save configuration' }));
    await waitFor(() => expect(within(hn).getByText(/Configuration saved/)).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ config: { frontPageMinScore: 250, keywords: [] } });
  });

  it('deletes a custom scanner only after a second step, and says what stays', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    const blog = await rowOf('eng-blog');
    await userEvent.click(within(blog).getByRole('button', { name: 'Delete' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(within(blog).getByText(/Discoveries it already stored stay/)).toBeInTheDocument();
    await userEvent.click(within(blog).getByRole('button', { name: 'Delete Engineering blog for good' }));
    await waitFor(() => expect(screen.queryByTestId('scanner-eng-blog')).not.toBeInTheDocument());
    expect(calls.find((c) => c.method === 'DELETE')!.path).toBe('/api/v1/scanners/eng-blog');
  });

  it('requires a passing test of the current configuration before a new scanner can be saved', async () => {
    const calls = install();
    render(<Scanners apiKey="good" onCaption={() => undefined} />);
    await rowOf('hackernews');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add a scanner' })).toBeEnabled());
    await userEvent.click(screen.getByRole('button', { name: 'Add a scanner' }));
    const form = screen.getByRole('region', { name: 'Add a scanner' });
    await userEvent.type(within(form).getByLabelText('ID'), 'Bad Id');
    expect(within(form).getByText(/Lowercase letters/)).toBeInTheDocument();
    await userEvent.clear(within(form).getByLabelText('ID'));
    await userEvent.type(within(form).getByLabelText('ID'), 'acme-releases');
    await userEvent.type(within(form).getByLabelText('Name'), 'Acme releases');
    expect(within(form).getByRole('button', { name: 'Save scanner' })).toBeDisabled();
    expect(within(form).getByText(/Saving needs a passing test/)).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('button', { name: 'Test' }));
    expect(await within(form).findByText('Test passed. 12 found in 640 ms.')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Save scanner' })).toBeEnabled();
    // Changing the type invalidates the test.
    await userEvent.selectOptions(within(form).getByLabelText('Type'), 'hackernews');
    expect(within(form).getByRole('button', { name: 'Save scanner' })).toBeDisabled();
    await userEvent.click(within(form).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(within(form).getByRole('button', { name: 'Save scanner' })).toBeEnabled());
    await userEvent.click(within(form).getByRole('button', { name: 'Save scanner' }));
    await waitFor(() => expect(screen.getByText('Scanner Acme releases created.')).toBeInTheDocument());
    const post = calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/scanners')[0];
    expect(post.body).toMatchObject({ id: 'acme-releases', kind: 'hackernews', name: 'Acme releases', schedule: '0 * * * *', enabled: true });
    expect(await rowOf('acme-releases')).toBeInTheDocument();
  });
});
