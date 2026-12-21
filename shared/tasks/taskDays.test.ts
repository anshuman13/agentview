import { each } from '../testEach';
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { taskDay, weekBoard, weekStrip } from './taskDays';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const fixture = load('task-days.json');

each('taskDay', fixture.cases, (c) => {
  const out = taskDay(c.at == null ? null : Date.parse(c.at), Date.parse(c.now));
  expect(out).toEqual(/^\d{4}-/.test(c.out) ? Date.parse(c.out) : c.out);
});

type FixRow = { key: string; at: string | null; ends_at?: string; status?: string; rank?: number };
const rows = (list: FixRow[]) =>
  list.map((r) => ({
    key: r.key,
    at: r.at == null ? null : Date.parse(r.at),
    ends_at: r.ends_at ? Date.parse(r.ends_at) : null,
    status: r.status,
    rank: r.rank,
  }));

for (const c of load('week-strip.json').cases)
  it(`weekStrip: ${c.name}`, () => {
    const want = c.out.map((o: { day: string; tasks: number; meetings: number }) => ({ ...o, day: Date.parse(o.day) }));
    expect(weekStrip(rows(c.tasks), rows(c.meetings), Date.parse(c.now))).toEqual(want);
  });

for (const c of load('week-board.json').cases)
  it(`weekBoard: ${c.name}`, () => {
    const want = { ...c.out, columns: c.out.columns.map((o: { day: string }) => ({ ...o, day: Date.parse(o.day) })) };
    expect(weekBoard(rows(c.tasks), rows(c.meetings), Date.parse(c.now))).toEqual(want);
  });
