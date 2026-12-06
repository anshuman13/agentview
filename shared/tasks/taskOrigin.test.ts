import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { taskOrigin } from './taskOrigin';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/task-origin.json', import.meta.url), 'utf8'));

for (const c of fixture.cases) {
  it(`taskOrigin: ${c.name}`, () => {
    expect(taskOrigin(c.row, (k) => fixture.meetings[k])).toBe(c.out);
  });
}
