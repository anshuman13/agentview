import { useCallback } from 'react';
import { useLoad } from '../app/useLoad';
import { fetchInstrument, fetchWorld, type InstrumentPage, type WorldPage } from './worldApi';

// The Markets view, read again every 2.5 s while a sync runs.
export function useWorld(shown: boolean) {
  return useLoad<WorldPage>(shown ? fetchWorld : null, (d) => d.syncing);
}

// One instrument page, read again every 2.5 s while it is opening or has no quote and no closes yet.
export function useInstrument(key: string | null) {
  const load = useCallback(() => fetchInstrument(key!), [key]);
  return useLoad<InstrumentPage>(key ? load : null, (d) => d.loading || d.status === 'pending');
}
