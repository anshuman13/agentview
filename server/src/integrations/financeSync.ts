import { syncIb } from '../agent/claude/ibSync.js';

let running: Promise<unknown> | null = null;
export const syncing = () => running !== null;

// Starts the IB sync in the background; the page polls GET /api/finance while syncing is true. A failure is recorded on the account.
export function startSync(sync: () => Promise<unknown> = syncIb) {
  if (running) return { syncing: true, message: 'Already syncing' };
  running = sync().catch(() => undefined).finally(() => { running = null; });
  return { syncing: true, message: 'Syncing' };
}
