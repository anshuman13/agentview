import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { sentText, todayRows, type PlainRow } from './overview';

const load = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
const ms = (s: string | null) => (s == null ? null : Date.parse(s));
const rows = (list: { key: string; at: string | null; ends_at?: string; status?: string }[]): PlainRow[] =>
  list.map((r) => ({ ...r, at: ms(r.at), ends_at: ms(r.ends_at ?? null) }));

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

for (const c of load('sent-text.json').sent) it(`sentText: ${c.status}`, () => expect(sentText(c.status)).toBe(c.out));
