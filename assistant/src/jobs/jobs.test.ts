import { afterEach, describe, expect, test } from 'bun:test';
import { markLimited } from '../../../server/src/agent/claude/accounts.js';
import { pausedScans, type Paused } from '../core/claude.js';
import { openDb } from '../core/db.js';
import { applyChanges } from '../core/sync.js';
import type { pushNtfy } from '../../../shared/node/ntfy.js';
import { canRead, dueJobs, jobAllows, nextRun, runDue, runJob } from './jobs.js';
import { HOUR } from '../../../shared/time.js';

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

describe('nextRun', () => {
  // Mon 26 Oct 2026, 10:00
  const now = at(2026, 10, 26, 10);
  test('daily keeps its hour across the spring-forward change', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Europe/Oslo';
    try {
      expect(nextRun('daily 02:30', at(2026, 3, 29, 3, 40))).toBe(at(2026, 3, 30, 2, 30));
    } finally {
      process.env.TZ = tz;
    }
  });
  test('a bad schedule has no next run', () => {
    expect(nextRun('sometimes', now)).toBeNull();
    expect(nextRun('daily 25:00', now)).toBeNull();
    expect(nextRun('*/15 0-8 * *', now)).toBeNull();
    expect(nextRun('0 24 * * *', now)).toBeNull();
  });
  test('cron steps through a window and skips to the next matching day', () => {
    expect(nextRun('*/15 0-8 2 11 *', now)).toBe(at(2026, 11, 2, 0));
    expect(nextRun('*/15 0-8 2 11 *', at(2026, 11, 2, 0, 7))).toBe(at(2026, 11, 2, 0, 15));
    expect(nextRun('*/15 0-8 2 11 *', at(2026, 11, 2, 8, 45))).toBe(at(2027, 11, 2, 0));
    expect(nextRun('30 7 * * 1-5', at(2026, 10, 30, 9))).toBe(at(2026, 11, 2, 7, 30));
  });
  test('once runs at its time and never after', () => {
    expect(nextRun('once 2026-11-02 00:00', now)).toBe(at(2026, 11, 2, 0));
    expect(nextRun('once 2026-11-02 00:00', at(2026, 11, 2, 0))).toBeNull();
  });
});

describe('dueJobs', () => {
  test('plans enabled jobs and returns the due ones, including Run now on a job that is off', () => {
    const db = openDb(':memory:');
    const now = at(2026, 10, 26, 10);
    applyChanges(db, [
      {
        table: 'jobs',
        id: 'a',
        profile: 'work',
        updated_at: 1,
        fields: { name: 'A', schedule: 'daily 09:00', prompt: 'x', enabled: 1 },
      },
      {
        table: 'jobs',
        id: 'b',
        profile: 'work',
        updated_at: 1,
        fields: { name: 'B', schedule: 'daily 09:00', prompt: 'x', enabled: 1, next_run_at: now - 1 },
      },
      {
        table: 'jobs',
        id: 'c',
        profile: 'work',
        updated_at: 1,
        fields: { name: 'C', schedule: 'daily 09:00', prompt: 'x', enabled: 0, next_run_at: now - 1 },
      },
      {
        table: 'jobs',
        id: 'd',
        profile: 'work',
        updated_at: 1,
        fields: { name: 'D', schedule: 'daily 09:00', prompt: 'x', enabled: 0 },
      },
    ]);
    expect(dueJobs(db, now).map((j) => j.id)).toEqual(['b', 'c']);
    expect(
      (db.prepare("SELECT next_run_at FROM jobs WHERE id = 'a'").get() as { next_run_at: number }).next_run_at,
    ).toBe(at(2026, 10, 27, 9));
  });
});

