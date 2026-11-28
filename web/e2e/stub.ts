// Stands in for the AgentView server and the hub during the e2e suite: Vite proxies /api here (AV_PORT).
import chat from './fixtures/chat.json';
import diagram from './fixtures/diagram.json';
import earlier from './fixtures/earlier.json';
import finance from './fixtures/finance.json';
import live from './fixtures/live.json';
import sessions from './fixtures/sessions.json';
import spawned from './fixtures/spawned.json';

const PORT = Number(process.env.STUB_PORT ?? 7788);
const enc = new TextEncoder();

// Fixture times are offsets from the first prompt, which the stub places a minute ago.
const shift = <T extends { at: number }>(events: T[], base: number) => events.map((e) => ({ ...e, at: base + e.at }));

// ?chat=c3 opens a finished chat whose reply has mermaid diagrams (valid, broken, wide).
function initMessages(id: string | null) {
  const base = Date.now() - 60_000;
  const state = id === 'c3' ? diagram : chat;
  return [
    { type: 'init', state: { ...state, events: shift(state.events, base) }, boot: 1 },
    { type: 'live', chats: live.map((c) => ({ ...c, lastActive: Date.now() })) },
    { type: 'runs', runs: [buildRun(base)] },
    { type: 'attention', items: [] },
  ];
}

// A running build on the open chat, so its header shows the task line.
const buildRun = (at: number) => ({
  id: 'r1', kind: 'build', sessionId: 's1', chatId: 'c1', title: 'Build', what: '', startedAt: at, endedAt: null, state: 'running', why: '',
  round: 3, max: 9, nextAt: null, rounds: [], needsYou: false, phase: 'task', progress: '2 of 9',
  task: 'Clean up the session list (user, 27 Nov 21:52, compare the list in the reference shots): (1) a chat subtitle shows a helper branch, (2) idle rows need a ring dot, (3) build rows show Running',
});

const frame = (m: unknown) => enc.encode(`data: ${JSON.stringify(m)}\n\n`);

// The stream stays open after the init, as the server's does.
function events(id: string | null) {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode('retry: 60000\n\n'));
      for (const m of initMessages(id)) c.enqueue(frame(m));
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
}

const json = (body: unknown) => Response.json(body);

const branchDiff = {
  files: [{ path: 'src/login.ts', additions: 3, deletions: 1 }],
  diff: 'diff --git a/src/login.ts b/src/login.ts\n--- a/src/login.ts\n+++ b/src/login.ts\n@@ -1,3 +1,5 @@\n-const ttl = 60;\n+const ttl = 3600;\n+const user = find(id);\n+return user;\n',
};

const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

// Accounts updated an hour ago (the second with a failed sync), holdings dated today and weekly values over the last 400 days.
function marketPage() {
  const at = Date.now() - 3_600_000;
  const gauge = (symbol: string, last: number, dayAbs: number) => ({ symbol, last, dayAbs, at });
  const quote = (symbol: string, last: number, dayAbs: number, dayPct: number, ytdPct: number) => ({ symbol, last, at, dayAbs, dayPct, ytdPct, high52: null, low52: null, divYield: null, hv: null, iv: null });
  return {
    watchlist: [], earnings: {}, options: {}, closes: {}, syncing: false,
    gauges: { VIX9D: gauge('VIX9D', 19.4, 1.2), VIX: gauge('VIX', 18.1, 0.6), VIX3M: gauge('VIX3M', 18.9, 0.2), VIX6M: gauge('VIX6M', 19.8, -0.1) },
    quotes: { SPY: quote('SPY', 598.2, -3.4, -0.56, 18.4), QQQ: quote('QQQ', 512.7, 2.1, 0.41, 21.9) },
    sync: { lastRun: at },
  };
}

function financePage() {
  const now = Date.now();
  const day = 86_400_000;
  const accounts = finance.accounts.map((a, i) => ({ ...a, updatedAt: now - (i ? 3 : 0) * day - 3_600_000, ...(a.lastError ? { lastError: { ...a.lastError, at: now - 3_600_000 } } : {}) }));
  const snapshots = Array.from({ length: 58 }, (_, w) => w).flatMap((w) => [
    { accountId: 'U1234567', day: ymd(now - (57 - w) * 7 * day), valueNok: Math.round(300_000 + w * 1_200 + Math.sin(w / 3) * 15_000) },
    { accountId: 'ASK', day: ymd(now - (57 - w) * 7 * day), valueNok: Math.round(90_000 + w * 600) },
  ]);
  return { ...finance, accounts, holdings: finance.holdings.map((h) => ({ ...h, day: ymd(now) })), snapshots, syncing: false };
}

const GET: Record<string, (u: URL) => unknown> = {
  '/api/chat/events': () => ({ ...earlier, events: shift(earlier.events, Date.now() - 60_000) }),
  '/api/chat/spawned': (u) => (u.searchParams.get('session') === 's1' ? spawned : []),
  '/api/chat/subchats': () => [],
  '/api/assistant/changes': () => ({ version: 1, changes: [] }),
  '/api/assistant/autopilot': () => ({
    config: { enabled: false, dry_run: false, away: { from: '', to: '', backup: '', note: '' }, escalate: [], manager: '', dms: false, min_confidence: 0.8, model: 'sonnet' },
    mode: 'off', watched: [], covered: [], push: { from: 0, to: 0 }, texts: null, scan: null, cost: null, replies: [],
  }),
  '/api/sessions/seen': () => ({}),
  '/api/sessions': () => sessions.chats.map((c) => ({ ...c, lastModified: Date.now() - 3_600_000 })),
  '/api/repos': () => sessions.repos,
  '/api/git/status': () => ({
    branch: 'fix-login', ahead: 2, behind: 0, hashes: { 'w:src/login.ts': 'a1', 's:src/session/a-rather-long-folder-name/store.ts': 'b2' },
    files: [{ path: 'src/login.ts', status: 'M', staged: false }, { path: 'src/session/a-rather-long-folder-name/store.ts', status: 'A', staged: true }],
  }),
  '/api/git/branches': () => ({ branches: ['main', 'fix-login'], base: 'main' }),
  '/api/git/branch': () => ({ ...branchDiff, base: 'main', commits: [{ hash: 'abc1234', subject: 'Keep the user signed in for an hour after login', at: Date.now() - 3_600_000 }, { hash: 'def5678', subject: 'Add a test', at: Date.now() - 7_200_000 }] }),
  '/api/git/show': () => branchDiff,
  '/api/gh/prs': () => [{ number: 6, title: 'Test PR', author: 'me', branch: 'fix-login', draft: true, review: '', checks: 'failure', updatedAt: '', url: 'https://github.com/o/r/pull/6', sha: '', additions: 3, deletions: 2, mine: true, reviewRequested: false }],
  '/api/finance': financePage,
  '/api/finance/market': marketPage,
  '/api/settings': () => ({ deploy: false, accountLabels: { main: 'Account 1', alt: 'Account 2', alt2: 'Account 3' } }),
};

Bun.serve({
  port: PORT,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === '/api/events') return events(u.searchParams.get('chat'));
    if (u.pathname === '/api/cmd' || u.pathname === '/api/assistant/sync') return json({ ok: true, version: 1, changes: [] });
    if (u.pathname === '/api/finance/sync') return json({ syncing: false, message: 'Synced less than 10 minutes ago' });
    const get = GET[u.pathname];
    if (get) return json(get(u));
    if (process.env.STUB_LOG) console.error('stub: unhandled, answered []', req.method, u.pathname);
    return json([]);
  },
});

console.log(`e2e stub on :${PORT}`);
