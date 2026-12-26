import type { Database } from 'bun:sqlite';
import { query, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { Account } from '../../../shared/protocol.js';
import { getMeta, setMeta } from './db.js';
import { ymd } from '../../../shared/util.js';
import { DAY } from '../../../shared/time.js';
import { KEEP_TRANSCRIPTS } from '../../../shared/node/transcripts.js';
import {
  configDir,
  guardLimit,
  limitedUntil,
  stopOnOverage,
  verifyLimit,
} from '../../../server/src/agent/claude/accounts.js';

// One run on the account, with no saved session or settings. It refuses at the usage limit and stops before extra usage.
const ASK_TIMEOUT_MS = 10 * 60_000;
const HALT_MS = 5_000;

// Every hub run adds its cost per model to a day row in meta, spend:YYYY-MM-DD, kept 30 days.
export type Spend = Record<string, { usd: number; tokens: number; runs: number }>;
const SPEND_DAYS = 30;
let ledger: Database | null = null;
export const trackSpend = (db: Database) => {
  ledger = db;
  return db;
};
const dayKey = (t: number) => `spend:${ymd(t)}`;
const jobKey = (t: number) => `jobspend:${ymd(t)}`;
type JobSpend = Record<string, { usd: number; runs: number }>;
type ModelUse = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD: number;
};

export function recordSpend(db: Database, models: Record<string, ModelUse>, now = Date.now(), jobId?: string) {
  const key = dayKey(now);
  const day: Spend = JSON.parse(getMeta(db, key) ?? '{}');
  for (const [model, u] of Object.entries(models)) {
    const row = day[model] ?? { usd: 0, tokens: 0, runs: 0 };
    day[model] = row;
    row.usd += u.costUSD;
    row.tokens += u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens;
    row.runs += 1;
  }
  setMeta(db, key, JSON.stringify(day));
  if (jobId) {
    const jobs: JobSpend = JSON.parse(getMeta(db, jobKey(now)) ?? '{}');
    const row = jobs[jobId] ?? { usd: 0, runs: 0 };
    jobs[jobId] = row;
    row.usd += Object.values(models).reduce((n, u) => n + u.costUSD, 0);
    row.runs += 1;
    setMeta(db, jobKey(now), JSON.stringify(jobs));
  }
  db.prepare("DELETE FROM meta WHERE key LIKE 'spend:%' AND key < ?").run(dayKey(now - SPEND_DAYS * DAY));
  db.prepare("DELETE FROM meta WHERE key LIKE 'jobspend:%' AND key < ?").run(jobKey(now - SPEND_DAYS * DAY));
}

export function spendSummary(db: Database, now = Date.now()) {
  const sum = (days: number) => {
    const by: Spend = {};
    for (let i = 0; i < days; i++) {
      const day: Spend = JSON.parse(getMeta(db, dayKey(now - i * DAY)) ?? '{}');
      for (const [model, r] of Object.entries(day)) {
        const row = by[model] ?? { usd: 0, tokens: 0, runs: 0 };
        by[model] = row;
        row.usd += r.usd;
        row.tokens += r.tokens;
        row.runs += r.runs;
      }
    }
    const models = Object.entries(by)
      .map(([model, r]) => ({ model, ...r }))
      .sort((a, b) => b.usd - a.usd);
    return { usd: models.reduce((n, m) => n + m.usd, 0), models };
  };
  const jobs: Record<string, number> = {};
  for (let i = 0; i < 7; i++) {
    const day: JobSpend = JSON.parse(getMeta(db, jobKey(now - i * DAY)) ?? '{}');
    for (const [id, r] of Object.entries(day)) jobs[id] = (jobs[id] ?? 0) + r.usd;
  }
  return { today: sum(1), week: { ...sum(7), jobs } };
}

// The MCP servers a run on the account loads, read once from the init message of a run stopped before any model call.
const loaded = new Map<Account, Promise<string[]>>();
function serversOf(account: Account, env: Record<string, string | undefined>) {
  let p = loaded.get(account);
  if (!p) {
    p = (async () => {
      const abortController = new AbortController();
      try {
        for await (const m of query({
          prompt: 'init',
          options: {
            persistSession: false,
            settingSources: [],
            settings: KEEP_TRANSCRIPTS,
            maxTurns: 1,
            abortController,
            env,
          },
        })) {
          if (m.type === 'system' && m.subtype === 'init') {
            abortController.abort();
            return [...new Set(m.tools.filter((t) => t.startsWith('mcp__')).map((t) => t.split('__')[1]))];
          }
        }
      } catch {
        // A run that cannot start lists no servers; the empty list is dropped below so the next call tries again.
      }
      return [];
    })();
    void p.then((s) => s.length || loaded.delete(account));
    loaded.set(account, p);
  }
  return p;
}

// A run that names its tools loads only the MCP servers those tools come from; each connector costs its tool
// definitions on every turn (Sentry alone is 73 tools). A run with canUseTool decides per call, so it keeps them all.
async function unusedServers(account: Account, options: Options, env: Record<string, string | undefined>) {
  if (!options.allowedTools || options.canUseTool) return [];
  const used = new Set([
    ...options.allowedTools.map((t) => t.split('__')[1]),
    ...Object.keys(options.mcpServers ?? {}),
  ]);
  return (await serversOf(account, env)).filter((s) => !used.has(s)).map((s) => `mcp__${s}`);
}

