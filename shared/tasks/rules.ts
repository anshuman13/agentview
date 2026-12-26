// After this many weekday rolls an open task stays, and both apps ask about it.
export const STALE_ROLLS = 3;

// No reminders from 17:00 to 08:00.
export const QUIET = { from: 17, to: 8 };
export const quiet = (at: number) => {
  const h = new Date(at).getHours();
  return h >= QUIET.from || h < QUIET.to;
};
