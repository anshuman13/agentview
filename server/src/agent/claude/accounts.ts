import os from 'node:os';
import { KEEP_TRANSCRIPTS } from '../../../../shared/node/transcripts.js';
import path from 'node:path';
import { mkdirSync, statSync } from 'node:fs';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { ACCOUNT_NOTE, type Account } from '../../../../shared/protocol.js';
import { readJsonSync, writeJsonSync } from '../../../../shared/node/json.js';
import { pidLock } from '../../../../shared/node/pidLock.js';
import { STATE_DIR } from '../../config.js';
import { profileOf } from '../../settings.js';

const DIRS: Partial<Record<Account, string>> = {
  // biome-ignore lint/style/noProcessEnv: test-setup.ts and sandbox.sh set it before any import
  alt: process.env.AGENTVIEW_ALT_CLAUDE || path.join(os.homedir(), '.claude-alt'),
  // biome-ignore lint/style/noProcessEnv: test-setup.ts and sandbox.sh set it before any import
  alt2: process.env.AGENTVIEW_ALT2_CLAUDE || path.join(os.homedir(), '.claude-alt2'),
};
const ORDER: Account[] = ['main', 'alt', 'alt2'];
const AUTO = ORDER.filter((a) => !ACCOUNT_NOTE[a]);
// bun test only preloads test-setup.ts from a folder with a bunfig.toml; elsewhere tests would delete live state.
// biome-ignore lint/style/noProcessEnv: the guard that refuses tests without test-setup.ts
if (process.env.NODE_ENV === 'test' && !process.env.AGENTVIEW_LIMITS_DIR)
  throw new Error('Run bun test from the repo root or server/, so test-setup.ts isolates ~/.mekk');
const LIMITS = path.join(STATE_DIR, 'limits.json');
const CHATS = path.join(STATE_DIR, 'chat-accounts.json');

type Limits = Partial<Record<Account, number>>;

// Until when each account is out of usage, kept across restarts. The hub marks limits in the same file, so it is read
// each time. The in-memory copy holds only marks whose write failed, so a limit the other process clears stays cleared.
const limited: Limits = {};
const limits = (): Limits => readJsonSync<Limits | null>(LIMITS, null) ?? {};
export const limitedUntil = (a: Account) => Math.max(limits()[a] ?? 0, limited[a] ?? 0);

// An extra account counts once it is logged in. The file is large, so it is read again only when it changes.
const seen = new Map<Account, { mtime: number; value: boolean }>();
export function loggedIn(a: Account) {
  const dir = DIRS[a];
  if (!dir) return true;
  const file = path.join(dir, '.claude.json');
  let mtime = 0;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    // No file yet: the account is not logged in.
  }
  let entry = seen.get(a);
  if (mtime !== entry?.mtime) {
    entry = {
      mtime,
      value: Boolean(mtime && readJsonSync<{ oauthAccount?: unknown } | null>(file, null)?.oauthAccount),
    };
    seen.set(a, entry);
  }
  return entry.value;
}

export const loggedInAccounts = () => ORDER.filter(loggedIn);

export const configDir = (a: Account) => DIRS[a];
export const configDirs = () => Object.values(DIRS);

const usable = (a: Account, now: number) => loggedIn(a) && limitedUntil(a) <= now;

const save = (file: string, data: unknown) => {
  try {
    writeJsonSync(file, data);
    return true;
  } catch {
    return false;
  }
};

const LOCK_WAIT_MS = 500;
const pause = new Int32Array(new SharedArrayBuffer(4));

// Each write holds `limits.json.lock` (as jsonFile updates do), rereads the file and changes one key, so a mark the
// other process writes meanwhile survives. The callers are sync, so the wait is too; a lock still held after it
// counts as a failed write and the mark stays in memory.
const saveLimit = (a: Account, until: number | undefined) => {
  const lock = pidLock(`${LIMITS}.lock`);
  const end = Date.now() + LOCK_WAIT_MS;
  try {
    mkdirSync(STATE_DIR, { recursive: true });
    while (!lock.lock()) {
      if (Date.now() > end) return false;
      Atomics.wait(pause, 0, 0, 5);
    }
  } catch {
    return false;
  }
  try {
    const { [a]: _, ...rest } = limits();
    return save(LIMITS, until === undefined ? rest : { ...rest, [a]: until });
  } finally {
    lock.unlock();
  }
};

