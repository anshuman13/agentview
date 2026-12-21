import { useLoad } from '../app/useLoad';
import { fetchFinance, type FinancePage } from './financeApi';

export function useFinance(shown: boolean) {
  return useLoad<FinancePage>(shown ? fetchFinance : null, (d) => !!d.syncing);
}
