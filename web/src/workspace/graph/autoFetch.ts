import { useEffect, useRef, useState } from 'react';
import { readFlag, saveFlag, useTick } from '../../ui/util';

export const AUTO_FETCH_KEY = 'agentview.autoFetch';
export const AUTO_FETCH_MS = 5 * 60_000;

// Fetch Automatically fires when the last fetch is 5 minutes old (or never happened), no git action runs and the last
// automatic fetch did not fail.
export const due = (lastFetch: number | undefined, now: number, busy: boolean, failed: boolean) =>
  !busy && !failed && (lastFetch === undefined || now - lastFetch >= AUTO_FETCH_MS);

// The Fetch Automatically setting and its timer: `fetch` resolves false when it failed. `reset` after a manual Fetch.
export function useAutoFetch(lastFetch: number | undefined, busy: boolean, fetch: () => Promise<boolean>) {
  const [on, setOn] = useState(() => readFlag(AUTO_FETCH_KEY, false));
  const [failed, setFailed] = useState(false);
  const tried = useRef(0);
  const now = useTick(30_000, on);
  const last = Math.max(lastFetch ?? 0, tried.current) || undefined;
  const fire = on && !document.hidden && document.hasFocus() && due(last, now, busy, failed);
  useEffect(() => {
    if (!fire) return;
    tried.current = Date.now();
    void fetch().then((ok) => ok || setFailed(true));
  });
  const toggle = () => {
    saveFlag(AUTO_FETCH_KEY, !on);
    setOn(!on);
  };
  return { on, toggle, reset: () => setFailed(false) };
}
