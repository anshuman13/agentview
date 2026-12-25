import { afterAll, beforeEach, expect, test } from 'bun:test';
import { told } from './answer';
import { type Driven, runSteps } from './drive';
import { macCrash } from './mac';
import { crashIn } from './phone';
import { parseSteps } from './steps';
import type { Write } from './stub';

let writes: Write[] = [];
const stub = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch: (req) => Response.json(req.url.endsWith('/stub/mark') ? 7 : writes),
});
afterAll(() => stub.stop(true));

let screen = '';
let crash = '';
beforeEach(() => {
  [writes, screen, crash] = [[], '1 1 9 9 text "Allow"', ''];
});
const phone: Driven = {
  app: 'phone',
  stub: stub.port ?? 0,
  restart: async () => undefined,
  crash: async () => crash,
  connected: async () => true,
  async bridge(word, body) {
    if (word === 'read') return screen;
    if (word === 'settle' || word === 'sent') return 'settled in 112 ms';
    if (body !== '"Allow"') throw new Error(`click: nothing shows ${body}. Shown: Allowed`);
    screen = '1 1 9 9 text "Allowed"';
    writes.push({ method: 'POST', path: '/api/cmd', body: '{"allow":true}', app: 'phone' });
    writes.push({ method: 'POST', path: '/api/cmd', body: '{}', app: 'mac' });
    return 'clicked 5 5: Allow';
  },
};

test('a step says what changed and what its own app sent', async () => {
  const [result] = await runSteps(parseSteps('phone', 'click Allow'), phone);
  expect(told('phone', 1, { ...result, seconds: 0.24 })).toBe(`phone 1: click Allow (0.2 s)
  clicked 5 5: Allow
  ~ "Allow" -> "Allowed"
  sent POST /api/cmd {"allow":true}`);
});

test('a step is read once the phone has all that the stub sent', async () => {
  const asked: string[] = [];
  await runSteps(parseSteps('phone', 'click Allow'), {
    ...phone,
    async bridge(word, body) {
      asked.push(word === 'settle' ? `settle ${body}` : word);
      return phone.bridge(word, body);
    },
  });
  expect(asked).toEqual(['read', 'click', 'sent', 'settle 7', 'read']);
});

test('a step that misses or crashes ends the steps', async () => {
  const results = await runSteps(parseSteps('phone', 'click Allow; click Deny; click Allow'), phone);
  expect(results.map((r) => r.problem)).toEqual([undefined, 'click: nothing shows "Deny". Shown: Allowed']);
  const crashing: Driven = {
    ...phone,
    async bridge(word) {
      if (word === 'click') crash = 'java.lang.IllegalStateException: boom';
      return screen;
    },
  };
  const [crashed, ...more] = await runSteps(parseSteps('phone', 'click Allow; click Allow'), crashing);
  expect(crashed.problem).toBe(`the app crashed: ${crash}`);
  expect(more).toEqual([]);
});

test('an app that crashed before the call says so and how to start it again', async () => {
  crash = 'java.lang.IllegalStateException: boom';
  const closed = { ...phone, bridge: () => Promise.reject(new Error('ECONNRESET')) };
  const again = 'start it again with: bun scripts/apps.ts launch --phone';
  await expect(runSteps(parseSteps('phone', 'back'), closed)).rejects.toThrow(
    `crashed before this call, ${again}\n${crash}`,
  );
  crash = '';
  await expect(runSteps(parseSteps('phone', 'back'), closed)).rejects.toThrow(`does not answer (ECONNRESET), ${again}`);
});

test('without a connection a running clock does not hold a step', async () => {
  let looks = 0;
  const clock = async (word: string) => (word === 'read' ? `1 1 9 9 text "Working · 6m ${++looks}s"` : 'went back');
  const [result] = await runSteps(parseSteps('phone', 'back'), {
    ...phone,
    bridge: clock,
    connected: async () => false,
  });
  expect(result.unrest).toBeUndefined();
  expect(result.seconds).toBeLessThan(3);
});

test('a crash is found in the log of each app', () => {
  const panic = "thread 'main' panicked at src/a.rs:1:2:\nno chat\nstack backtrace:\n   0: open";
  expect(macCrash(`started\n${panic}\n`)).toBe(panic);
  expect(macCrash('started\n')).toBe('');
  const own =
    'FATAL EXCEPTION: main\nProcess: no.pradhan.agentview.native, PID: 7\njava.lang.Error: boom\n\tat a.b(C.kt:1)';
  const other = 'FATAL EXCEPTION: main\nProcess: com.other, PID: 8\njava.lang.Error: not ours';
  expect(crashIn(`--------- beginning of crash\n${other}\n${own}\n${other}`)).toBe(own);
  expect(crashIn(other)).toBe('');
});
