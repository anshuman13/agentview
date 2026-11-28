import { describe, expect, it } from 'bun:test';
import { IB_TOOL_PREFIX, IB_TOOLS } from './finance';
import { MARKET_TOOL_LISTS, MARKET_TOOLS } from './market';

describe('market tools', () => {
  const { allowed, disallowed } = MARKET_TOOL_LISTS;
  const names = (list: string[]) => list.map((t) => t.slice(IB_TOOL_PREFIX.length)).sort();

  it('allows exactly the read-only market tools', () => {
    const wanted = ['search_contracts', 'get_price_snapshot', 'get_price_history', 'get_option_parameters', 'get_option_data', 'get_earnings_insight',
      'search_earnings_insights', 'get_company_themes', 'get_company_connections', ...IB_TOOLS.filter((t) => /^get_(pa|account)_/.test(t))];
    expect(allowed.every((t) => t.startsWith(IB_TOOL_PREFIX))).toBe(true);
    expect(names(allowed)).toEqual([...wanted].sort());
    expect(names(allowed)).toEqual([...MARKET_TOOLS].sort());
  });

  it('allows no tool that creates or changes anything', () =>
    expect(MARKET_TOOLS.filter((t) => /^(create|delete|edit|update|set|run|preview|provide)_/.test(t))).toEqual([]));

  it('disallows every other recorded IB tool', () => {
    expect(disallowed.some((t) => allowed.includes(t))).toBe(false);
    expect([...names(allowed), ...names(disallowed)].sort()).toEqual([...IB_TOOLS].sort());
    for (const t of ['create_order_instruction', 'create_alert', 'get_watchlists', 'edit_watchlist', 'run_saved_screener', 'provide_customer_feedback'])
      expect(disallowed).toContain(IB_TOOL_PREFIX + t);
  });

  it('lists each IB tool once', () => expect(new Set(IB_TOOLS).size).toBe(IB_TOOLS.length));
});
