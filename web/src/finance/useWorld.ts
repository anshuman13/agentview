import { useCallback } from 'react';
import { useLoad } from '../app/useLoad';
import { fetchInstrument, fetchWorld, type InstrumentPage, type WorldPage } from './worldApi';

export function useWorld(shown: boolean) {
  return useLoad<WorldPage>(shown ? fetchWorld : null, (d) => d.syncing);
}

export function useInstrument(key: string | null) {
  const load = useCallback(() => fetchInstrument(key!), [key]);
  return useLoad<InstrumentPage>(key ? load : null, (d) => d.loading || d.status === 'pending');
}
