import { useCallback } from 'react';
import { useLoad } from '../app/useLoad';
import { fetchMarket, fetchStock, type MarketPage, type StockPage } from './marketApi';

// The mini's market data, read again every 2.5 s while a sync runs.
export function useMarket(shown: boolean) {
  return useLoad<MarketPage>(shown ? fetchMarket : null, (d) => d.syncing);
}

// One stock page, read again every 2.5 s while its 2-year backfill has no closes yet.
export function useStock(symbol: string | null) {
  const load = useCallback(() => fetchStock(symbol!), [symbol]);
  return useLoad<StockPage>(symbol ? load : null, (d) => d.bars.length === 0);
}
