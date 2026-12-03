import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { unassignedGroups } from './unassigned';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/unassigned-groups.json', import.meta.url), 'utf8'));

for (const c of fixture.cases) {
  it(`unassignedGroups: ${c.name}`, () => {
    expect(unassignedGroups(c.rows, c.meetings, c.now)).toEqual(c.out);
  });
}
