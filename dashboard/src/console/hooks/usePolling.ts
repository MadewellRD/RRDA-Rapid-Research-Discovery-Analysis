import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isAbort } from '../api/client';

export type Polled<T> = {
  data: T | null;
  error: ApiError | Error | null;
  loading: boolean;
  /** When the data on screen was fetched. */
  updatedAt: Date | null;
  reload: () => void;
};

/**
 * Fetch on mount and whenever `key` changes, then again every `intervalMs`
 * while the tab is visible. A hidden tab makes no requests; becoming visible
 * refetches at once if the data is older than the interval. A failed refresh
 * keeps the last good data and sets `error`.
 */
export function usePolling<T>(
  fetcher: (signal: AbortSignal) => Promise<T>,
  intervalMs: number,
  key: string
): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [tick, setTick] = useState(0);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastFetch = 0;
    let stopped = false;

    const run = async () => {
      controller?.abort();
      controller = new AbortController();
      const mine = controller;
      lastFetch = Date.now();
      try {
        const next = await fetcherRef.current(mine.signal);
        if (stopped || mine.signal.aborted) return;
        setData(next);
        setError(null);
        setUpdatedAt(new Date());
      } catch (cause) {
        if (isAbort(cause) || stopped) return;
        setError(cause instanceof Error ? cause : new Error(String(cause)));
      } finally {
        if (!stopped && !mine.signal.aborted) setLoading(false);
      }
      schedule();
    };

    const schedule = () => {
      if (timer) clearTimeout(timer);
      if (stopped || document.visibilityState === 'hidden') return;
      timer = setTimeout(() => void run(), intervalMs);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (timer) clearTimeout(timer);
        timer = null;
        return;
      }
      if (Date.now() - lastFetch >= intervalMs) void run();
      else schedule();
    };

    setLoading(true);
    void run();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      controller?.abort();
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [intervalMs, key, tick]);

  return { data, error, loading, updatedAt, reload };
}