describe('runDue', () => {
  test('keeps a Run now pressed during the run on a phone whose clock is behind', async () => {
    const db = openDb(':memory:');
    const now = Date.now();
    applyChanges(db, [
      {
        table: 'jobs',
        id: 'a',
        profile: 'work',
        updated_at: now - 3_600_000,
        fields: { name: 'A', schedule: 'daily 09:00', prompt: 'x', enabled: 1, next_run_at: now - 1 },
      },
    ]);
    const run = async () => {
      applyChanges(db, [
        { table: 'jobs', id: 'a', profile: 'work', updated_at: now - 60_000, fields: { next_run_at: now - 60_000 } },
      ]);
      return { result: 'done', added: [], notified: false, cost: null };
    };
    await runDue(db, now, run, async () => true);
    expect(
      (db.prepare("SELECT next_run_at FROM jobs WHERE id = 'a'").get() as { next_run_at: number }).next_run_at,
    ).toBe(now - 60_000);
  });
  const ok = async () => {
    await new Promise((r) => setTimeout(r, 5));
    return { result: 'done', added: [], notified: false, cost: null };
  };
  const reply = async (_db: unknown, _jobId: string, _ok: boolean, _output: string) => {
    // These tests do not check replies to commands.
  };
  const seed = (enabled: number) => {
    const db = openDb(':memory:');
    const now = Date.now();
    applyChanges(db, [
      {
        table: 'jobs',
        id: 'a',
        profile: 'work',
        updated_at: 1,
        fields: { name: 'A', schedule: 'daily 09:00', prompt: 'x', enabled, next_run_at: now - 1 },
      },
    ]);
    return { db, now };
  };
  const state = (db: ReturnType<typeof openDb>) =>
    db.prepare("SELECT enabled, next_run_at FROM jobs WHERE id = 'a'").get();
  test('a job whose account is at its limit stays queued and records the pause', async () => {
    const { db, now } = seed(1);
    const until = Date.now() + HOUR;
    markLimited('alt', until);
    let paused: Paused[] = [];
    try {
      await runDue(db, now, ok, async () => true, reply);
      paused = pausedScans(db);
    } finally {
      markLimited('alt', 0);
    }
    expect(paused).toEqual([{ scan: 'jobs:work', reason: 'Claude usage limit', since: expect.any(Number), until }]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM runs').get()).toEqual({ n: 0 });
    expect(
      (db.prepare("SELECT next_run_at FROM jobs WHERE id = 'a'").get() as { next_run_at: number }).next_run_at,
    ).toBe(now - 1);
    expect(
      JSON.parse(
        (db.prepare("SELECT value FROM meta WHERE key = 'paused:jobs:work:alt'").get() as { value: string }).value,
      ),
    ).toMatchObject({ scan: 'jobs:work', until });
  });
  test('a disabled job runs once and stays off', async () => {
    const { db, now } = seed(0);
    await runDue(db, now, ok, async () => true, reply);
    expect(state(db)).toEqual({ enabled: 0, next_run_at: null });
    expect(db.prepare('SELECT status FROM runs').all()).toEqual([{ status: 'ok' }]);
  });
  test('a quiet job whose reply starts with NOTHING NEW keeps the run but is not pushed', async () => {
    const pushes: string[] = [];
    const push: typeof pushNtfy = async (t, _sub, _body, _url, _actions, extra) => {
      pushes.push(t);
      expect(extra).toEqual({ kind: 'finished', target: { type: 'routine', id: 'a', profile: 'work' } });
      return true;
    };
    for (const [result, pushed] of [
      ['NOTHING NEW today', 0],
      ['Two new issues', 1],
    ] as const) {
      const { db, now } = seed(1);
      applyChanges(db, [
        { table: 'jobs', id: 'a', profile: 'work', updated_at: 2, fields: { prompt: 'push me the news', quiet: 1 } },
      ]);
      pushes.length = 0;
      await runDue(db, now, async () => ({ result, added: [], notified: false, cost: null }), push, reply);
      expect(db.prepare('SELECT output FROM runs').all()).toEqual([{ output: result }]);
      expect(pushes.length).toBe(pushed);
    }
  });
  describe('coding jobs', () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = realFetch;
    });
    const seedRepo = () => {
      const db = openDb(':memory:');
      const now = Date.now();
      applyChanges(db, [
        {
          table: 'jobs',
          id: 'a',
          profile: 'work',
          updated_at: 1,
          fields: {
            name: 'Fix tests',
            schedule: 'daily 09:00',
            prompt: 'push the fix',
            enabled: 1,
            next_run_at: now - 1,
            repo: '/Users/me/workspace/app',
          },
        },
      ]);
      return { db, now };
    };
    const never = async () => {
      throw new Error('runJob called');
    };
    const go = async (answer: () => Response | Promise<Response>) => {
      const { db, now } = seedRepo();
      const calls: { url: string; body: unknown }[] = [];
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        await new Promise((r) => setTimeout(r, 5));
        return answer();
      }) as never;
      const pushes: string[] = [];
      await runDue(
        db,
        now,
        never,
        async (t, _sub, _body, _url, _actions, extra) => {
          pushes.push(t);
          expect(extra).toEqual({ kind: 'failed', target: { type: 'routine', id: 'a', profile: 'work' } });
          return true;
        },
        reply,
      );
      return { calls, pushes, run: db.prepare('SELECT status, output FROM runs WHERE deleted = 0').get() };
    };
    test('an open last run is skipped without a push or a run row', async () => {
      const { pushes, run } = await go(() => Response.json({ error: 'The last run is still open' }, { status: 409 }));
      expect(run).toBeNull();
      expect(pushes).toEqual([]);
    });
    test('a server that is down or answers an error is a failed run with a push', async () => {
      const down = await go(() => Promise.reject(new Error('connect refused')));
      expect(down.run).toEqual({ status: 'error', output: 'Could not start: connect refused' });
      expect(down.pushes).toEqual(['Fix tests failed']);
      const bad = await go(() => Response.json({ error: 'Not a workspace repo' }, { status: 400 }));
      expect(bad.run).toEqual({ status: 'error', output: 'Could not start: Not a workspace repo' });
    });
  });
  describe('concurrency', () => {
    const seedMany = (ids: string[]) => {
      const db = openDb(':memory:');
      const now = Date.now();
      applyChanges(
        db,
        ids.map((id) => ({
          table: 'jobs',
          id,
          profile: 'work' as const,
          updated_at: 1,
          fields: { name: id, schedule: 'daily 09:00', prompt: id, enabled: 1, next_run_at: now - 1 },
        })),
      );
      return { db, now };
    };
    const finish = async () => {
      await new Promise((r) => setTimeout(r, 5));
      return { result: 'done', added: [], notified: false, cost: null };
    };
    const gate = () => {
      let open!: () => void;
      const p = new Promise<void>((r) => (open = r));
      return { p, open };
    };
    const tick = () => new Promise((r) => setTimeout(r, 50));
    const statuses = (db: ReturnType<typeof openDb>) =>
      db.prepare('SELECT j.id, r.status FROM runs r JOIN jobs j ON j.id = r.job_id ORDER BY j.id').all();

    test('runs at most 2 jobs at once and starts the next when one finishes', async () => {
      const { db, now } = seedMany(['a', 'b', 'c']);
      const g = gate();
      const started: string[] = [];
      let flying = 0;
      let peak = 0;
      const run = async (_db: unknown, job: { id: string }) => {
        started.push(job.id);
        peak = Math.max(peak, ++flying);
        await g.p;
        flying--;
        return finish();
      };
      const done = runDue(db, now, run as never, async () => true, reply);
      await tick();
      expect(started.length).toBe(2);
      g.open();
      await done;
      expect(started.length).toBe(3);
      expect(peak).toBe(2);
    });
    test('browser jobs take turns', async () => {
      const { db, now } = seedMany(['a', 'b']);
      applyChanges(
        db,
        ['a', 'b'].map((id) => ({
          table: 'jobs',
          id,
          profile: 'work' as const,
          updated_at: 2,
          fields: { tools: 'browser' },
        })),
      );
      let flying = 0;
      let peak = 0;
      const run = async () => {
        peak = Math.max(peak, ++flying);
        await new Promise((r) => setTimeout(r, 10));
        flying--;
        return finish();
      };
      await runDue(db, now, run as never, async () => true, reply);
      expect(statuses(db)).toEqual([
        { id: 'a', status: 'ok' },
        { id: 'b', status: 'ok' },
      ]);
      expect(peak).toBe(1);
    });
    test('a hung job does not hold back the others, and runDue waits for it', async () => {
      const { db, now } = seedMany(['a', 'b', 'c']);
      const hang = gate();
      const run = async (_db: unknown, job: { id: string }) => {
        if (job.id === 'a') await hang.p;
        return finish();
      };
      let finished = false;
      const done = runDue(db, now, run as never, async () => true, reply).then(() => (finished = true));
      while (statuses(db).filter((r) => (r as { status: string }).status === 'ok').length < 2) await tick();
      expect(statuses(db)).toEqual([
        { id: 'a', status: 'running' },
        { id: 'b', status: 'ok' },
        { id: 'c', status: 'ok' },
      ]);
      expect(finished).toBe(false);
      hang.open();
      await done;
      expect(finished).toBe(true);
    });
    test('a job turned off while queued is skipped', async () => {
      const { db, now } = seedMany(['a', 'b', 'c']);
      const g = gate();
      const ran: string[] = [];
      const run = async (_db: unknown, job: { id: string }) => {
        ran.push(job.id);
        await g.p;
        return finish();
      };
      const done = runDue(db, now, run as never, async () => true, reply);
      await tick();
      applyChanges(db, [
        { table: 'jobs', id: 'c', profile: 'work', updated_at: Date.now(), fields: { enabled: 0, next_run_at: null } },
      ]);
      g.open();
      await done;
      expect(ran).toEqual(['a', 'b']);
    });
  });
});

