import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatEvent } from '../../../shared/protocol.js';
import type { ScanHealth } from '../../../shared/hub/types.js';
import { errText } from '../../../shared/util.js';
import { loadSettings } from '../settings.js';

const LOCAL_HUB = 'http://localhost:7790';
const HUB_AGENT = path.join(os.homedir(), 'Library/LaunchAgents/no.pradhan.assistant.plist');

// Whether this Mac runs the hub: its launch agent is installed.
export function hubRunsHere(plist = HUB_AGENT) {
  return existsSync(plist);
}

// biome-ignore lint/style/noProcessEnv: read per call; test-setup.ts pins it to a closed port
const pinnedHub = () => process.env.ASSISTANT_HUB;

export function hubBase() {
  const pinned = pinnedHub();
  if (pinned) return pinned;
  if (hubRunsHere()) return LOCAL_HUB;
  return loadSettings().hubUrl || LOCAL_HUB;
}

// The server of the Mac with the hub, '' on that Mac.
export function hubServer(hub = hubBase()) {
  const host = new URL(hub).hostname;
  return ['localhost', '127.0.0.1', '[::1]'].includes(host) ? '' : `http://${host}:7777`;
}

export function hubConfigured(plist = HUB_AGENT) {
  return Boolean(pinnedHub() || hubRunsHere(plist) || loadSettings().hubUrl);
}

type Param = { name: string; mode: 'always'; fallback: string } | { name: string; mode: 'flag' | 'positive' };
type Route = { timeout: number; body?: boolean; params?: Param[] | 'all' };

const always = (name: string, fallback = ''): Param => ({ name, mode: 'always', fallback });
const flag = (name: string): Param => ({ name, mode: 'flag' });

const ROUTES: Record<string, Route> = {
  'GET /changes': { timeout: 30_000, params: [always('since', '0'), flag('full')] },
  'GET /transcripts/search': { timeout: 30_000, params: 'all' },
  'GET /transcript': { timeout: 30_000, params: 'all' },
  'GET /debug': { timeout: 30_000 },
  'GET /autopilot': { timeout: 30_000 },
  'GET /history': { timeout: 30_000, params: [always('who')] },
  'POST /sync': { timeout: 30_000, body: true },
  'POST /parse': { timeout: 30_000, body: true },
  'POST /photo': { timeout: 60_000, body: true },
  'POST /autopilot': { timeout: 30_000, body: true },
  'POST /autopilot/leave': { timeout: 30_000, params: [always('id')] },
  'POST /calendar/block': { timeout: 120_000, body: true },
  'POST /transcripts': { timeout: 300_000, body: true },
  'POST /slack/reply': { timeout: 120_000, body: true, params: [always('id'), flag('edited')] },
  'POST /slack/ask': { timeout: 120_000, body: true, params: [always('id')] },
  'POST /draft/change': { timeout: 90_000, body: true },
  'POST /gmail/reply': { timeout: 120_000, body: true },
  'POST /slack/skip': { timeout: 30_000, params: [always('id')] },
  'POST /slack/summary': { timeout: 300_000 },
  'POST /scan': { timeout: 300_000, params: [always('name'), flag('dry')] },
  'POST /push': { timeout: 30_000, body: true },
  'POST /push/remove': { timeout: 30_000, body: true },
  'POST /calendar': { timeout: 300_000, params: [{ name: 'fresh', mode: 'positive' }] },
};

function query(params: Param[], search: URLSearchParams): string {
  const pairs: string[] = [];
  for (const p of params) {
    const value = search.get(p.name);
    if (p.mode === 'always') pairs.push(`${p.name}=${encodeURIComponent(value ?? p.fallback)}`);
    else if (p.mode === 'flag') {
      if (value === '1') pairs.push(`${p.name}=1`);
    } else if (Number.isFinite(Number(value)) && Number(value) > 0) pairs.push(`${p.name}=${Number(value)}`);
  }
  return pairs.length ? `?${pairs.join('&')}` : '';
}

// The hub's JSON goes through as text: a sync page of a thousand rows is not parsed and serialised again here.
export async function assistantRoute(
  method: string,
  url: URL,
  body: () => Promise<string>,
): Promise<{ status: number; text: string }> {
  const route = url.pathname.slice('/api/assistant'.length);
  const key = `${method} ${route}`;
  const entry = Object.hasOwn(ROUTES, key) ? ROUTES[key] : undefined;
  if (!entry) return { status: 404, text: JSON.stringify({ error: 'Not found' }) };
  const target = `${route}${entry.params === 'all' ? url.search : query(entry.params ?? [], url.searchParams)}`;
  const init: RequestInit = { signal: AbortSignal.timeout(entry.timeout) };
  if (method === 'POST') init.method = 'POST';
  if (entry.body) {
    init.headers = { 'content-type': 'application/json' };
    init.body = await body();
  }
  try {
    const resp = await fetch(`${hubBase()}${target}`, init);
    const text = await resp.text();
    const isJson = /\bjson\b/.test(resp.headers.get('content-type') ?? '') && text.trim().length > 0;
    return {
      status: resp.status,
      text: isJson ? text : JSON.stringify({ error: `Mordin returned HTTP ${resp.status}` }),
    };
  } catch (err) {
    return { status: 502, text: JSON.stringify({ error: `Assistant hub unreachable: ${errText(err)}` }) };
  }
}

export type HubRow = { id: string; profile: 'work' | 'personal'; deleted: boolean; updated_at: number } & Record<
  string,
  unknown
>;
export type HubChange = {
  table: string;
  id: string;
  profile: 'work' | 'personal';
  updated_at: number;
  fields: Record<string, string | number | null>;
};

