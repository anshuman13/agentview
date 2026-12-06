// Times are epoch milliseconds; a function that depends on the clock takes now.
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;

// Local midnight of the day that holds t.
export const dayStart = (t: number) => new Date(t).setHours(0, 0, 0, 0);
