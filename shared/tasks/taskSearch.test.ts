import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  filterChipsShown,
  hasToken,
  hitState,
  matchHits,
  searchMarks,
  type SearchRow,
  searchTasks,
  TASK_CHIPS,
  toggleToken,
} from './taskSearch';

const fx = JSON.parse(readFileSync(new URL('../fixtures/task-search.json', import.meta.url), 'utf8'));

describe('searchTasks', () => {
  for (const c of fx.cases)
    it(c.name, () => expect(searchTasks<SearchRow & { id: string }>(fx.rows, c.query).map((r) => r.id)).toEqual(c.ids));
});

describe('searchTasks filters', () => {
  const now = new Date(fx.filters.now).getTime();
  for (const c of fx.filters.cases)
    it(c.name, () =>
      expect(searchTasks<SearchRow & { id: string }>(fx.filters.rows, c.query, now).map((r) => r.id)).toEqual(c.ids),
    );
});

describe('matchHits', () => {
  for (const c of fx.highlight) it(c.name, () => expect(matchHits(c.text, c.query)).toEqual(c.hits));
});

describe('task chips', () => {
  it('match the fixture labels', () => expect(TASK_CHIPS.map((c) => ({ ...c }))).toEqual(fx.chips.labels));
  for (const c of fx.chips.cases)
    it(c.name, () => {
      const out = toggleToken(c.query, c.token);
      expect(out).toBe(c.out);
      expect(TASK_CHIPS.filter((t) => hasToken(out, t.token)).map((t) => t.token)).toEqual(c.on);
    });
});

describe('filterChipsShown', () => {
  it('shows the row under All and Tasks only', () =>
    expect((['all', 'tasks', 'meetings', 'transcripts', 'wiki', 'jobs'] as const).filter(filterChipsShown)).toEqual([
      'all',
      'tasks',
    ]));
});

describe('hitState', () => {
  const fmt = { due: String, day: String };
  for (const c of fx.states.cases) it(c.name, () => expect(hitState(c.row, fx.states.now, fmt)).toBe(c.state));
});

describe('searchTasks title tier', () => {
  it('ranks a titleless note whose text holds every word with title hits', () => {
    const rows = [
      { id: 'a', title: 'Plan', text: 'budget review' },
      { id: 'b', title: '', text: 'budget review notes', status: 'open' },
    ];
    expect(searchTasks(rows, 'budget review').map((r) => r.id)).toEqual(['b', 'a']);
  });
});

describe('searchMarks', () => {
  const marks = JSON.parse(readFileSync(new URL('../fixtures/search-marks.json', import.meta.url), 'utf8'));
  for (const c of marks.cases)
    it(c.name, () => expect(searchMarks(c.row, c.query)).toEqual({ title: c.title, snip: c.snip }));
});
