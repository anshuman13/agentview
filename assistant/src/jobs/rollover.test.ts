import { expect, test } from 'bun:test';
import { openDb } from '../core/db.js';
import { movesOf } from '../../../shared/tasks/moves.js';
import { applyChanges, exchange } from '../core/sync.js';
import { rollOver } from './rollover.js';

const at = (d: number, h: number) => new Date(2026, 9, d, h).getTime();
const item = (db: ReturnType<typeof openDb>, id: string, fields: Record<string, unknown>) =>
  applyChanges(db, [
    { table: 'items', id, profile: 'work', updated_at: 1, fields: { title: id, status: 'open', ...fields } },
  ]);
const get = (db: ReturnType<typeof openDb>, id: string) =>
  db.prepare('SELECT at, rolls, rolled_from, status FROM items WHERE id = ?').get(id) as {
    at: number;
    rolls: number | null;
    rolled_from: number | null;
    status: string;
  };

test('moves open tasks from earlier days to today at the same time', () => {
  const db = openDb(':memory:');
  item(db, 'old', { at: at(26, 14) });
  item(db, 'today', { at: at(27, 8) });
  item(db, 'undated', { at: null });
  item(db, 'blank', { at: '' });
  item(db, 'done', { at: at(25, 9), status: 'done' });
  expect(rollOver(db, at(27, 10))).toBe(1);
  expect(get(db, 'old')).toEqual({ at: at(27, 14), rolls: 1, rolled_from: at(26, 14), status: 'open' });
  expect(get(db, 'today').rolls).toBeNull();
  expect(get(db, 'blank').rolls).toBeNull();
  expect(get(db, 'done').at).toBe(at(25, 9));
});

test('keeps a phone edit made before the rollover', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(26, 14) });
  rollOver(db, at(27, 0));
  applyChanges(db, [{ table: 'items', id: 'a', profile: 'work', updated_at: at(26, 23), fields: { at: at(28, 9) } }]);
  expect(get(db, 'a').at).toBe(at(28, 9));
});

test('keeps the first due date and leaves a task for your answer after three moves', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(20, 9) });
  rollOver(db, at(21, 1));
  rollOver(db, at(22, 1));
  expect(get(db, 'a')).toEqual({ at: at(22, 9), rolls: 2, rolled_from: at(20, 9), status: 'open' });
  rollOver(db, at(23, 1));
  expect(get(db, 'a')).toEqual({ at: at(23, 9), rolls: 3, rolled_from: at(20, 9), status: 'suggested' });
});

test('a task you do today after three moves is a normal task again', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(20, 9) });
  for (const d of [21, 22, 23]) rollOver(db, at(d, 1));
  expect(rollOver(db, at(24, 1))).toBe(0);
  const answer = { status: 'open', at: at(26, 9), rolls: null, rolled_from: null };
  applyChanges(db, [{ table: 'items', id: 'a', profile: 'work', updated_at: at(26, 10), fields: answer }]);
  rollOver(db, at(27, 1));
  expect(get(db, 'a')).toEqual({ at: at(27, 9), rolls: 1, rolled_from: at(26, 9), status: 'open' });
});

test('does not count weekend days toward review', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(23, 14) });
  for (const d of [24, 25, 26]) rollOver(db, at(d, 1));
  expect(get(db, 'a')).toEqual({ at: at(26, 14), rolls: 1, rolled_from: at(23, 14), status: 'open' });
});

test('keeps the first due day through several moves', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(5, 9) });
  const moves = () => movesOf((db.prepare("SELECT moves FROM items WHERE id = 'a'").get() as { moves: string }).moves);
  const move = (to: number | null, when: number) =>
    exchange(
      db,
      0,
      [
        {
          table: 'items',
          id: 'a',
          profile: 'work',
          updated_at: when,
          fields: { at: to, rolls: null, rolled_from: null },
        },
      ],
      'mac',
    );
  for (const d of [6, 7]) rollOver(db, at(d, 1));
  expect(moves()).toEqual([{ at: at(6, 1), from: at(5, 9), to: at(7, 9), by: 'mekk', times: 2 }]);
  move(at(7, 15), at(7, 10));
  expect(moves()).toHaveLength(1);
  move(at(12, 9), at(7, 11));
  move(null, at(8, 11));
  move(at(14, 9), at(8, 12));
  expect(moves().map((m) => [m.by, m.from, m.to])).toEqual([
    ['mekk', at(5, 9), at(7, 9)],
    ['you', at(7, 15), at(12, 9)],
    ['you', at(12, 9), null],
    ['you', null, at(14, 9)],
  ]);
  move(at(20, 9), at(9, 9));
  move(at(14, 9), at(9, 9) + 5000);
  expect(moves()).toHaveLength(4);
  expect(moves()[0].from).toBe(at(5, 9));
});

test('a task that rolled before moves were kept has its first day', () => {
  const db = openDb(':memory:');
  item(db, 'a', { at: at(9, 9), rolls: 2, rolled_from: at(7, 9) });
  item(db, 'new', { at: null });
  for (const id of ['a', 'new'])
    applyChanges(db, [{ table: 'items', id, profile: 'work', updated_at: at(9, 10), fields: { at: at(15, 9) } }]);
  const first = (id: string) =>
    movesOf((db.prepare('SELECT moves FROM items WHERE id = ?').get(id) as { moves: string | null }).moves)[0]?.from;
  expect(first('a')).toBe(at(7, 9));
  expect(first('new')).toBeUndefined();
});
