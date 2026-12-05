import { runIbQuery, TIMING, type Timing } from './ibQuery.js';
import { financeData, recordSyncError, saveImports } from '../../integrations/finance.js';
import { IB_READ_TOOLS, IB_SYNC_PROMPT, ibToolLists, parseIbSync } from '../../../../shared/finance.js';
import { errText } from '../../../../shared/util.js';

export const { allowed: ALLOWED, disallowed: DISALLOWED } = ibToolLists(IB_READ_TOOLS);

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
    const message = errText(e);
    await recordSyncError(accountId, message, now);
    throw new Error(message);
  }
}
