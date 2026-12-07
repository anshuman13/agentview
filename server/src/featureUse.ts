import os from 'node:os';
import path from 'node:path';
import {
  FEATURE_IDS,
  type StoredDays,
  type UseClient,
  type UseClients,
  type UseDays,
  clientCounts,
  countTotal,
  isClient,
} from '../../shared/workspace/featureUse.js';
import { ymd } from '../../shared/util.js';
import { jsonFile, failed } from '../../shared/node/json.js';
import { loadSettings } from './settings.js';

export const FEATURE_USE_FILE =
  // biome-ignore lint/style/noProcessEnv: test-setup.ts and sandbox.sh set it before any import
  process.env.AGENTVIEW_FEATURE_USE ?? path.join(os.homedir(), '.agentview/feature-use.json');

const KEEP_DAYS = 90;

const store = jsonFile<{ days: StoredDays }>(FEATURE_USE_FILE, { days: {} });

const daysAgo = (now: Date, n: number) => ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n).getTime());

// The update re-checks the setting, so a count racing with turning the setting off never recreates the file.
export async function recordFeature(id: string, client: UseClient, now = new Date()) {
  let recorded = false;
  await store.update((cur) => {
    if (!loadSettings().featureUse) return cur;
    recorded = true;
    const today = ymd(now.getTime());
    const keep = daysAgo(now, KEEP_DAYS);
    const days = Object.fromEntries(Object.entries(cur.days).filter(([day]) => day >= keep));
    const counts = clientCounts(days[today]?.[id] ?? {});
    days[today] = { ...days[today], [id]: { ...counts, [client]: (counts[client] ?? 0) + 1 } };
    return { days };
  });
  return recorded;
}

// Totals per day and feature in `days` (what older phone apps read) and the split by device in `clients`.
export async function featureUse(now = new Date()): Promise<{ days: UseDays; clients: UseClients }> {
  if (!loadSettings().featureUse) return { days: {}, clients: {} };
  const from = daysAgo(now, KEEP_DAYS);
  const days: UseDays = {};
  const clients: UseClients = {};
  for (const [day, ids] of Object.entries((await store.read()).days)) {
    if (day < from) continue;
    clients[day] = Object.fromEntries(Object.entries(ids).map(([id, v]) => [id, clientCounts(v)]));
    days[day] = Object.fromEntries(Object.entries(clients[day]).map(([id, c]) => [id, countTotal(c)]));
  }
  return { days, clients };
}

export const clearFeatureUse = () => store.clear();

export async function recordRoute(id: unknown, client: unknown) {
  if (!loadSettings().featureUse) return { recorded: false };
  if (typeof id !== 'string' || !FEATURE_IDS.has(id)) return failed(400, 'Unknown feature');
  if (!isClient(client)) return failed(400, 'client must be phone, web or desktop');
  return { recorded: await recordFeature(id, client) };
}
