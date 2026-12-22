// The repeating checks and timers an agent set in its chats, one row each, as the phone's Routines page lists them.
import { nextRun } from '../tasks/schedule.js';
import { DAY } from '../time.js';

// chat: the live chat's id. next is missing when the schedule cannot be read.
export type ChatCron = { chat: string; text: string; repeats: boolean; next?: number };

type Cron = { schedule: string; prompt: string; recurring: boolean };

const TEXT_MAX = 200;
// A timer that has gone off stays in the list until its turn ends, and its date then reads as next year's.
const GONE_OFF = 300 * DAY;
// What Claude Code stores instead of a prompt when a loop runs without one.
const NO_PROMPT = /^<<[\w-]+>>$/;

function cronText(prompt: string) {
  const line = prompt.trim().split('\n')[0].replace(/\s+/g, ' ').trim();
  if (!line || NO_PROMPT.test(line)) return 'Continues its work';
  return line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX - 1).trimEnd()}…` : line;
}

export function chatCrons(chats: { id: string; crons: Cron[] }[], now: number): ChatCron[] {
  return chats.flatMap(({ id, crons }) =>
    crons.flatMap((c) => {
      const next = nextRun(c.schedule, now);
      if (!c.recurring && next !== null && next - now > GONE_OFF) return [];
      return [{ chat: id, text: cronText(c.prompt), repeats: c.recurring, ...(next !== null && { next }) }];
    }),
  );
}
