import { dollars } from '../../../shared/usage/prices.js';
import type { ChatRun } from '../../../shared/protocol.js';
import { needsYou } from '../../../shared/chat/needsYou.js';
import { APP, notice } from './notify.js';
import { pushNtfy } from '../../../shared/node/ntfy.js';

const HOUR = 8;
const SINCE_HOUR = 20;
const WINDOW_MS = 10 * 60_000;

const lastAt = (r: ChatRun) => Math.max(r.endedAt ?? 0, r.rounds.at(-1)?.at ?? 0);

// One line per run that ended or got a round since `since`: title, last ROUND line or end note, cost, and whether it needs the user.
// Those that do come first, in the order of Needs you. `active`: when a run's open chat last did something.
export function morningDigest(runs: ChatRun[], since: number, active: (r: ChatRun) => number | undefined = lastAt) {
  const moved = runs.filter((r) => lastAt(r) >= since);
  const waits = needsYou(
    moved
      .filter((run) => run.needsYou)
      .map((run) => ({ id: run.chatId, title: run.title, lastActive: active(run) ?? lastAt(run), run })),
  );
  const hit = [...waits.map((w) => w.chat.run), ...moved.filter((r) => !r.needsYou)];
  if (!hit.length) return null;
  const needs = waits.length;
  const title = `Overnight: ${hit.length} ${hit.length === 1 ? 'run' : 'runs'}${needs ? `, ${needs} ${needs === 1 ? 'needs' : 'need'} you` : ''}`;
  const body = hit
    .map(
      (r) =>
        `${r.title}: ${(r.state === 'done' ? r.why : r.rounds.at(-1)?.line) || r.why || r.state}, $${dollars(r.tokens).toFixed(2)}${r.needsYou ? ', needs you' : ''}`,
    )
    .join('\n');
  return { title, body };
}

export function eveningBefore(now: Date) {
  const d = new Date(now);
  d.setDate(d.getDate() - 1);
  d.setHours(SINCE_HOUR, 0, 0, 0);
  return d.getTime();
}

export function startMorningDigest(
  list: () => ChatRun[],
  active?: (r: ChatRun) => number | undefined,
  send = pushNtfy,
  every = 60_000,
) {
  let sent = '';
  setInterval(() => {
    const now = new Date();
    const day = now.toDateString();
    const start = new Date(now).setHours(HOUR, 0, 0, 0);
    if (sent === day || now.getTime() < start || now.getTime() >= start + WINDOW_MS) return;
    sent = day;
    const digest = morningDigest(list(), eveningBefore(now), active);
    if (digest) void send(digest.title, '', digest.body, `${APP}/?view=chats`, '', notice('finished'));
  }, every).unref();
}
