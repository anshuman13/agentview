import { ymd } from '../../../shared/util.js';

import { MIN } from '../../../shared/time.js';

export function inWeekHours(now: number, from: number, to: number, everyDay = false) {
  const d = new Date(now);
  return (everyDay || (d.getDay() >= 1 && d.getDay() <= 5)) && d.getHours() >= from && d.getHours() < to;
}

export function workSlotDue(last: number, every: number, now: number, everyDay = false) {
  return inWeekHours(now, 7, everyDay ? 22 : 19, everyDay) && last < slotStart(now, every);
}

// The start of the slot of `every` ms (a divisor of an hour) that holds t, on the local clock, so half hours start at :00 and :30 in any time zone.
export function slotStart(t: number, every: number) {
  const d = new Date(t);
  return t - ((d.getMinutes() * MIN) % every) - d.getSeconds() * 1000 - d.getMilliseconds();
}

export function addWorkdays(t: number, n: number) {
  const d = new Date(t);
  for (let left = Math.abs(n); left > 0; ) {
    d.setDate(d.getDate() + Math.sign(n));
    if (d.getDay() >= 1 && d.getDay() <= 5) left--;
  }
  return d.getTime();
}

export const hm = (t: number) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const localDate = (t: number) => `${new Date(t).toLocaleDateString('en-US', { weekday: 'long' })} ${ymd(t)}`;

export function parseWhen(s: string | null | undefined) {
  const v = s?.trim() ?? '';
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?$/.exec(v);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0).getTime();
  const t = v ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
}
