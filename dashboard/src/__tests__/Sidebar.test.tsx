import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Sidebar, type View } from '../App';

describe('Sidebar (routing)', () => {
  it('marks the current view active and renders every nav destination', () => {
    render(<Sidebar view="intelligence" setView={() => {}} apiConnected={true} />);

    expect(screen.getByText('Intelligence').closest('button')).toHaveClass('active');
    expect(screen.getByText('Overview').closest('button')).not.toHaveClass('active');

    (['Overview', 'Intelligence', 'Deep reports', 'Proposals', 'Operations', 'Configuration'] as const).forEach(
      (label) => {
        expect(screen.getByText(label)).toBeInTheDocument();
      }
    );
  });

  it('requests a view change when a nav item is clicked', async () => {
    const user = userEvent.setup();
    const setView = vi.fn<(v: View) => void>();
    render(<Sidebar view="overview" setView={setView} apiConnected={true} />);

    await user.click(screen.getByText('Deep reports'));
    expect(setView).toHaveBeenCalledWith('reports');

    await user.click(screen.getByText('Configuration'));
    expect(setView).toHaveBeenCalledWith('config');
  });

  it('reflects API connectivity state', () => {
    const { rerender } = render(<Sidebar view="overview" setView={() => {}} apiConnected={true} />);
    expect(screen.getByText('API connected')).toBeInTheDocument();

    rerender(<Sidebar view="overview" setView={() => {}} apiConnected={false} />);
    expect(screen.getByText('API unreachable')).toBeInTheDocument();
  });
});
