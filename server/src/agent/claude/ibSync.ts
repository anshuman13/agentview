import { runIbQuery, TIMING, type Timing } from './ibQuery.js';
import { financeData, recordSyncError, saveImports } from '../../integrations/finance.js';
import { IB_READ_TOOLS, IB_SYNC_PROMPT, IB_TOOL_PREFIX, parseIbSync } from '../../../../shared/finance.js';

// The connector's other tools (orders, alerts, watchlists, screeners, research); the sync may not call any of them.
const IB_OTHER_TOOLS = [
  'create_alert', 'create_order_instruction', 'create_saved_screener', 'create_watchlist', 'delete_alert', 'delete_order_instruction',
  'delete_saved_screener', 'delete_watchlist', 'edit_watchlist', 'get_alert', 'get_alerts', 'get_combo_identifier', 'get_company_connections',
  'get_company_themes', 'get_earnings_insight', 'get_flow_type', 'get_option_data', 'get_option_parameters', 'get_order_instructions',
  'get_price_history', 'get_saved_screener', 'get_screener_asset_classes', 'get_screener_capabilities', 'get_screener_industries',
  'get_screener_templates', 'get_screener_themes', 'get_theme_details', 'get_watchlist', 'get_watchlists', 'list_saved_screeners',
  'preview_screener', 'provide_customer_feedback', 'run_saved_screener', 'search_earnings_insights', 'search_futures',
  'search_investment_topics', 'set_alert_status', 'update_alert', 'update_saved_screener', 'whats_new',
];
export const ALLOWED = IB_READ_TOOLS.map((t) => IB_TOOL_PREFIX + t);
export const DISALLOWED = IB_OTHER_TOOLS.map((t) => IB_TOOL_PREFIX + t);

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// One read-only query on the main account through the IB connector; saves the rows, or records lastError on the account and throws.
export async function syncIb(now = Date.now(), timing: Timing = TIMING) {
  const accountId = (await financeData()).accounts.find((a) => /^[A-Z]{1,3}\d+$/.test(a.id))?.id ?? 'IB';
  try {
    const imp = parseIbSync((await runIbQuery(IB_SYNC_PROMPT, { model: 'sonnet', allowed: ALLOWED, disallowed: DISALLOWED }, timing)).result, accountId, localDay(now));
    if (!imp) throw new Error('IB sync answer was not JSON');
    return await saveImports([imp], now);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await recordSyncError(accountId, message, now);
    throw new Error(message);
  }
}
