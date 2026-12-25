import { runIbQuery, TIMING, type Timing } from './ibQuery.js';
import { financeData, recordSyncError, saveImports } from '../../../integrations/finance/finance.js';
import { IB_READ_TOOLS, IB_SYNC_PROMPT, ibToolLists, parseIbSync } from '../../../../../shared/finance/finance.js';
import { ibAccountId } from '../../../../../shared/finance/ibAccount.js';
import { errText, ymd } from '../../../../../shared/util.js';

export const { allowed: ALLOWED, disallowed: DISALLOWED } = ibToolLists(IB_READ_TOOLS);

export async function syncIb(now = Date.now(), timing: Timing = TIMING) {
  const accountId = ibAccountId((await financeData()).accounts);
  try {
    const imp = parseIbSync(
      (await runIbQuery(IB_SYNC_PROMPT, { model: 'sonnet', allowed: ALLOWED, disallowed: DISALLOWED }, timing)).result,
      accountId,
      ymd(now),
    );
    if (!imp) throw new Error('IB sync answer was not JSON');
    return await saveImports([imp], now);
  } catch (e) {
    const message = errText(e);
    await recordSyncError(accountId, message, now);
    throw new Error(message);
  }
}
