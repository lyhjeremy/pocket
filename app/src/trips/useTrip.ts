import { useCallback, useEffect, useRef, useState } from 'react';
import { call, type TripData } from '../lib/api';
import { savedTrips, rememberTrip } from '../lib/store';

export function tripKey(id: string): { key: string; kind: 'edit' | 'view' } | null {
  const t = savedTrips().find((x) => x.id === id);
  return t ? { key: t.key, kind: t.kind } : null;
}

export function useTrip(id: string) {
  const [data, setData] = useState<TripData | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [changedByOther, setChangedByOther] = useState(false);
  const version = useRef<number | null>(null);
  const k = tripKey(id);

  const load = useCallback(
    async (quiet = false) => {
      const kk = tripKey(id);
      if (!kk) {
        setError(new Error('no_key'));
        setLoading(false);
        return;
      }
      if (!quiet) setLoading(true);
      try {
        const d = await call<TripData>(`/api/trips/${id}`, { key: kk.key });
        if (quiet && version.current !== null && d.trip.version !== version.current) setChangedByOther(true);
        version.current = d.trip.version;
        setData(d);
        setError(null);
        rememberTrip({ id, key: kk.key, kind: d.role, name: d.trip.name });
      } catch (e) {
        // A background check that finds the trip gone or the link changed says so; other background errors wait for the next try.
        const st = (e as { status?: number })?.status;
        if (!quiet || st === 401 || st === 404) setError(e);
      } finally {
        setLoading(false);
      }
    },
    [id],
  );

  useEffect(() => {
    load();
    const onFocus = () => document.visibilityState === 'visible' && load(true);
    document.addEventListener('visibilitychange', onFocus);
    // A desktop window switch fires focus but not visibilitychange.
    const onWindowFocus = () => load(true);
    window.addEventListener('focus', onWindowFocus);
    const iv = setInterval(() => document.visibilityState === 'visible' && load(true), 30000);
    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onWindowFocus);
      clearInterval(iv);
    };
  }, [load]);

  return { data, error, loading, reload: () => load(), key: k?.key ?? null, canEdit: data?.role === 'edit', changedByOther, clearChanged: () => setChangedByOther(false) };
}

export type TripState = ReturnType<typeof useTrip>;
