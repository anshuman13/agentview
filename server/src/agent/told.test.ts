import { afterEach, expect, test, vi } from 'bun:test';
import type { ToldAt } from '../../../shared/protocol.js';
import { stubGlobal, unstubAllGlobals } from '../../../testing.js';
import { hubRows } from '../integrations/assistant.js';
import { historyEvents } from './codex/events.js';
import type { Turn } from './codex/protocol.js';
import { Told, toldNews } from './told.js';

afterEach(() => unstubAllGlobals());

type Fact = { id: string; text: string; state?: string };
let version = 0;
const hubHas = (...facts: Fact[]) => {
  const changes = facts.map(({ id, ...fields }) => ({
    table: 'facts',
    id,
    profile: 'work',
    deleted: false,
    updated_at: 1,
    fields: { state: 'live', at: 1, ...fields },
  }));
  const page = { version, hasMore: false, changes };
  version = 5;
  stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(page)),
  );
};

test('a corrected memory reaches the next chat, and the open one with your next message', async () => {
  // Version 0 is below the mirror's, so it drops the rows of the tests before.
  hubHas({ id: 'tax', text: 'Show prices without tax' }, { id: 'till', text: 'The till is in the back room' });
  await hubRows('facts');
  const logs: ToldAt[][] = [];
  const open = new Told(
    () => '/tmp',
    undefined,
    (log) => logs.push(log),
  );
  expect(open.start()).toContain('- Show prices without tax');
  expect(await open.news()).toBe('');

  hubHas({ id: 'tax', text: 'Show prices with tax' }, { id: 'till', text: 'x', state: 'retired' });
  expect(await open.news()).toBe(
    [
      "These of the user's preferences no longer hold:",
      '- Show prices without tax',
      '- The till is in the back room',
      'The user approved these preferences, which hold from now on:',
      '- Show prices with tax',
    ].join('\n'),
  );
  expect(await open.news()).toBe('');
  expect(logs.at(-1)?.map((t) => [...t.ids].sort())).toEqual([['tax', 'till'], ['tax']]);

  const next = new Told(
    () => '/tmp',
    undefined,
    () => undefined,
  ).start();
  expect(next).toContain('- Show prices with tax');
  expect(next).not.toContain('without tax');
});

test('a chat is told nothing new while the hub does not answer', async () => {
  hubHas({ id: 'tax', text: 'Show prices with tax' });
  await hubRows('facts');
  const told = new Told(
    () => '/tmp',
    undefined,
    () => undefined,
  );
  told.start();
  stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('offline');
    }),
  );
  expect(await told.news()).toBe('');
});

test('a memory that only gave way to a newer one still holds', () => {
  const [old, now] = ['old', 'new'].map((id) => ({ id, text: id }));
  expect(toldNews([old], [now], [old, now])).not.toContain('- old');
});

test('a Codex chat keeps the news out of your message', () => {
  const content = [
    { type: 'text', text: 'Add the price' },
    { type: 'text', text: '<memory-news>\n- Show prices with tax\n</memory-news>' },
  ];
  const turn = { id: 't', status: 'completed', items: [{ id: 'u', type: 'userMessage', content }] };
  const [mine] = historyEvents([turn as unknown as Turn], 1, null, {});
  expect(mine).toMatchObject({ kind: 'user', text: 'Add the price' });
});
