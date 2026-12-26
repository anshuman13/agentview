import type { Database } from 'bun:sqlite';
import { deleteMeta, getMeta } from '../core/db.js';
import { QUIET, quiet } from '../../../shared/tasks/rules.js';
import { DAY } from '../../../shared/time.js';
import { ymd } from '../../../shared/util.js';

// Whether the day's one notification has taken over what the night left. Until then nothing of the night goes out alone.

export const briefId = (now: number) => `morning:${ymd(now)}`;
export const madeKey = (now: number) => `brief:${ymd(now)}`;
export const morningTold = (db: Database, now = Date.now()) => quiet(now) || getMeta(db, madeKey(now)) != null;

// The evening before, from when nothing rang.
export const nightFrom = (now: number) => new Date(now - DAY).setHours(QUIET.from, 0, 0, 0);
export const nightTo = (now: number) => new Date(now).setHours(QUIET.to, 0, 0, 0);

// What waited for the morning to be told one by one (slack/hold.ts).
export const HELD = 'held:pushes';
export const SLACK_QUEUE = 'slack:unpushed';
export const MAIL_QUEUE = 'gmail:unpushed';
export const dropNight = (db: Database) => {
  for (const key of [HELD, SLACK_QUEUE, MAIL_QUEUE]) deleteMeta(db, key);
};
