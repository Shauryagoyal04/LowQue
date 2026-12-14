import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from './api';

/** Current time in ms, corrected by the server clock offset, ticking every 250ms. */
export function useServerNow(serverNowIso?: string | null): number {
  const offset = useMemo(() => {
    if (!serverNowIso) return 0;
    const t = Date.parse(serverNowIso);
    return Number.isNaN(t) ? 0 : t - Date.now();
  }, [serverNowIso]);
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  return tick + offset;
}

/**
 * Remaining ms until `targetMs`. Calls `onZero` when it reaches zero, and again every
 * 5s while it stays at zero (in case the server still disagrees).
 */
export function useCountdown(targetMs: number | null, nowMs: number, onZero?: () => void): number {
  const remaining = targetMs === null ? 0 : Math.max(0, targetMs - nowMs);
  const lastFire = useRef<number | null>(null);
  const cb = useRef(onZero);
  cb.current = onZero;
  useEffect(() => {
    lastFire.current = null;
  }, [targetMs]);
  useEffect(() => {
    if (targetMs === null || remaining > 0 || !cb.current) return;
    const now = Date.now();
    if (lastFire.current === null || now - lastFire.current > 5000) {
      lastFire.current = now;
      cb.current();
    }
  }, [remaining, targetMs]);
  return remaining;
}

export interface Loadable<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (d: T) => void;
}

/** Fetch something on mount; `reload` refetches without blanking current data. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []): Loadable<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const alive = useRef(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const d = await fnRef.current();
      if (!alive.current) return;
      setData(d);
      setError(null);
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof ApiError ? e : new ApiError(0, 'unknown', String(e)));
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    setData(null);
    void reload();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading, reload, setData };
}