const rows = new Map<string, Map<string, HubRow>>();
let since = 0;

let syncing: Promise<void> | null = null;

// The hub's rows by table, pulled since the last call. Calls at the same time share one pull.
export async function hubRows(table: string): Promise<HubRow[]> {
  syncing ??= pull().finally(() => (syncing = null));
  await syncing;
  return mirrored(table);
}

export const mirrored = (table: string): HubRow[] => [...(rows.get(table)?.values() ?? [])].filter((r) => !r.deleted);

const KEPT = new Set(['items', 'meetings', 'actions', 'jobs', 'pages', 'facts']);

export function applyHubChanges(
  into: Map<string, Map<string, HubRow>>,
  changes: {
    table: string;
    id: string;
    profile: HubRow['profile'];
    deleted: boolean;
    updated_at: number;
    fields: Record<string, unknown>;
  }[],
) {
  for (const c of changes) {
    if (!KEPT.has(c.table)) continue;
    const key = `${c.profile}:${c.id}`;
    if (c.deleted) into.get(c.table)?.delete(key);
    else {
      let table = into.get(c.table);
      if (!table) {
        table = new Map();
        into.set(c.table, table);
      }
      table.set(key, { ...c.fields, id: c.id, profile: c.profile, deleted: false, updated_at: c.updated_at });
    }
  }
}

type Page = { version: number; hasMore: boolean; changes: Parameters<typeof applyHubChanges>[1]; hub?: string | null };

let hubId: string | null = null;

// A different hub (a restore from backup, a move to another Mac) has other rows and versions, so the mirror drops its
// rows and pulls again from 0; returns false then. The same hub restored with a lower head answers from 0, so a reply
// below the asked version starts the mirror over from that page.
function applyPage(r: Page, asked: number) {
  if (r.hub && hubId && r.hub !== hubId) {
    hubId = r.hub;
    rows.clear();
    since = 0;
    return false;
  }
  hubId = r.hub ?? hubId;
  if (r.version < asked) rows.clear();
  applyHubChanges(rows, r.changes);
  since = r.version;
  return true;
}

const BUSY_WAITS = [100, 300, 900];

// A locked hub database answers 503 (HUB-09); the call is tried again a few times before the reply goes back. A
// repeated push is safe: the hub drops a field whose time is not newer than the stored one, and a 503 wrote nothing.
async function hubFetch(path: string, init: RequestInit = {}, timeout = 15_000): Promise<Response> {
  const send = () => fetch(`${hubBase()}${path}`, { ...init, signal: AbortSignal.timeout(timeout) });
  let resp = await send();
  for (const wait of BUSY_WAITS) {
    if (resp.status !== 503) break;
    await Bun.sleep(wait);
    resp = await send();
  }
  return resp;
}

async function pull() {
  for (;;) {
    const asked = since;
    const resp = await hubFetch(`/changes?since=${asked}`);
    if (!resp.ok) throw new Error(`Mordin returned HTTP ${resp.status}`);
    const r = (await resp.json()) as Page;
    if (!applyPage(r, asked)) continue;
    if (!r.hasMore) break;
    if (r.version === asked) throw new Error('Mordin did not advance the sync version');
  }
}

export async function hubGet<T>(path: string): Promise<T> {
  const resp = await hubFetch(path);
  if (!resp.ok) {
    const body = (await resp.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof body?.error === 'string' ? body.error : `Mordin returned HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

const HEALTH_TIMEOUT = 5_000;

// How the hub's scans went, with no rows: the changes asked for start at the hub's own version.
export async function hubScans(): Promise<{ scans: ScanHealth[]; paused: string[] }> {
  const get = async <T>(path: string) => {
    const resp = await hubFetch(path, {}, HEALTH_TIMEOUT);
    if (!resp.ok) throw new Error(`Mordin returned HTTP ${resp.status}`);
    return (await resp.json()) as T;
  };
  const { version } = await get<{ version: number }>('/health');
  const r = await get<{ scans?: ScanHealth[]; paused?: { scan: string }[] }>(`/changes?since=${version}&full=1`);
  return { scans: r.scans ?? [], paused: (r.paused ?? []).map((p) => p.scan) };
}

export async function hubPush(changes: HubChange[]) {
  const asked = since;
  const resp = await hubFetch('/sync', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ since: asked, changes, app: 'chat' }),
  });
  if (!resp.ok) throw new Error(`Mordin returned HTTP ${resp.status}: ${await resp.text()}`);
  // The reply holds the hub's changes since the mirror's version, so the mirror keeps them.
  applyPage((await resp.json()) as Page, asked);
}

// Tells the hub which claims a chat was shown; the use count only feeds the stale rule, so a failure is dropped.
export function hubUsed(profile: string, ids: string[]) {
  if (!ids.length) return;
  void fetch(`${hubBase()}/wiki/used`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profile, ids }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => undefined);
}

const LEARN_EVENTS = 60;
const LEARN_CHARS = 2000;

export const learnEvents = (events: ChatEvent[]) =>
  events
    .flatMap((e) =>
      e.kind === 'user' || e.kind === 'assistant'
        ? [{ id: e.id, kind: e.kind, text: e.text.slice(0, LEARN_CHARS), at: e.at }]
        : [],
    )
    .slice(-LEARN_EVENTS);

export async function hubLearn(post: {
  chat: string;
  title: string;
  folder: string;
  profile: string;
  events: ReturnType<typeof learnEvents>;
  scripted: boolean;
}) {
  const resp = await fetch(`${hubBase()}/wiki/learn`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(post),
    signal: AbortSignal.timeout(10 * 60_000),
  });
  if (!resp.ok) throw new Error(`Mordin returned HTTP ${resp.status}: ${await resp.text()}`);
}
