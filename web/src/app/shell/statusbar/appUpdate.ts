import { useEffect, useState } from 'react';
import { bundled } from '../../api';

export type AppState = 'ready' | 'building' | 'current' | 'none';

// The desktop app always asks the Mac it runs on, whatever Mac the UI shows.
const LOCAL = 'http://localhost:7777/api/update';

// The status bar item for the installed desktop app; browsers never show it.
export function appUpdateItem(state: AppState | null, inApp = bundled) {
  if (!inApp) return null;
  if (state === 'ready') return { text: 'Desktop update ready', icon: 'cloud-download', click: true };
  if (state === 'building') return { text: 'Building desktop app', icon: 'loading', click: false };
  return null;
}

export function useAppUpdate() {
  const [state, setState] = useState<AppState | null>(null);
  useEffect(() => {
    if (!bundled) return;
    const read = () =>
      fetch(LOCAL, { signal: AbortSignal.timeout(10_000) })
        .then((r) => r.json())
        .then(
          (b: { app?: AppState }) => b.app && setState(b.app),
          () => {},
        );
    read();
    const t = setInterval(read, 30_000);
    return () => clearInterval(t);
  }, []);
  const build = () => {
    setState('building');
    fetch(`${LOCAL}?app=1`, { method: 'POST' })
      .then((r) => r.json())
      .then(
        (b: { app?: AppState }) => b.app && setState(b.app),
        () => {},
      );
  };
  return { item: appUpdateItem(state), build };
}
