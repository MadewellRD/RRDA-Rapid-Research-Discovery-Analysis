import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigurationView } from '../App';

const SAMPLE_CONFIG = [
  {
    key: 'SCAN_GITHUB',
    value: 'true',
    secret: false,
    description: 'Enable GitHub trending scanner',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
  {
    key: 'OPENAI_API_KEY',
    value: '',
    secret: true,
    description: 'OpenAI API key',
    updatedAt: '2026-11-01T00:00:00.000Z',
  },
];

describe('ConfigurationView (admin panel)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('prompts for an admin API key when none is set, without calling the admin API', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(<ConfigurationView apiKey="" setApiKey={() => {}} clearApiKey={() => {}} />);

    expect(screen.getByText('Enter your admin API key')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('loads config with the admin key and lets the user edit a field, enabling save', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(SAMPLE_CONFIG),
      })
    );
    const user = userEvent.setup();

    render(<ConfigurationView apiKey="test-key" setApiKey={() => {}} clearApiKey={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('SCAN_GITHUB')).toBeInTheDocument();
    });

    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/admin/config'),
      expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': 'test-key' }) })
    );

    const saveButton = screen.getByRole('button', { name: /save all changes/i });
    expect(saveButton).toBeDisabled();
    expect(screen.getByText('No unsaved changes')).toBeInTheDocument();

    const select = screen.getByDisplayValue('true');
    await user.selectOptions(select, 'false');

    expect(saveButton).toBeEnabled();
  });

  it('shows a secret field as masked input with no value leaked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        json: () => Promise.resolve(SAMPLE_CONFIG),
      })
    );

    render(<ConfigurationView apiKey="test-key" setApiKey={() => {}} clearApiKey={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('OPENAI_API_KEY')).toBeInTheDocument();
    });

    const secretLabel = screen.getByText('OPENAI_API_KEY').closest('label');
    expect(secretLabel?.querySelector('.secret-badge')).toBeInTheDocument();
    const secretInput = secretLabel?.parentElement?.querySelector('input');
    expect(secretInput).toHaveAttribute('type', 'password');
  });
});
