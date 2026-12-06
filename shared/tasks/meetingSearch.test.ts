import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { attends, searchMeetings } from './meetingSearch';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/meeting-search.json', import.meta.url), 'utf8'));

type Case = {
  name: string;
  now: string;
  words: string[];
  people?: string[];
  meetings: { key: string; starts_at: string | null }[];
  out: string[];
};

for (const c of fixture.cases as Case[]) {
  it(`searchMeetings: ${c.name}`, () => {
    const rows = c.meetings.map((m) => ({ ...m, starts_at: m.starts_at == null ? null : Date.parse(m.starts_at) }));
    expect(searchMeetings(rows, c.words, Date.parse(c.now), c.people).map((m) => m.key)).toEqual(c.out);
  });
}

for (const c of fixture.attends as { name: string; people: string[]; meeting: string | null; out: boolean }[]) {
  it(`attends: ${c.name}`, () => expect(attends({ people: c.meeting }, c.people)).toBe(c.out));
}
