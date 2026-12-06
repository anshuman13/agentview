import { expect, test } from 'bun:test';
import { openDb } from './db.js';
import { backoff, checkStalls, noteCost, runScan, scanCosts, scanHealth } from './scan.js';
import { MIN } from '../../../shared/time.js';
import { scanRoutes } from '../routes/scan.js';
import { Reply } from '../routes/http.js';

test('a failing scan keeps its last success and records the error', async () => {
  const db = openDb(':memory:');
  await runScan(db, 'slack', async () => ({ chats: 2 }));
  await expect(
    runScan(db, 'slack', async () => {
      throw new Error('token expired');
    }),
  ).rejects.toThrow('token expired');
  const [h] = scanHealth(db, ['gmail']);
  expect(h).toMatchObject({ scan: 'slack', counts: { chats: 2 }, error: 'token expired' });
  expect(h.ok).toBeNumber();
  expect(h.failed).toBeGreaterThanOrEqual(h.ok ?? 0);
  expect(scanHealth(db, ['gmail'])[1]).toEqual({ scan: 'gmail', missing: true });
});

test('scan now joins a running scan', async () => {
  const db = openDb(':memory:');
  let runs = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const route = scanRoutes({
    test: {
      setUp: () => true,
      paused: async () => false,
      run: (d) =>
        runScan(d, 'test', async () => {
          runs++;
          await gate;
          return { n: 1 };
        }),
    },
  })['POST /scan'];
  const call = async () => {
    const res = new Reply();
    await route({
      req: new Request('http://x'),
      res,
      url: new URL('http://x/scan?name=test'),
      device: 'd',
      getDb: () => db,
    });
    const r = await res.response;
    return { status: r.status, body: await r.text() };
  };
  const a = call();
  const b = call();
  await Bun.sleep(5);
  release();
  expect(await Promise.all([a, b])).toEqual([
    { status: 200, body: '{"counts":{"n":1}}' },
    { status: 200, body: '{"counts":{"n":1}}' },
  ]);
  expect(runs).toBe(1);
});

test('failed runs retry after 2, 5 and 10 minutes, then wait for the slots', () => {
  const r = backoff();
  let t = new Date(2026, 9, 28, 10, 0).getTime();
  expect(r.due(t)).toBe(false);
  for (const wait of [2, 5, 10]) {
    r.done(false, t);
    expect(r.due(t + (wait - 1) * MIN)).toBe(false);
    t += wait * MIN;
    expect(r.due(t)).toBe(true);
  }
  r.done(false, t);
  expect(r.due(t + 60 * MIN)).toBe(false);
  r.done(true, t);
  r.done(false, t);
  expect(r.due(t + 2 * MIN)).toBe(true);
  expect(r.due(new Date(2026, 9, 28, 19, 5).getTime())).toBe(false);
});

test('a stalled scan pushes once until it succeeds again', async () => {
  const db = openDb(':memory:');
  const at = (h: number, m = 0) => new Date(2026, 9, 28, h, m).getTime();
  const sent: string[] = [];
  const push = async (title: string, _: string, body: string) => {
    sent.push(`${title}: ${body}`);
    return true;
  };
  const check = (t: number) => checkStalls(db, { slack: () => true, gmail: () => false }, at(6), t, push);
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(
    'scan:slack',
    JSON.stringify({ scan: 'slack', ok: at(9), error: 'token expired', failed: at(9, 30) }),
  );
  await check(at(9, 40));
  await check(at(9, 50));
  await check(at(10, 30));
  expect(sent).toEqual(['slack scan stalled: token expired']);
  expect(scanHealth(db).find((h) => h.scan === 'slack')?.stalled).toBe(at(9));
  db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(
    JSON.stringify({ scan: 'slack', ok: at(10, 35) }),
    'scan:slack',
  );
  await check(at(11, 25));
  expect(sent).toHaveLength(2);
});

test('noteCost keeps the last 20 scan costs, newest first', () => {
  const db = openDb(':memory:');
  for (let i = 0; i < 25; i++)
    noteCost(db, 'slack', { at: i, input: 1, output: 1, cache_read: 0, cache_write: 0, usd: 0.01, turns: 3 });
  const costs = scanCosts(db);
  expect(costs.length).toBe(20);
  expect(costs[0].at).toBe(24);
});
