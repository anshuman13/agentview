import type { Holding } from '../../../../shared/finance/finance.js';
import { fxKey } from '../../../../shared/finance/world.js';
import { DAY } from '../../../../shared/time.js';
import { readHistory } from './history.js';

// Older closes are kept by the week, and a day can be a holiday.
const MAX_AGE = 7 * DAY;

// The last close on or before the day.
async function closeOn(base: string, quote: string, day: string) {
  const bar = (await readHistory(fxKey(base, quote))).filter((b) => b.day <= day).at(-1);
  return bar && Date.parse(day) - Date.parse(bar.day) <= MAX_AGE ? bar.close : null;
}

// Fills in the NOK value of holdings that have none, with the stored rate of their day.
export async function inNok(holdings: Holding[]): Promise<Holding[]> {
  return Promise.all(
    holdings.map(async (h) => {
      const rate = h.valueNok === null ? await closeOn(h.currency, 'NOK', h.day) : null;
      return rate ? { ...h, valueNok: h.valueLocal * rate } : h;
    }),
  );
}
