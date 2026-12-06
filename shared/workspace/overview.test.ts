import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  askAction,
  needAction,
  sentText,
  needsCap,
  needsPreview,
  todayRows,
  upNext,
  upNextRows,
  type PlainRow,
} from './overview';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const ms = (s: string | null) => (s == null ? null : Date.parse(s));
const rows = (list: { key: string; at: string | null; ends_at?: string; status?: string }[]): PlainRow[] =>
  list.map((r) => ({ ...r, at: ms(r.at), ends_at: ms(r.ends_at ?? null) }));

for (const c of load('up-next.json').cases)
  it(`upNext: ${c.name}`, () => expect(upNext(rows(c.meetings), rows(c.tasks), Date.parse(c.now))).toEqual(c.out));

for (const c of load('today-rows.json').cases)
  it(`todayRows: ${c.name}`, () =>
    expect(
      todayRows(
        rows(c.overdue),
        rows(c.meetings),
        rows(c.tasks),
        c.pick,
        Date.parse(c.now),
        c.unassigned ?? 0,
        c.brief ?? false,
      ),
    ).toEqual(c.out));

for (const c of load('needs-preview.json').cases)
  it(`needsPreview: ${c.name}`, () => expect(needsPreview(c.needs, c.queue, c.cap)).toEqual(c.out));
for (const c of load('needs-action.json').cases)
  it(`needAction: ${c.kind}`, () => expect(needAction(c.kind)).toBe(c.out));
for (const c of load('needs-action.json').ask) it(`askAction: ${c.name}`, () => expect(askAction(c)).toBe(c.out));
for (const c of load('needs-action.json').sent)
  it(`sentText: ${c.status}`, () => expect(sentText(c.status)).toBe(c.out));
for (const c of load('up-next-rows.json').cases)
  it(`upNextRows: ${c.name}`, () => expect(upNextRows(c.needs, c.queue, c.pick, c.cap)).toEqual(c.out));
for (const c of load('up-next-rows.json').caps) it(`needsCap: ${c.width}`, () => expect(needsCap(c.width)).toBe(c.out));
