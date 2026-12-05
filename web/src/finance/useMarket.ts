import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchMarket, fetchStock, type MarketPage, type StockPage } from './marketApi';
import { errText } from '../../../shared/util';

const POLL = 2500;

export function useLoad<T>(load: (() => Promise<T>) | null, poll: (d: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = useCallback(() => {
    if (!load) return Promise.resolve();
    const mine = ++latest.current;
    return load().then(
      (d) => { if (mine === latest.current) { setData(d); setError(null); } },
      (e) => { if (mine === latest.current) { setData(null); setError(errText(e)); } },
    );
  }, [load]);
  useEffect(() => { void reload(); }, [reload]);
  const polling = !!load && data !== null && poll(data);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => void reload(), POLL);
    return () => clearInterval(t);
  }, [polling, reload]);
  return { data, error, reload };
}

// The mini's market data, read again every 2.5 s while a sync runs.
export function useMarket(shown: boolean) {
  return useLoad<MarketPage>(shown ? fetchMarket : null, (d) => d.syncing);
}

// One stock page, read again every 2.5 s while its 2-year backfill has no closes yet.
export function useStock(symbol: string | null) {
  const load = useCallback(() => fetchStock(symbol!), [symbol]);
  return useLoad<StockPage>(symbol ? load : null, (d) => d.bars.length === 0);
}
