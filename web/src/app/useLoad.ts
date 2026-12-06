import { useCallback, useEffect, useRef, useState } from 'react';
import { errText } from '../../../shared/util';

const POLL = 2500;

// Runs load when it changes, drops replies a newer load overtook, and reads again every 2.5 s while poll says so.
export function useLoad<T>(load: (() => Promise<T>) | null, poll: (d: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = useCallback(() => {
    if (!load) return Promise.resolve();
    const mine = ++latest.current;
    return load().then(
      (d) => {
        if (mine === latest.current) {
          setData(d);
          setError(null);
        }
      },
      (e) => {
        if (mine === latest.current) {
          setData(null);
          setError(errText(e));
        }
      },
    );
  }, [load]);
  useEffect(() => {
    void reload();
  }, [reload]);
  const polling = !!load && data !== null && poll(data);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => void reload(), POLL);
    return () => clearInterval(t);
  }, [polling, reload]);
  return { data, error, reload };
}
