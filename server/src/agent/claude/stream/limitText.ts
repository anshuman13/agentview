import { nextClock } from '../../../../../shared/util.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// "You've hit your session limit · resets 1:50am (Europe/Oslo)" gives the time a loop may go on, plus a minute. A
// weekly or model limit names the day too: "resets Dec 9, 5pm" or "resets Dec 9 at 5pm".
// Only a short one-line notice counts, so a normal reply that mentions a limit does not switch accounts.
export function limitReset(text: string, now = Date.now()): number | null {
  if (text.length > 160 || text.trim().includes('\n')) return null;
  const m =
    /^.{0,40}\blimit\b.*?\bresets?\b(?:\s+at)?\s+(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/is.exec(
      text,
    );
  if (!m || (!m[4] && !m[5]) || Number(m[3]) > 23) return null;
  const meridiem = m[5]?.toLowerCase();
  const hours = meridiem ? (Number(m[3]) % 12) + (meridiem === 'pm' ? 12 : 0) : Number(m[3]);
  const minutes = Number(m[4] ?? 0);
  if (!m[1]) return nextClock(hours, minutes, now) + 60_000;
  const month = MONTHS.indexOf(m[1].toLowerCase());
  if (month < 0) return null;
  const year = new Date(now).getFullYear();
  const at = new Date(year, month, Number(m[2]), hours, minutes).getTime();
  return (at > now ? at : new Date(year + 1, month, Number(m[2]), hours, minutes).getTime()) + 60_000;
}
