import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFinance, type FinancePage } from './financeApi';
import { errText } from '../../../shared/util';

const POLL = 2500;

// The mini's finance data, read again every 2.5 s while a sync runs.
export function useFinance(shown: boolean) {
  const [data, setData] = useState<FinancePage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = useCallback(() => {
    const mine = ++latest.current;
    return fetchFinance().then(
      (d) => { if (mine === latest.current) { setData(d); setError(null); } },
      (e) => { if (mine === latest.current) { setData(null); setError(errText(e)); } },
    );
  }, []);
  useEffect(() => { if (shown) void reload(); }, [shown, reload]);
  const syncing = !!data?.syncing;
  useEffect(() => {
    if (!shown || !syncing) return;
    const t = setInterval(() => void reload(), POLL);
    return () => clearInterval(t);
  }, [shown, syncing, reload]);
  return { data, error, reload };
}
