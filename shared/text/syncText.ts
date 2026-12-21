import { dayStart } from '../time.js';
import { clock } from '../util';

export function syncedAt(last: number, now: number) {
  if (!last) return 'Never synced';
  const d = new Date(last);
  const days = Math.round((dayStart(now) - dayStart(last)) / 86_400_000);
  const when =
    days === 0
      ? clock(last)
      : days === 1
        ? `yesterday ${clock(last)}`
        : days < 7
          ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${clock(last)}`
          : `${d.getDate()} ${d.toLocaleDateString('en-US', { month: 'short' })}`;
  return `Last synced ${when}`;
}