describe('runJob add_task', () => {
  test('a job adding the same task twice in a week adds one row', async () => {
    const db = openDb(':memory:');
    const job = {
      id: 'j',
      profile: 'work' as const,
      name: 'Daily',
      schedule: 'daily 09:00',
      prompt: 'x',
      enabled: 1,
      next_run_at: null,
      tools: null,
      repo: null,
      quiet: null,
      account: null,
      provider: null,
    };
    const answers: string[] = [];
    const query = async function* (_account: unknown, _prompt: string, opts: { mcpServers: Record<string, unknown> }) {
      const add = (
        opts.mcpServers.codex as {
          instance: {
            _registeredTools: Record<
              string,
              { handler: (a: unknown, extra: unknown) => Promise<{ content: { text: string }[] }> }
            >;
          };
        }
      ).instance._registeredTools.add_task;
      answers.push((await add.handler({ title: 'Review the gateway PR' }, {})).content[0].text);
      yield { type: 'result', subtype: 'success', result: 'done', total_cost_usd: 0 };
    };
    await runJob(db, job, async () => true, query as never);
    await runJob(db, job, async () => true, query as never);
    expect(answers).toEqual(['added', 'Already tracked: Review the gateway PR']);
    expect(db.prepare('SELECT title FROM items WHERE deleted = 0').all()).toEqual([{ title: 'Review the gateway PR' }]);
  });
});

