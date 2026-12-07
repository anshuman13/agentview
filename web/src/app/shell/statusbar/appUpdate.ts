import { useEffect, useState } from 'react';
import type { AppState } from '../../../../../shared/protocol';
import { bundled } from '../../api';

// The desktop app always asks the Mac it runs on, whatever Mac the UI shows.
const LOCAL = 'http://localhost:7777/api/update';

const RUNNING = typeof __APP_SHA__ === 'string' ? __APP_SHA__ : '';

// The status bar item for the installed desktop app; browsers never show it. `built` is the commit the installed app
// was built from, `running` the short commit of this window: they differ until the user reopens after a build.
export function appUpdateItem(state: AppState | null, inApp = bundled, built = '', running = RUNNING) {
  if (!inApp) return null;
  if (state === 'ready') return { text: 'Desktop update ready', icon: 'cloud-download', click: true };
  if (state === 'building') return { text: 'Building desktop app', icon: 'loading', click: false };
  if (state === 'current' && built && running && !built.startsWith(running))
    return { text: 'Reopen to finish the update', icon: 'refresh', click: false };
  return null;
}

export function useAppUpdate() {
  const [state, setState] = useState<AppState | null>(null);
  const [built, setBuilt] = useState('');
  useEffect(() => {
    if (!bundled) return;
    const read = () =>
      fetch(LOCAL, { signal: AbortSignal.timeout(10_000) })
        .then((r) => r.json())
        .then(
          (b: { app?: AppState; built?: string }) => {
            if (b.app) setState(b.app);
            setBuilt(b.built ?? '');
          },
          () => {
            // The Mac is unreachable; the next poll in 30 s reads the state again.
          },
        );
    void read();
    const t = setInterval(read, 30_000);
    return () => clearInterval(t);
  }, []);
  const build = () => {
    setState('building');
    fetch(`${LOCAL}?app=1`, { method: 'POST' })
      .then((r) => r.json())
      .then(
        (b: { app?: AppState }) => b.app && setState(b.app),
        () => {
          // The next poll replaces 'building' with the state the Mac really has.
        },
      );
  };
  return { item: appUpdateItem(state, bundled, built), build };
}
