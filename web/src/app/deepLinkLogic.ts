import { FINANCE_VIEWS, type FinanceView } from './store/core';

export function financeLink(params: URLSearchParams): { symbol: string | null; view: FinanceView } | null {
  const view = FINANCE_VIEWS.find((v) => v === params.get('view'));
  const symbol = params.get('symbol')?.toUpperCase() || null;
  if (params.get('page') !== 'finance' || (!symbol && !view)) return null;
  return { symbol, view: view ?? 'markets' };
}
