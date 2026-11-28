import os from 'node:os';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { stopOnOverage } from './accounts.js';
import { financeData, recordSyncError, saveImports } from '../../integrations/finance.js';
import { IB_NOT_CONNECTED, IB_READ_TOOLS, IB_SYNC_PROMPT, IB_TOOL_PREFIX, parseIbSync } from '../../../../shared/finance.js';

export const IB_SERVER = 'claude.ai Interactive Brokers (IBKR)';
export const NOT_CONNECTED = IB_NOT_CONNECTED;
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Timing = { total: number; wait: number; poll: number };
const TIMING: Timing = { total: 120_000, wait: 60_000, poll: 1_000 };

// One read-only query on the main account through the IB connector; saves the rows, or records lastError on the account and throws.
export async function syncIb(now = Date.now(), timing: Timing = TIMING) {
  const accountId = (await financeData()).accounts.find((a) => /^[A-Z]{1,3}\d+$/.test(a.id))?.id ?? 'IB';
  try {
    const imp = parseIbSync(await askIb(timing), accountId, localDay(now));
    if (!imp) throw new Error('IB sync answer was not JSON');
    return await saveImports([imp], now);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await recordSyncError(accountId, message, now);
    throw new Error(message);
  }
}

async function askIb(timing: Timing): Promise<string> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timing.total);
  let ready!: () => void;
  const connected = new Promise<void>((r) => (ready = r));
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    await connected;
    yield { type: 'user', parent_tool_use_id: null, session_id: '', message: { role: 'user', content: IB_SYNC_PROMPT } };
  }
  const env: Record<string, string | undefined> = { ...process.env, ENABLE_TOOL_SEARCH: 'false' };
  delete env.CLAUDE_CONFIG_DIR;
  const q = query({
    prompt: prompt(),
    options: {
      model: 'sonnet', cwd: os.homedir(), persistSession: false, settingSources: [], maxTurns: 20, abortController, env,
      allowedTools: ALLOWED, disallowedTools: DISALLOWED,
      canUseTool: async (name, input) => (ALLOWED.includes(name) ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'The finance sync only reads the IB account' }),
    },
  });
  let notConnected = false;
  const waitForIb = async () => {
    for (let t = 0; t < timing.wait && !abortController.signal.aborted; t += timing.poll) {
      const list = await q.mcpServerStatus().catch(() => null);
      if (list?.some((s) => s.name === IB_SERVER && s.status === 'connected')) return ready();
      await sleep(timing.poll);
    }
    notConnected = true;
    abortController.abort();
  };
  try {
    void waitForIb();
    for await (const m of q) {
      stopOnOverage('main', m);
      if (m.type === 'result') {
        if (m.subtype === 'success') return m.result;
        throw new Error(`IB sync failed: ${m.subtype}`);
      }
    }
    throw new Error(notConnected ? NOT_CONNECTED : 'IB sync ended without an answer');
  } catch (e) {
    if (notConnected) throw new Error(NOT_CONNECTED);
    if (abortController.signal.aborted) throw new Error('IB sync timed out');
    throw e;
  } finally {
    clearTimeout(timer);
    ready();
  }
}
