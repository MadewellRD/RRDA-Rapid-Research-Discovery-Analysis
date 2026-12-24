import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Settings } from '../../console/screens/Settings';
import { Setting } from '../../console/api/types';

const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

const setting = (over: Partial<Setting> & { key: string }): Setting => ({
  group: 'Deep analysis', label: over.key, description: `About ${over.key}.`, readBy: ['scheduler'], type: 'string', secret: false, apply: 'live',
  writable: true, readOnlyReason: null, controlledBy: 'database', default: null,
  effective: { value: null, isSet: false, source: 'unset', updatedAt: null }, stored: null, runtime: {}, ...over,
});

function seed(): Setting[] {
  return [
    setting({ key: 'DEEP_ANALYSIS_MAX_PER_RUN', label: 'Deep analyses per run', type: 'int', min: 1, max: 20, default: '2', effective: { value: '2', isSet: true, source: 'default', updatedAt: null } }),
    setting({ key: 'ENABLE_AUTO_ANALYSIS', label: 'Automatic deep analysis', type: 'bool', default: 'true', effective: { value: 'true', isSet: true, source: 'default', updatedAt: null } }),
    setting({ key: 'ENABLE_SCHEDULER', group: 'Scheduling', label: 'Scheduler enabled', type: 'bool', apply: 'env-only', writable: false, controlledBy: 'environment', readOnlyReason: 'Read before settings load, so it is environment only.', effective: { value: 'true', isSet: true, source: 'environment', updatedAt: null } }),
    setting({ key: 'SMTP_PASS', group: 'Notifications', label: 'SMTP password', secret: true, apply: 'restart', readBy: ['api'], effective: { value: null, isSet: true, source: 'database', updatedAt: iso(30) }, stored: { updatedAt: iso(30) } }),
    setting({ key: 'LLM_SCORING_MODEL', group: 'Models: scoring', label: 'scoring: model', readBy: ['api', 'scheduler'], effective: { value: 'nemotron', isSet: true, source: 'database', updatedAt: iso(10) }, stored: { value: 'nemotron', updatedAt: iso(10) } }),
    setting({ key: 'LLM_ENDPOINT_1_NAME', group: 'Models: endpoint 1', label: 'Endpoint 1: name', readBy: ['api', 'scheduler'] }),
  ];
}

type Server = { calls: Array<{ method: string; path: string; body: unknown; key: string | null }>; settings: Setting[]; encryption: boolean };

function install(over: { encryption?: boolean; patch?: (body: Record<string, string | null>) => { status: number; body: unknown } | undefined; test?: { status: number; body: unknown }; history?: unknown[] } = {}): Server {
  const server: Server = { calls: [], settings: seed(), encryption: over.encryption ?? true };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = (init?.headers ?? {}) as Record<string, string>;
    server.calls.push({ method, path: url.pathname + url.search, body, key: headers['x-api-key'] ?? null });
    let hit: { status: number; body: unknown };
    if (url.pathname === '/api/v1/admin/settings' && method === 'GET') {
      hit = headers['x-api-key'] === 'good'
        ? { status: 200, body: { generatedAt: iso(0), encryption: { configured: server.encryption, activeKeyVersion: server.encryption ? 1 : null, keyVersionsInUse: [1] }, processes: { api: { startedAt: iso(500), reportedAt: iso(1) } }, settings: server.settings } }
        : { status: 401, body: { error: 'Unauthorized' } };
    } else if (url.pathname === '/api/v1/admin/settings' && method === 'PATCH') {
      const custom = over.patch?.(body);
      if (custom) hit = custom;
      else {
        const [key, value] = Object.entries(body as Record<string, string | null>)[0];
        const i = server.settings.findIndex((s) => s.key === key);
        const cur = server.settings[i];
        const next: Setting = value === null
          ? { ...cur, stored: null, effective: { value: cur.default, isSet: cur.default !== null, source: cur.default !== null ? 'default' : 'unset', updatedAt: null } }
          : { ...cur, stored: cur.secret ? { updatedAt: iso(0) } : { value, updatedAt: iso(0) }, effective: { value: cur.secret ? null : value, isSet: true, source: 'database', updatedAt: iso(0) } };
        server.settings[i] = next;
        hit = { status: 200, body: { ok: true, changed: [{ key, apply: cur.apply, secret: cur.secret }], unchanged: [], settings: [next] } };
      }
    } else if (url.pathname === '/api/v1/admin/settings/history') {
      hit = { status: 200, body: over.history ?? [] };
    } else if (url.pathname.startsWith('/api/v1/admin/llm/slots/')) {
      hit = over.test ?? { status: 200, body: { slot: 'scoring', ok: true, endpoint: 'default', model: 'nemotron', server: 'http://127.0.0.1:8080', latencyMs: 2400 } };
    } else hit = { status: 404, body: { error: 'not found' } };
    return { ok: hit.status < 300, status: hit.status, statusText: '', json: async () => hit.body } as Response;
  }));
  return server;
}

