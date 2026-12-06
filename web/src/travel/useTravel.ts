import type { TravelData } from '../../../shared/finance/travel';
import { useLoad } from '../app/useLoad';
import { fetchTravel } from './travelApi';

// Trips and receipts, read again every 2.5 s while Claude is still reading a receipt.
export function useTravel(shown: boolean) {
  return useLoad<TravelData>(shown ? fetchTravel : null, (d) => d.receipts.some((r) => r.read === 'pending'));
}
