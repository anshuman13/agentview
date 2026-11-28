import { syncIb } from '../agent/claude/ibSync.js';
import { errText } from '../../../shared/util.js';
import type { Account } from '../../../shared/finance.js';
import { financeData, financeRemote } from './finance.js';

const GAP_MS = 10 * 60_000;
const TICK_MS = 5 * 60_000;

let running: Promise<unknown> | null = null;
let lastStart = 0;
let lastDaily = '';
export const syncing = () => running !== null;

const localDay = (ms: number) => new Date(ms).toDateString();

// Starts the IB sync in the background; the page polls GET /api/finance while syncing is true. A failure is recorded on the account.
export function startSync(sync: () => Promise<unknown> = syncIb, now = Date.now()) {
  if (running) return { syncing: true, message: 'Already syncing' };
  if (now - lastStart < GAP_MS) return { syncing: false, message: 'Synced less than 10 minutes ago' };
  lastStart = now;
  running = sync().catch(() => undefined).finally(() => { running = null; });
  return { syncing: true, message: 'Syncing' };
}

// The daily sync is due from 07:00 local until a sync has run today, counted from a synced account or a recorded failure.
export function dailyDue(accounts: Account[], now: number) {
  const seven = new Date(now).setHours(7, 0, 0, 0);
  if (now < seven || lastDaily === localDay(now)) return false;
  return !accounts.some((a) => (a.source === 'IB sync' && a.updatedAt >= seven) || (a.lastError?.at ?? 0) >= seven);
}

export async function dailyTick(sync: () => Promise<unknown> = syncIb, now = Date.now()) {
  if (!dailyDue((await financeData()).accounts, now)) return false;
  const started = startSync(sync, now).syncing;
  if (started) lastDaily = localDay(now);
  return started;
}

// Only on the mini, where the finance data lives.
export function startFinanceSync() {
  if (financeRemote()) return;
  const tick = () => dailyTick().catch((err) => console.error('finance sync:', errText(err)));
  setTimeout(tick, 60_000).unref();
  setInterval(tick, TICK_MS).unref();
}
