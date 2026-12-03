import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { hitState, matchHits, searchTasks } from './taskSearch';

const fx = JSON.parse(readFileSync(new URL('./fixtures/task-search.json', import.meta.url), 'utf8'));

describe('searchTasks', () => {
  for (const c of fx.cases) it(c.name, () => expect(searchTasks(fx.rows, c.query).map((r: { id: string }) => r.id)).toEqual(c.ids));
});

describe('searchTasks filters', () => {
  const now = new Date(fx.filters.now).getTime();
  for (const c of fx.filters.cases) it(c.name, () => expect(searchTasks(fx.filters.rows, c.query, now).map((r: { id: string }) => r.id)).toEqual(c.ids));
});

describe('matchHits', () => {
  for (const c of fx.highlight) it(c.name, () => expect(matchHits(c.text, c.query)).toEqual(c.hits));
});

describe('hitState', () => {
  const fmt = { due: String, day: String };
  for (const c of fx.states.cases) it(c.name, () => expect(hitState(c.row, fx.states.now, fmt)).toBe(c.state));
});
