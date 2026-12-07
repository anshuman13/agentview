import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, spyOn, vi } from 'bun:test';
import * as json from '../../../../shared/node/json.js';
import { setSystemTime } from '../../../../testing.js';

const dir = process.env.AGENTVIEW_LIMITS_DIR ?? mkdtempSync(path.join(os.tmpdir(), 'accounts-'));
process.env.AGENTVIEW_LIMITS_DIR = dir;
const HOME = `${os.homedir()}/workspace_personal/app`;
const WORK = `${os.homedir()}/workspace/app`;

const {
  freshAccount,
  isLimited,
  loggedIn,
  loggedInAccounts,
  markLimited,
  otherAccount,
  limitEventUntil,
  rememberAccount,
  reopenAccount,
  stopOnOverage,
  verifyLimit,
} = await import('./accounts.js');

describe('accounts', () => {
  it('falls back to the second account only once it is logged in and has usage left', () => {
    expect(loggedIn('alt')).toBe(false);
    expect(otherAccount('main', 1000)).toBe(null);
    mkdirSync(`${dir}/alt`, { recursive: true });
    writeFileSync(`${dir}/alt/.claude.json`, JSON.stringify({ oauthAccount: { emailAddress: 'a@b.c' } }));
    expect(loggedIn('alt')).toBe(true);
    expect(otherAccount('main', 1000)).toBe('alt');
    expect(freshAccount(HOME, 1000)).toBe('main');
    markLimited('main', 5000);
    expect(freshAccount(HOME, 1000)).toBe('alt');
    expect(freshAccount(HOME, 6000)).toBe('main');
    markLimited('alt', 5000);
    expect(otherAccount('main', 1000)).toBe(null);
    expect(otherAccount('alt', 6000)).toBe('main');
    expect(isLimited('alt', 1000)).toBe(true);
    expect(isLimited('alt', 6000)).toBe(false);
  });

  it('never falls back to a hand-picked account', () => {
    mkdirSync(`${dir}/alt2`, { recursive: true });
    writeFileSync(`${dir}/alt2/.claude.json`, JSON.stringify({ oauthAccount: { emailAddress: 'a@b.c' } }));
    expect(loggedInAccounts()).toEqual(['main', 'alt', 'alt2']);
    expect(otherAccount('main', 1000)).toBe(null);
    expect(freshAccount(HOME, 1000)).toBe('main');
    expect(otherAccount('alt2', 6000)).toBe('main');
    expect(otherAccount('main', 6000)).toBe('alt');
    rmSync(`${dir}/alt2`, { recursive: true });
    expect(loggedInAccounts()).toEqual(['main', 'alt']);
  });

  it('starts a work folder on the work account', () => {
    expect(freshAccount(WORK, 6000)).toBe('alt');
    expect(freshAccount(HOME, 6000)).toBe('main');
  });

  it('reopens a chat on the account it was on while that one has usage left', () => {
    rememberAccount('s1', 'alt');
    expect(reopenAccount('s1', HOME, 6000)).toBe('alt');
    expect(reopenAccount('s2', HOME, 6000)).toBe('main');
    expect(reopenAccount('s1', HOME, 1000)).toBe('main');
    rememberAccount('s1', 'main');
    expect(reopenAccount('s1', HOME, 6000)).toBe('main');
  });

  it('counts extra usage as hitting the limit', () => {
    expect(limitEventUntil({ type: 'rate_limit_event', rate_limit_info: { isUsingOverage: false } })).toBe(null);
    expect(limitEventUntil({ type: 'assistant' })).toBe(null);
    expect(
      limitEventUntil({ type: 'rate_limit_event', rate_limit_info: { isUsingOverage: true, resetsAt: 1_900_000_000 } }),
    ).toBe(1_900_000_000_000);
    expect(limitEventUntil({ type: 'rate_limit_event', rate_limit_info: { overageInUse: true } }, 1000)).toBe(
      1000 + 5 * 3600_000,
    );
  });

  it('counts a refused request as hitting the limit, weekly and model limits too', () => {
    expect(
      limitEventUntil({
        type: 'rate_limit_event',
        rate_limit_info: { status: 'rejected', resetsAt: 1_900_000_000 },
      }),
    ).toBe(1_900_000_000_000);
    expect(limitEventUntil({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning' } })).toBe(null);
    expect(() =>
      stopOnOverage('alt', { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 10 } }),
    ).toThrow('The Claude account is at its usage limit');
    expect(isLimited('alt', 9000)).toBe(true);
  });

  it('keeps limits another process wrote', () => {
    writeFileSync(`${dir}/limits.json`, JSON.stringify({ alt: 9000 }));
    expect(otherAccount('main', 7000)).toBe(null);
    markLimited('main', 8000);
    expect(JSON.parse(readFileSync(`${dir}/limits.json`, 'utf8'))).toEqual({ main: 8000, alt: 9000 });
  });

  it('clears a limit mark only when live usage shows every window under 100%', async () => {
    const soon = Date.now() + 3600_000;
    const usage = (five: number, week: number) => ({
      rate_limits: { five_hour: { utilization: five }, seven_day: { utilization: week } },
    });
    markLimited('main', soon);
    const fail = vi.fn(async () => Promise.reject(new Error('timed out')));
    expect(await verifyLimit('main', fail)).toBe(true);
    const free = vi.fn(async () => usage(10, 20));
    expect(await verifyLimit('main', free)).toBe(true);
    expect(free).not.toHaveBeenCalled();
    markLimited('alt', soon);
    expect(await verifyLimit('alt', async () => usage(100, 20))).toBe(true);
    setSystemTime(Date.now() + 6 * 60_000);
    expect(
      await verifyLimit('alt', async () => ({
        rate_limits: { ...usage(10, 20).rate_limits, seven_day_opus: { utilization: 100 } },
      })),
    ).toBe(true);
    setSystemTime(Date.now() + 6 * 60_000);
    expect(await verifyLimit('alt', free)).toBe(false);
    expect(isLimited('alt')).toBe(false);
    expect(JSON.parse(readFileSync(`${dir}/limits.json`, 'utf8')).alt).toBeUndefined();
    setSystemTime();
  });
});

describe('limits shared by two processes', () => {
  it('a limit one process clears is cleared for the other', async () => {
    // A query string gives a second module instance, as the hub has its own copy beside the server's.
    const other = './accounts.js?other';
    const b = (await import(other)) as typeof import('./accounts.js');
    markLimited('alt2', Date.now() + 7 * 86_400_000);
    expect(b.isLimited('alt2')).toBe(true);
    const rate_limits = { five_hour: { utilization: 10 }, seven_day: { utilization: 20 } };
    expect(await b.verifyLimit('alt2', async () => ({ rate_limits }))).toBe(false);
    expect(isLimited('alt2')).toBe(false);
  });

  it('keeps a mark the other process writes between its read and write', async () => {
    const b = (await import('./accounts.js?lock' as string)) as typeof import('./accounts.js');
    const until = Date.now() + 3_600_000;
    const write = json.writeJsonSync;
    let first = true;
    const spy = spyOn(json, 'writeJsonSync').mockImplementation((file, data) => {
      // A has read the file and is about to write it; B marks an account now.
      if (first) {
        first = false;
        b.markLimited('alt', until);
      }
      write(file, data);
    });
    try {
      markLimited('main', until);
    } finally {
      spy.mockRestore();
    }
    expect(isLimited('main')).toBe(true);
    expect(b.isLimited('alt')).toBe(true);
  });

  it('keeps both marks when two real processes mark at once', async () => {
    // Two bun processes, each with its own pidLock `held` map, pid and memory fallback, as the server and hub are.
    const tmp = mkdtempSync(path.join(os.tmpdir(), 'limits-2p-'));
    const child = path.join(tmp, 'marker.ts');
    writeFileSync(
      child,
      `import { markLimited } from '${path.join(import.meta.dir, 'accounts.ts')}';
const [account, start] = process.argv.slice(2);
await Bun.sleep(Math.max(0, Number(start) - Date.now()));
let missed = 0;
for (let i = 1; i <= 50; i++) if (!markLimited(account, 1e15 + i)) missed++;
console.log(missed);
`,
    );
    const start = String(Date.now() + 1000);
    const run = (account: string) =>
      Bun.spawn(['bun', child, account, start], {
        cwd: tmp,
        env: { ...process.env, HOME: tmp, AGENTVIEW_LIMITS_DIR: tmp },
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 60_000,
      });
    try {
      const kids = [run('main'), run('alt')];
      const codes = await Promise.all(kids.map((k) => k.exited));
      const out = await Promise.all(kids.map((k) => new Response(k.stdout).text()));
      const errors = await Promise.all(kids.map((k) => new Response(k.stderr).text()));
      expect(errors.join('')).toBe('');
      expect(codes).toEqual([0, 0]);
      expect(out.map((o) => o.trim())).toEqual(['0', '0']);
      expect(JSON.parse(readFileSync(`${tmp}/limits.json`, 'utf8'))).toEqual({ main: 1e15 + 50, alt: 1e15 + 50 });
      expect(existsSync(`${tmp}/limits.json.lock`)).toBe(false);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 90_000);
});
