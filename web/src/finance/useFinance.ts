import { useLoad } from '../app/useLoad';
import { fetchFinance, type FinancePage } from './financeApi';

// The mini's finance data, read again every 2.5 s while a sync runs.
export function useFinance(shown: boolean) {
  return useLoad<FinancePage>(shown ? fetchFinance : null, (d) => !!d.syncing);
}