describe('jobAllows', () => {
  test('allows the browser and named tools, with * as a prefix', () => {
    const a = jobAllows('browser, mcp__claude_ai_Slack__slack_send_message mcp__linear__*');
    expect(
      ['mcp__browser__browser_click', 'mcp__claude_ai_Slack__slack_send_message', 'mcp__linear__create_issue'].every(
        a.allows,
      ),
    ).toBe(true);
    expect(
      a.allows('mcp__claude_ai_Gmail__send_message') || jobAllows(null).allows('mcp__browser__browser_click'),
    ).toBe(false);
  });
});

describe('messages', () => {
  test('no job sends Gmail, whatever tools it names', () => {
    const named = [
      'mcp__claude_ai_Gmail__reply',
      'mcp__claude_ai_Gmail__send_message',
      'mcp__claude_ai_Gmail__send_draft',
      'mcp__gmail__gmail_forward',
    ];
    for (const tools of [named.join(' '), 'mcp__claude_ai_Gmail__* mcp__gmail__*', 'mcp__*'])
      for (const t of named) expect(jobAllows(tools).allows(t)).toBe(false);
    expect(jobAllows('mcp__claude_ai_Gmail__*').allows('mcp__claude_ai_Gmail__create_draft')).toBe(true);
  });
  test('a message to people needs its tool named in full', () => {
    const send = 'mcp__claude_ai_Slack__slack_send_message';
    const all = jobAllows('mcp__claude_ai_Slack__* mcp__linear__*');
    expect([send, 'mcp__linear__create_comment'].some(all.allows)).toBe(false);
    expect(all.allows('mcp__linear__create_issue')).toBe(true);
    expect(jobAllows(send).allows(send)).toBe(true);
  });
  test('a job with the browser cannot open Gmail in it', async () => {
    const db = openDb(':memory:');
    const job = { id: 'j', profile: 'work', name: 'Mail', prompt: 'Look', tools: 'browser' };
    const asked: string[] = [];
    const query = async function* (
      _a: string,
      _p: string,
      o: { canUseTool: (n: string, i: unknown) => Promise<{ behavior: string }> },
    ) {
      for (const url of ['https://mail.google.com/mail/u/0/?view=cm', 'https://example.com'])
        asked.push((await o.canUseTool('mcp__browser__browser_navigate', { url })).behavior);
      yield { type: 'result', subtype: 'success', result: 'done', total_cost_usd: 0 };
    };
    await runJob(db, job as never, async () => true, query as never);
    expect(asked).toEqual(['deny', 'allow']);
  });
});

describe('canRead', () => {
  test('allows read tools, also when named after their server', () => {
    for (const t of [
      'mcp__claude_ai_Slack__slack_read_channel',
      'mcp__claude_ai_Slack__slack_search_public_and_private',
      'mcp__claude_ai_Slack__slack_list_user_channels',
      'mcp__claude_ai_Gmail__search_threads',
      'mcp__linear__list_issues',
    ])
      expect(canRead(t)).toBe(true);
  });
  test('denies writes', () => {
    for (const t of [
      'mcp__claude_ai_Slack__slack_send_message',
      'mcp__claude_ai_Slack__slack_create_list',
      'mcp__claude_ai_Gmail__send_message',
      'mcp__linear__create_issue',
      'Bash',
    ])
      expect(canRead(t)).toBe(false);
  });
});
