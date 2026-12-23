import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePolling } from '../../console/hooks/usePolling';

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('usePolling', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setVisibility('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('fetches at once, then again every interval', async () => {
    const fetcher = vi.fn(async () => 'v');
    const { result } = renderHook(() => usePolling(fetcher, 1000, 'k'));
    await waitFor(() => expect(result.current.data).toBe('v'));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('makes no requests while the tab is hidden and catches up when it shows', async () => {
    const fetcher = vi.fn(async () => 'v');
    renderHook(() => usePolling(fetcher, 1000, 'k'));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    act(() => setVisibility('hidden'));
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fetcher).toHaveBeenCalledTimes(1);
    act(() => setVisibility('visible'));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  });

  it('keeps the last good data when a refresh fails and clears the error on recovery', async () => {
    let fail = false;
    const fetcher = vi.fn(async () => {
      if (fail) throw new Error('boom');
      return 'good';
    });
    const { result } = renderHook(() => usePolling(fetcher, 1000, 'k'));
    await waitFor(() => expect(result.current.data).toBe('good'));
    fail = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current.data).toBe('good');
    expect(result.current.error?.message).toBe('boom');
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current.error).toBeNull();
  });

  it('refetches when the key changes and on reload()', async () => {
    const fetcher = vi.fn(async () => 'v');
    const { result, rerender } = renderHook(({ k }) => usePolling(fetcher, 60_000, k), { initialProps: { k: 'a' } });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    rerender({ k: 'b' });
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    act(() => result.current.reload());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
  });
});
