import { afterAll, expect, test } from 'bun:test';
import { answerOf, differences, type Result, steady } from './answer';
import { type Driven, runSaved } from './drive';
import { parseSteps } from './steps';
import type { Write } from './stub';

let writes: Write[] = [];
const stub = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json(writes) });
afterAll(() => stub.stop(true));

const steps = 'click Allow; back';

// A run of its own, with the ids, times and places of that run.
async function run(own: { id: string; at: number; age: string; left: number; allowed?: string; mistake?: string }) {
  writes = [];
  let screen = `${own.left} 1 9 9 text "Allow"\n1 50 9 9 text "Working · ${own.age}"`;
  const phone: Driven = {
    app: 'phone',
    stub: stub.port ?? 0,
    restart: async () => undefined,
    crash: async () => '',
    connected: async () => true,
    async bridge(word) {
      if (word === 'inspect') return screen.includes('Allowed') ? (own.mistake ?? '') : '';
      if (word === 'back') return 'went back';
      if (word !== 'click') return word === 'read' ? screen : 'settled in 112 ms';
      screen = `${own.left} 1 9 9 text "${own.allowed ?? 'Allowed'}"\n1 50 9 9 text "Working · ${own.age}"`;
      const body = JSON.stringify({ id: own.id, at: own.at, allow: true });
      writes.push({ method: 'POST', path: `/api/cmd?cid=${own.id}`, body, app: 'phone' });
      return `clicked ${own.left} 5: Allow`;
    },
  };
  return (await runSaved(parseSteps('phone', steps), phone)).map(answerOf);
}
const first = { id: '0b9f3c1e-58a2-4f07-9d3b-6a1c2e4f5a60', at: 1_798_214_400_000, age: 'now', left: 5 };
const later = { id: 'c4d2a7f8-1b3e-4c5d-8e9f-0a1b2c3d4e5f', at: 1_798_214_999_123, age: '3m', left: 40 };
const compare = (was: string[][], now: string[][]) => differences('phone', steps.split('; '), was, now);

test('a changed answer is said with its step, and a new id, time or place is not', async () => {
  const saved = await run(first);
  expect(compare(saved, await run(later))).toEqual([]);
  expect(compare(saved, await run({ ...later, allowed: 'Allowed once' }))).toEqual([
    'phone 1: click Allow, answers differently',
    '  was: ~ "Allow" -> "Allowed"',
    '  now: ~ "Allow" -> "Allowed once"',
  ]);
});

test('a new layout mistake is said once, with the step that brings it', async () => {
  const mistake = 'cut 40 1 9 9 "Allowed" right';
  expect(compare(await run(first), await run({ ...later, mistake }))).toEqual([
    'phone 1: click Allow, answers differently',
    '  now: layout: cut "Allowed" right',
  ]);
});

test('an overlap that only moved is the same', () => {
  const same = 'layout: overlap "Row 1 2" with "3 of 4"';
  expect(steady('layout: overlap 1 2 3 4 "Row 1 2" with 5 6 7 8 "3 of 4"')).toBe(same);
  expect(steady('layout: overlap 9 2 3 4 "Row 1 2" with 13 -6 7 8 "3 of 4"')).toBe(same);
});

test('a step that is no longer reached is said', async () => {
  const saved = await run(first);
  expect(compare(saved, saved.slice(0, 2))).toEqual([
    'phone 2: back, answers differently',
    '  was: went back',
    '  now: not reached',
  ]);
});

test('a clock that ran on during one run only is no difference', () => {
  const result: Result = { step: 'back', seconds: 0, said: 'went back', changes: [], writes: [] };
  const ticked = ['~ "1m" -> "2m"', '- "Saved just now"', '+ "Saved 2 min ago"'];
  expect(answerOf({ ...result, changes: ticked })).toEqual(['went back']);
});

test('what is no id or time stays', () => {
  for (const line of ['+ "3 changes"', '+ "abc1234 Add a test"', '+ "Order 12345678"', 'typed 5 letters'])
    expect(steady(line)).toBe(line);
  expect(steady('+ "Started 09:41, 2026-12-25T09:41:07.123Z"')).toBe('+ "Started <time>, <time>"');
});
