import { useCallback, useEffect, useRef, useState } from 'react';

/** Load data for a component and reload on demand; ignores responses that arrive after unmount or a newer call. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const call = useRef(0);
  const run = useCallback(() => {
    const id = ++call.current;
    setLoading(true);
    fn()
      .then((d) => { if (id === call.current) { setData(d); setError(null); } })
      .catch((e: Error) => { if (id === call.current) setError(e); })
      .finally(() => { if (id === call.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); return () => { call.current++; }; }, [run]);
  return { data, error, loading, reload: run, setData };
}
