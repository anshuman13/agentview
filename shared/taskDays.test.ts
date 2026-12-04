import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { taskDay, weekStrip } from './taskDays';

const load = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const fixture = load('task-days.json');

for (const c of fixture.cases) it(`taskDay: ${c.name}`, () => {
  const out = taskDay(c.at == null ? null : Date.parse(c.at), Date.parse(c.now));
  expect(out).toEqual(/^\d{4}-/.test(c.out) ? Date.parse(c.out) : c.out);
});

type FixRow = { key: string; at: string | null; ends_at?: string; status?: string };
const rows = (list: FixRow[]) => list.map((r) => ({ key: r.key, at: r.at == null ? null : Date.parse(r.at), ends_at: r.ends_at ? Date.parse(r.ends_at) : null, status: r.status }));

for (const c of load('week-strip.json').cases) it(`weekStrip: ${c.name}`, () => {
  const want = c.out.map((o: { day: string; tasks: number; meetings: number }) => ({ ...o, day: Date.parse(o.day) }));
  expect(weekStrip(rows(c.tasks), rows(c.meetings), Date.parse(c.now))).toEqual(want);
});
