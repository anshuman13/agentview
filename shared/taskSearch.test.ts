import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { searchTasks } from './taskSearch';

const fx = JSON.parse(readFileSync(new URL('./fixtures/task-search.json', import.meta.url), 'utf8'));

describe('searchTasks', () => {
  for (const c of fx.cases) it(c.name, () => expect(searchTasks(fx.rows, c.query).map((r: { id: string }) => r.id)).toEqual(c.ids));
});
