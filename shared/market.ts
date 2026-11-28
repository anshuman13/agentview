import { ibToolLists } from './finance';

// The IB connector tools the market queries may call; every other tool of the server is disallowed.
export const MARKET_TOOLS = [
  'search_contracts', 'get_price_snapshot', 'get_price_history', 'get_option_parameters', 'get_option_data', 'get_earnings_insight',
  'search_earnings_insights', 'get_company_themes', 'get_company_connections', 'get_pa_allocation', 'get_pa_performance_all_periods',
  'get_account_summary', 'get_account_balances', 'get_account_positions', 'get_account_trades', 'get_account_orders',
] as const;

export const MARKET_TOOL_LISTS = ibToolLists(MARKET_TOOLS);
