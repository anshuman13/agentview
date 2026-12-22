import { each } from '../testEach';
import { describe, expect } from 'bun:test';
import { brakeOn, savedId, verdict, type SavedRow } from './savedAtOnce.js';

const DAY = 86_400_000;
const now = 1000 * DAY;
const ago = (days: number) => now - days * DAY;
let n = 0;
const saved = (days: number, extra: Partial<SavedRow> = {}): SavedRow => {
  const text = `Rule ${n++}`;
  return {
    id: savedId(text),
    text,
    state: 'live',
    at: ago(days),
    updated_at: ago(days),
    field_times: JSON.stringify({ added_by: ago(days), text: ago(days) }),
    ...extra,
  };
};
const undone = (days: number) => saved(days + 1, { state: 'rejected', decided_at: ago(days) });
const times = (k: number, make: () => SavedRow) => Array.from({ length: k }, make);

describe('brakeOn', () => {
  each(
    'cases',
    [
      { name: 'nothing saved yet', rows: [], expected: false },
      { name: 'five undone are too few', rows: times(5, () => undone(0)), expected: false },
      { name: 'six undone', rows: times(6, () => undone(0)), expected: true },
      {
        name: 'half undone is not over half',
        rows: [...times(3, () => undone(0)), ...times(3, () => saved(14))],
        expected: false,
      },
      {
        name: 'four of six undone',
        rows: [...times(4, () => undone(0)), ...times(2, () => saved(14))],
        expected: true,
      },
      {
        name: 'memories not judged yet do not make six',
        rows: [...times(5, () => undone(0)), ...times(9, () => saved(13))],
        expected: false,
      },
      {
        name: 'four undone 14 days ago weigh as two, so three kept now win',
        rows: [...times(4, () => undone(14)), ...times(3, () => saved(14))],
        expected: false,
      },
      {
        name: 'old rejections of suggestions do not count',
        rows: times(9, () => ({ ...undone(0), id: `learn:${n}` })),
        expected: false,
      },
      { name: 'eight weeks later nothing counts any more', rows: times(8, () => undone(56)), expected: false },
    ] as { name: string; rows: SavedRow[]; expected: boolean }[],
    (c) => expect(brakeOn(c.rows, now)).toBe(c.expected),
  );
});

describe('verdict', () => {
  each(
    'cases',
    [
      { name: 'new', row: saved(1), expected: null },
      { name: 'kept', row: saved(20), expected: { undone: false, at: ago(6) } },
      {
        name: 'confirming does not restart the 14 days',
        row: { ...saved(20), at: now },
        expected: { undone: false, at: ago(6) },
      },
      {
        name: 'edited',
        row: { ...saved(5), text: 'Another rule', field_times: JSON.stringify({ added_by: ago(5), text: ago(2) }) },
        expected: { undone: false, at: ago(2) },
      },
      { name: 'undone', row: undone(3), expected: { undone: true, at: ago(3) } },
      { name: 'retired', row: saved(20, { state: 'retired' }), expected: null },
      { name: 'replaced', row: saved(20, { superseded_by: 'x' }), expected: null },
    ] as { name: string; row: SavedRow; expected: ReturnType<typeof verdict> }[],
    (c) => expect(verdict(c.row, now)).toEqual(c.expected),
  );
});
