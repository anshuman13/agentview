import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dropDue, recentDrops, unassignedGroups } from './unassigned';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/unassigned-groups.json', import.meta.url), 'utf8'));

for (const c of fixture.cases) {
  it(`unassignedGroups: ${c.name}`, () => {
    expect(unassignedGroups(c.rows, c.meetings, c.now)).toEqual(c.out);
  });
}

const dropped = JSON.parse(readFileSync(new URL('../fixtures/unassigned-dropped.json', import.meta.url), 'utf8'));

for (const c of dropped.due) {
  it(`dropDue: ${c.name}`, () => {
    expect(dropDue(c.rows, c.meetings, dropped.now)).toEqual(c.out);
  });
}

for (const c of dropped.recent) {
  it(`recentDrops: ${c.name}`, () => {
    expect(recentDrops(c.rows, dropped.now)).toEqual(c.out);
  });
}
