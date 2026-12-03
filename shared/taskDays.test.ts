import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { taskDay } from './taskDays';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/task-days.json', import.meta.url), 'utf8'));

for (const c of fixture.cases) it(`taskDay: ${c.name}`, () => {
  const out = taskDay(c.at == null ? null : Date.parse(c.at), Date.parse(c.now));
  expect(out).toEqual(/^\d{4}-/.test(c.out) ? Date.parse(c.out) : c.out);
});
