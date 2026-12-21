import type { TravelData } from '../../../shared/finance/travel';
import { useLoad } from '../app/useLoad';
import { fetchTravel } from './travelApi';

export function useTravel(shown: boolean) {
  return useLoad<TravelData>(shown ? fetchTravel : null, (d) => d.receipts.some((r) => r.read === 'pending'));
}