// Returns whether the mark reached `limits.json`; false means it is kept in this process's memory only.
export function markLimited(a: Account, until: number) {
  const saved = saveLimit(a, until);
  if (saved) delete limited[a];
  else limited[a] = until;
  return saved;
}

export const isLimited = (a: Account, now = Date.now()) => limitedUntil(a) > now;

function clearLimit(a: Account) {
  delete limited[a];
  saveLimit(a, undefined);
}

type Window = { utilization: number | null } | null | undefined;
type Windows = {
  five_hour?: Window;
  seven_day?: Window;
  seven_day_opus?: Window;
  seven_day_sonnet?: Window;
  seven_day_oauth_apps?: Window;
  model_scoped?: Window[];
};
type LiveUsage = { rate_limits?: Windows | null };

const under = (w: Window) => w?.utilization != null && w.utilization < 100;

// A mark can come from a per-model weekly limit, so any full window keeps it.
const free = (r: Windows | null | undefined) =>
  !!r &&
  under(r.five_hour) &&
  under(r.seven_day) &&
  ![r.seven_day_opus, r.seven_day_sonnet, r.seven_day_oauth_apps, ...(r.model_scoped ?? [])].some(
    (w) => (w?.utilization ?? 0) >= 100,
  );

// The account's live usage, read from a CLI that gets no prompt, so the check itself uses none.
export async function liveUsage(a: Account) {
  assertSubscriptionEnv();
  const dir = configDir(a);
  let stop = () => {
    // Replaced by the resolve of the promise below.
  };
  const stopped = new Promise<void>((r) => (stop = r));
  // biome-ignore lint/correctness/useYield: the prompt stream yields nothing and ends when stop() runs
  async function* noPrompt() {
    await stopped;
  }
  const q = query({
    prompt: noPrompt(),
    options: {
      persistSession: false,
      settingSources: [],
      settings: KEEP_TRANSCRIPTS,
      // biome-ignore lint/style/noProcessEnv: the Claude CLI inherits the server's environment
      env: { ...process.env, ...(dir && { CLAUDE_CONFIG_DIR: dir }) },
    },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>(
      (_, reject) => (timer = setTimeout(() => reject(new Error('Usage check timed out')), 20_000)),
    );
    return await Promise.race([
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
    stop();
    q.close();
  }
}

const checked = new Map<Account, number>();
const checking = new Map<Account, Promise<boolean>>();

// A limit mark can be wrong, so live usage confirms it at most every 5 minutes; a mark with every window under 100% is cleared. A failed check keeps the mark.
export function verifyLimit(a: Account, check: (a: Account) => Promise<LiveUsage> = liveUsage): Promise<boolean> {
  if (!isLimited(a)) return Promise.resolve(false);
  const now = Date.now();
  if (now - (checked.get(a) ?? -Infinity) < 5 * 60_000) return checking.get(a) ?? Promise.resolve(isLimited(a));
  checked.set(a, now);
  const until = limitedUntil(a);
  const run = check(a)
    .then((u) => {
      if (free(u.rate_limits) && limitedUntil(a) === until) clearLimit(a);
    })
    .catch(() => {
      // A failed check keeps the mark.
    })
    .then(() => isLimited(a))
    .finally(() => checking.delete(a));
  checking.set(a, run);
  return run;
}

type RateLimitMessage = {
  type: string;
  rate_limit_info?: { status?: string; isUsingOverage?: boolean; overageInUse?: boolean; resetsAt?: number };
};

const usingOverage = (m: RateLimitMessage) => !!(m.rate_limit_info?.isUsingOverage || m.rate_limit_info?.overageInUse);

// A refused request (session, weekly or model limit) counts as hitting the limit until the window resets. Extra usage
// is never used, so an event that reports it counts too.
export function limitEventUntil(m: RateLimitMessage, now = Date.now()) {
  const r = m.type === 'rate_limit_event' ? m.rate_limit_info : undefined;
  if (!r || (r.status !== 'rejected' && !usingOverage(m))) return null;
  return r.resetsAt ? r.resetsAt * 1000 : now + 5 * 3600_000;
}

export const limitEventText = (m: RateLimitMessage, label: string) =>
  usingOverage(m)
    ? `Stopped before using extra usage on the ${label} account`
    : `The ${label} account hit its usage limit`;

export function guardLimit(a: Account) {
  if (isLimited(a)) throw new Error('The Claude account is at its usage limit');
}

export function stopOnOverage(a: Account, m: RateLimitMessage) {
  const until = limitEventUntil(m);
  if (!until) return;
  markLimited(a, until);
  throw new Error(usingOverage(m) ? 'Stopped before using extra usage' : 'The Claude account is at its usage limit');
}

export function otherAccount(a: Account, now = Date.now()): Account | null {
  const i = AUTO.indexOf(a);
  return [...AUTO.slice(i + 1), ...AUTO.slice(0, i)].find((o) => o !== a && usable(o, now)) ?? null;
}

export const freshAccount = (cwd: string, now = Date.now()): Account => {
  const a: Account = profileOf(cwd) === 'personal' || !loggedIn('alt') ? 'main' : 'alt';
  return usable(a, now) ? a : (otherAccount(a, now) ?? a);
};

// The account each chat was last on, so a reopened chat goes back to it.
const chatAccounts: Record<string, Account> = readJsonSync<Record<string, Account> | null>(CHATS, null) ?? {};

export const chatAccount = (sessionId: string): Account | undefined => chatAccounts[sessionId];

// Whether any chat ran on the account. The agent host writes the file, so it is read again.
export const accountUsed = (a: Account) =>
  Object.values(readJsonSync<Record<string, Account> | null>(CHATS, null) ?? {}).includes(a);

export function rememberAccount(sessionId: string, a: Account) {
  if (chatAccounts[sessionId] === a) return;
  chatAccounts[sessionId] = a;
  save(CHATS, chatAccounts);
}

export function forgetAccount(sessionId: string) {
  if (!chatAccounts[sessionId]) return;
  delete chatAccounts[sessionId];
  save(CHATS, chatAccounts);
}

export const reopenAccount = (sessionId: string | undefined, cwd: string, now = Date.now()): Account => {
  const a = sessionId ? chatAccounts[sessionId] : undefined;
  return a && usable(a, now) ? a : freshAccount(cwd, now);
};

// Unlike loggedIn, this also reads the main account's own login.
export function signedIn(account: Account) {
  // biome-ignore lint/style/noProcessEnv: match the main CLI profile directory
  const dir = configDir(account) ?? process.env.CLAUDE_CONFIG_DIR ?? os.homedir();
  return Boolean(readJsonSync<{ oauthAccount?: unknown } | null>(path.join(dir, '.claude.json'), null)?.oauthAccount);
}

export function assertSubscriptionAccount(account: Account) {
  if (!signedIn(account)) throw new Error('Claude subscription login unavailable');
}

export function assertSubscriptionEnv() {
  // biome-ignore lint/style/noProcessEnv: reject inherited API credentials before any SDK query
  const env = process.env;
  if (
    env.ANTHROPIC_API_KEY ||
    env.ANTHROPIC_AUTH_TOKEN ||
    env.ANTHROPIC_BASE_URL ||
    env.CLAUDE_CODE_USE_BEDROCK ||
    env.CLAUDE_CODE_USE_VERTEX ||
    env.CLAUDE_CODE_USE_FOUNDRY
  )
    throw new Error('Conflicting Claude credentials');
}
