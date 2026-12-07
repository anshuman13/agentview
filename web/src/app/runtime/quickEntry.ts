import { useSyncExternalStore } from 'react';
import { embedded } from '../store';
import { tauriInvoke } from './tauri';

// Whether the desktop app could not register its quick entry key (`quick_entry_failure` in app/src-tauri/src/lib.rs),
// and whether the user has dismissed the one-time notice about it.
let state = { taken: false, dismissed: false };
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

let asked = false;
function ask() {
  const invoke = tauriInvoke();
  if (asked || !invoke || embedded) return;
  asked = true;
  void invoke<string | null>('quick_entry_failure')
    .then((error) => error && set({ taken: true }))
    .catch(() => undefined);
}

export function useQuickEntry() {
  ask();
  return useSyncExternalStore(subscribe, () => state);
}

export const dismissQuickEntry = () => set({ dismissed: true });