afterEach(() => vi.unstubAllGlobals());

describe('Settings', () => {
  it('asks for the admin key and makes no request without it', async () => {
    const server = install();
    render(<Settings apiKey="" onCaption={() => undefined} />);
    expect(screen.getByText(/behind the admin key/)).toBeInTheDocument();
    expect(server.calls).toHaveLength(0);
  });

  it('says the key was refused when the API says 401', async () => {
    install();
    render(<Settings apiKey="bad" onCaption={() => undefined} />);
    expect(await screen.findByText('The admin key was refused. Set the right key and try again.')).toBeInTheDocument();
  });

  it('lists sections, shows values with their source, and reports the caption', async () => {
    install();
    const caption = vi.fn();
    render(<Settings apiKey="good" onCaption={caption} />);
    const nav = await screen.findByRole('navigation', { name: 'Settings sections' });
    expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Deep analysis', 'Scheduling', 'Notifications', 'Models']);
    expect(screen.getByText('Deep analyses per run')).toBeInTheDocument();
    expect(screen.getAllByText('the built-in default').length).toBeGreaterThan(0);
    expect(screen.getByText(/started .* ago, last reported/)).toBeInTheDocument();
    expect(screen.getByText(/has not reported yet, so what it is running is unknown/)).toBeInTheDocument();
    expect(screen.getByText(/Secrets are encrypted at rest, key version 1/)).toBeInTheDocument();
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith('6 settings, 2 saved in the console.'));
  });

  it('shows an environment-only value read only, with its reason, and no controls', async () => {
    install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Scheduling' }));
    expect(screen.getByText(/Read only here\. Read before settings load/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
  });

  it('saves an int through PATCH with the admin key, then shows the new value from the response', async () => {
    const server = install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    const row = (await screen.findByText('Deep analyses per run')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const input = within(row).getByLabelText(/New value/);
    await userEvent.clear(input);
    await userEvent.type(input, '25');
    expect(within(row).getByText('Must be at most 20.')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, '5');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(row).getByText('Saved. It applies within about 30 seconds.')).toBeInTheDocument());
    const patch = server.calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ DEEP_ANALYSIS_MAX_PER_RUN: '5' });
    expect(patch.key).toBe('good');
    expect(within(row).getByText('saved in the console, just now')).toBeInTheDocument();
    expect(within(row).getByText('5')).toBeInTheDocument();
  });

  it('writes a bool from a choice, not free text', async () => {
    const server = install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    const row = (await screen.findByText('Automatic deep analysis')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    await userEvent.selectOptions(within(row).getByLabelText(/New value/), 'false');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ ENABLE_AUTO_ANALYSIS: 'false' });
  });

  it('treats a secret as write-only: shows only Set, masks the input, and never echoes it', async () => {
    const server = install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
    const row = screen.getByText('SMTP password').closest('li')!;
    expect(within(row).getByText('Set')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Replace' }));
    const input = within(row).getByLabelText(/encrypted and never shown again/) as HTMLInputElement;
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
    await userEvent.type(input, 'hunter2hunter2');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(row).getByText(/Saved\. It applies when the process restarts/)).toBeInTheDocument());
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ SMTP_PASS: 'hunter2hunter2' });
    expect(document.body.textContent).not.toContain('hunter2hunter2');
  });

  it('disables saving a secret while the API cannot encrypt, and says why', async () => {
    install({ encryption: false });
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    expect(await screen.findByText(/SETTINGS_MASTER_KEY is not configured on the API, so secrets cannot be saved/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    const row = screen.getByText('SMTP password').closest('li')!;
    expect(within(row).getByRole('button', { name: 'Replace' })).toBeDisabled();
  });

  it('removes a saved value only after a second step, and sends null', async () => {
    const server = install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Models' }));
    await userEvent.click(screen.getByRole('button', { name: 'Models: scoring' }));
    const row = screen.getByText('scoring: model').closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Remove saved value' }));
    expect(server.calls.some((c) => c.method === 'PATCH')).toBe(false);
    expect(within(row).getByText(/falls back to the environment, then to the default/)).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: 'Remove it' }));
    await waitFor(() => expect(server.calls.some((c) => c.method === 'PATCH')).toBe(true));
    expect(server.calls.find((c) => c.method === 'PATCH')!.body).toEqual({ LLM_SCORING_MODEL: null });
    await waitFor(() => expect(within(row).queryByRole('button', { name: 'Remove saved value' })).not.toBeInTheDocument());
  });

  it('shows the API reason when a value is refused, and keeps the draft open', async () => {
    install({ patch: () => ({ status: 422, body: { error: 'rejected', errors: [{ key: 'DEEP_ANALYSIS_MAX_PER_RUN', code: 'invalid_value', message: 'must be at least 1' }] } }) });
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    const row = (await screen.findByText('Deep analyses per run')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Change' }));
    const input = within(row).getByLabelText(/New value/);
    await userEvent.clear(input);
    await userEvent.type(input, '3');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    expect(await within(row).findByText('must be at least 1')).toBeInTheDocument();
    expect(within(row).getByLabelText(/New value/)).toBeInTheDocument();
  });

  it('tells the operator a process is still on the old value when a restart is pending', async () => {
    const server = install();
    server.settings[0] = {
      ...server.settings[0], apply: 'restart', stored: { value: '9', updatedAt: iso(2) },
      runtime: { scheduler: { value: '2', set: true, source: 'default', appliedUpdatedAt: null, pendingRestart: true, reportedAt: iso(1) } },
    };
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    expect(await screen.findByText('Saved, but scheduler is still running the old value until it restarts.')).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Settings sections' })).getByRole('img', { name: 'waiting for a restart' })).toBeInTheDocument();
  });

  it('shows a setting history with secrets redacted', async () => {
    install({ history: [{ id: 2, key: 'DEEP_ANALYSIS_MAX_PER_RUN', action: 'set', secret: false, oldValue: '2', newValue: '5', changedAt: iso(5), actor: 'admin' }] });
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    const row = (await screen.findByText('Deep analyses per run')).closest('li')!;
    await userEvent.click(within(row).getByRole('button', { name: 'History' }));
    expect(await within(row).findByText('2 became 5')).toBeInTheDocument();
  });

  it('tests a model slot and reports the answer in words', async () => {
    const server = install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Models' }));
    const group = screen.getByRole('region', { name: 'Models: scoring' });
    await userEvent.click(within(group).getByRole('button', { name: 'Test this slot' }));
    expect(await within(group).findByText('Answered in 2.4 s, nemotron at http://127.0.0.1:8080 (endpoint default).')).toBeInTheDocument();
    const call = server.calls.find((c) => c.method === 'POST')!;
    expect(call.path).toBe('/api/v1/admin/llm/slots/scoring/test');
    expect(call.key).toBe('good');
    expect(screen.getByRole('region', { name: 'Models: endpoint 1' })).toBeInTheDocument();
    expect(within(group).getByText('model nemotron, provider endpoint')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Models: endpoint 1' })).queryByRole('button', { name: 'Test this slot' })).not.toBeInTheDocument();
  });

  it('keeps model groups collapsed to one line each until opened', async () => {
    install();
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Models' }));
    expect(screen.queryByText('scoring: model')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Models: endpoint 1' })).getByText('Not in use.')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Models: scoring' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('scoring: model')).toBeInTheDocument();
  });

  it('reports a failed slot test as a failure, not a success', async () => {
    install({ test: { status: 200, body: { slot: 'scoring', ok: false, latencyMs: 1200, error: 'connection refused' } } });
    render(<Settings apiKey="good" onCaption={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Models' }));
    const group = screen.getByRole('region', { name: 'Models: scoring' });
    await userEvent.click(within(group).getByRole('button', { name: 'Test this slot' }));
    expect(await within(group).findByText('Failed after 1.2 s: connection refused')).toBeInTheDocument();
  });
});
