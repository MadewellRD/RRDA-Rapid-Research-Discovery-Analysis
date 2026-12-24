import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeepReports } from '../../console/screens/DeepReports';
import { frameworksOf, reportsSummary, sizeWords } from '../../console/reports/logic';

const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const report = (over: Record<string, unknown>) => ({
  id: 1, discovery_id: 10, analyzed_at: ago(2), total_loc: 18420, file_count: 137, frameworks: ['React', 'FastAPI'],
  architecture_pattern: 'modular monolith', ai_competitive_analysis: 'Strong automation signal.', title: 'acme/agent-orchestrator', source: 'github_trending', url: 'https://github.com/acme/agent-orchestrator', ...over,
});

function install(body: unknown, status = 200) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    calls.push(new URL(input).pathname);
    return { ok: status < 300, status, statusText: '', json: async () => body } as Response;
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('DeepReports', () => {
  it('reads the public endpoint and shows each repository with its pattern, size and frameworks', async () => {
    const calls = install([report({})]);
    const caption = vi.fn();
    render(<DeepReports onCaption={caption} />);
    const row = await screen.findByRole('listitem', { name: 'acme/agent-orchestrator' });
    expect(calls).toEqual(['/api/v1/reports/deep-analyses']);
    expect(within(row).getByRole('link', { name: 'acme/agent-orchestrator' })).toHaveAttribute('href', 'https://github.com/acme/agent-orchestrator');
    expect(within(row).getByText('modular monolith')).toBeInTheDocument();
    expect(within(row).getByText('Strong automation signal.')).toBeInTheDocument();
    expect(within(row).getByText('18,420 lines of code in 137 files. Frameworks: React, FastAPI.')).toBeInTheDocument();
    await waitFor(() => expect(caption).toHaveBeenLastCalledWith('1 repository analysed in depth, the latest 2 h ago.'));
  });

  it('says what is missing instead of leaving a gap, and shows no counts it was not given', async () => {
    install([report({ architecture_pattern: null, ai_competitive_analysis: null, total_loc: null, file_count: null, frameworks: null })]);
    render(<DeepReports onCaption={() => undefined} />);
    expect(await screen.findByText('No architecture pattern was recorded.')).toBeInTheDocument();
    expect(screen.getByText('No competitive analysis was recorded for this repository.')).toBeInTheDocument();
    expect(screen.queryByText(/lines of code/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Frameworks/)).not.toBeInTheDocument();
  });

  it('clamps a long analysis and expands it on request', async () => {
    install([report({ ai_competitive_analysis: 'x'.repeat(600) })]);
    render(<DeepReports onCaption={() => undefined} />);
    const more = await screen.findByRole('button', { name: 'Read the full analysis' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(more);
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('says plainly when none exist', async () => {
    install([]);
    render(<DeepReports onCaption={() => undefined} />);
    expect(await screen.findAllByText('No repository has been analysed in depth yet.')).not.toHaveLength(0);
  });

  it('quotes a failure and offers a retry', async () => {
    install({ error: 'db down' }, 500);
    render(<DeepReports onCaption={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Deep reports could not load. The API answered: db down');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

describe('reports logic', () => {
  it('treats anything but an array of names as no frameworks', () => {
    expect(frameworksOf(['a', '', 3, 'b'])).toEqual(['a', 'b']);
    expect(frameworksOf({ react: true })).toEqual([]);
    expect(frameworksOf(null)).toEqual([]);
  });
  it('words size from whichever counts exist', () => {
    expect(sizeWords({ total_loc: 5, file_count: null })).toBe('5 lines of code');
    expect(sizeWords({ total_loc: null, file_count: null })).toBeNull();
  });
  it('pluralises the summary', () => {
    expect(reportsSummary([report({}), report({ id: 2 })] as never, Date.now())).toMatch(/^2 repositories analysed in depth/);
  });
});
