import { useCallback } from 'react';
import { useLoad } from '../app/useLoad';
import { fetchMarket, fetchStock, type MarketPage, type StockPage } from './marketApi';

export function useMarket(shown: boolean) {
  return useLoad<MarketPage>(shown ? fetchMarket : null, (d) => d.syncing);
}

export function useStock(symbol: string | null) {
  const load = useCallback(() => fetchStock(symbol!), [symbol]);
  return useLoad<StockPage>(symbol ? load : null, (d) => d.bars.length === 0);
}
