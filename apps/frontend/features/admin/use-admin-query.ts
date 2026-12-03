'use client';
import { useCallback, useEffect, useState } from 'react';
import { adminApi } from './api';

export function useAdminQuery<T>(path: string | null, pollMs = 0,
  request: (path: string, options: RequestInit) => Promise<T> = adminApi) {
  const [refresh, setRefresh] = useState({ attempt: 0, background: false });
  const [state, setState] = useState<{ path: string | null; data: T | null; error: Error | null; loading: boolean }>({ path: null, data: null, error: null, loading: true });
  useEffect(() => {
    if (!path) { setState({ path, data: null, error: null, loading: false }); return; }
    let active: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    async function load(initial = false) {
      active = new AbortController();
      if (initial) setState(previous => ({ path,
        data: refresh.background && previous.path === path ? previous.data : null, error: null, loading: true }));
      try {
        const data = await request(path!, { signal: active.signal });
        if (!disposed) setState({ path, data, error: null, loading: false });
      } catch (error) {
        if (!disposed && !active.signal.aborted) setState({ path, data: null, error: error instanceof Error ? error : new Error('Request failed.'), loading: false });
      } finally {
        if (!disposed && pollMs > 0) timer = setTimeout(() => void load(), pollMs);
      }
    }
    void load(true);
    return () => { disposed = true; active?.abort(); if (timer) clearTimeout(timer); };
  }, [path, refresh, pollMs, request]);
  return { ...(state.path === path ? state : { data: null, error: null, loading: true }),
    reload: useCallback(() => setRefresh(value => ({ attempt: value.attempt + 1, background: false })), []),
    revalidate: useCallback(() => setRefresh(value => ({ attempt: value.attempt + 1, background: true })), []) };
}