export function connectedServers(account: Account) {
  const dir = configDir(account);
  return serversOf(account, {
    // biome-ignore lint/style/noProcessEnv: the Claude process inherits the hub's environment
    ...process.env,
    MCP_CONNECTION_NONBLOCKING: '0',
    ...(dir && { CLAUDE_CONFIG_DIR: dir }),
  });
}

type Content = SDKUserMessage['message']['content'];

async function* message(content: Content): AsyncGenerator<SDKUserMessage> {
  yield { type: 'user', parent_tool_use_id: null, session_id: '', message: { role: 'user', content } };
}

export async function* ask(
  account: Account,
  prompt: Content,
  options: Options,
  timeoutMs = ASK_TIMEOUT_MS,
  jobId?: string,
  signal?: AbortSignal,
) {
  await verifyLimit(account);
  guardLimit(account);
  const dir = configDir(account);
  // Scans need the claude.ai connectors from the first turn, so the run waits for them to connect.
  const env = {
    // biome-ignore lint/style/noProcessEnv: the Claude process inherits the hub's environment
    ...process.env,
    MCP_CONNECTION_NONBLOCKING: '0',
    ...options.env,
    ...(dir && { CLAUDE_CONFIG_DIR: dir }),
  };
  const unused = await unusedServers(account, options, env);
  signal?.throwIfAborted();
  const abortController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, timeoutMs);
  const q = query({
    prompt: typeof prompt === 'string' ? prompt : message(prompt),
    options: {
      persistSession: false,
      settingSources: [],
      settings: KEEP_TRANSCRIPTS,
      ...options,
      disallowedTools: [...(options.disallowedTools ?? []), ...unused],
      abortController,
      env,
    },
  });
  // A run stopped from outside is interrupted first, so its cost is known, and killed when it does not end.
  const halt = () => {
    void q.interrupt().catch(() => {
      // The kill below ends a run that takes no interrupt.
    });
    setTimeout(() => abortController.abort(), HALT_MS).unref();
  };
  signal?.addEventListener('abort', halt, { once: true });
  let ended = false;
  const note = (m: { type: string }) => {
    if (m.type !== 'result') return;
    ended = true;
    const usage = (m as { modelUsage?: Record<string, ModelUse> }).modelUsage;
    if (!ledger || !usage) return;
    try {
      recordSpend(ledger, usage, Date.now(), jobId);
    } catch (err) {
      console.log(`spend: not recorded, ${String(err)}`);
    }
  };
  try {
    // Read by hand, not with for await, so a caller that stops early does not close the run before its cost is known.
    for (;;) {
      const r = await q.next();
      if (r.done) break;
      stopOnOverage(account, r.value);
      note(r.value);
      yield r.value;
    }
    if (timedOut) throw new Error(`Claude run timed out after ${Math.round(timeoutMs / 60_000)} min`);
  } catch (err) {
    if (timedOut) throw new Error(`Claude run timed out after ${Math.round(timeoutMs / 60_000)} min`);
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', halt);
    // A run stopped once its work was saved gets interrupted, and the result it then sends carries the cost.
    if (!ended && !timedOut) await settle(q, note);
    await q.return(undefined).catch(() => {
      // The run may already be closed; there is nothing left to clean up.
    });
  }
}

async function settle(q: ReturnType<typeof query>, note: (m: { type: string }) => void) {
  const drain = async () => {
    await q.interrupt();
    for (;;) {
      const r = await q.next();
      if (r.done) return;
      note(r.value);
      if (r.value.type === 'result') return;
    }
  };
  await Promise.race([
    drain().catch(() => {
      // An interrupt that fails leaves the cost unknown; the timeout below ends the wait either way.
    }),
    new Promise((r) => setTimeout(r, 10_000)),
  ]);
}

// since: when it began to wait, kept while one limit follows another.
export type Paused = { scan: string; reason: string; since: number; until: number };

const noted = new Map<string, number>();

// A scan skipped at the usage limit logs and records the pause once per limit mark, so the apps can show it.
export async function scanPaused(db: Database, account: Account, scan: string, now = Date.now()) {
  if (limitedUntil(account) <= now || !(await verifyLimit(account))) return false;
  const until = limitedUntil(account);
  const key = `paused:${scan}:${account}`;
  if (noted.get(key) !== until) {
    noted.set(key, until);
    console.log(
      `${scan}: paused, the ${account} Claude account is at its usage limit until ${new Date(until).toLocaleString()}`,
    );
    const before = JSON.parse(getMeta(db, key) ?? 'null') as Paused | null;
    const since = before && before.until > now ? (before.since ?? now) : now;
    const value: Paused = { scan, reason: 'Claude usage limit', since, until };
    setMeta(db, key, JSON.stringify(value));
  }
  return true;
}

export function pausedScans(db: Database, now = Date.now()): Paused[] {
  const rows = db.prepare("SELECT key, value FROM meta WHERE key LIKE 'paused:%' ORDER BY key DESC").all() as {
    key: string;
    value: string;
  }[];
  return rows
    .filter((r) => limitedUntil(r.key.split(':').at(-1) as Account) > now)
    .map((r) => JSON.parse(r.value) as Paused)
    .filter((p) => p.until > now);
}
