import { each } from '../testEach';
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
  shownScope,
  TASK_CHIPS,
  toggleToken,
} from './taskSearch';

const fx = JSON.parse(readFileSync(new URL('../fixtures/task-search.json', import.meta.url), 'utf8'));

describe('searchTasks', () => {
  each('fx.cases', fx.cases, (c) =>
    expect(searchTasks<SearchRow & { id: string }>(fx.rows, c.query).map((r) => r.id)).toEqual(c.ids),
  );
});

describe('searchTasks filters', () => {
  const now = new Date(fx.filters.now).getTime();
  each('fx.filters.cases', fx.filters.cases, (c) =>
    expect(searchTasks<SearchRow & { id: string }>(fx.filters.rows, c.query, now).map((r) => r.id)).toEqual(c.ids),
  );
});

describe('matchHits', () => {
  each('fx.highlight', fx.highlight, (c) => expect(matchHits(c.text, c.query)).toEqual(c.hits));
});

describe('task chips', () => {
  it('match the fixture labels', () => expect(TASK_CHIPS.map((c) => ({ ...c }))).toEqual(fx.chips.labels));
  each('fx.chips.cases', fx.chips.cases, (c) => {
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

describe('shownScope', () => {
  each('fx.scopes', fx.scopes, (c) => expect(shownScope(c.scope, c.hits)).toBe(c.out));
});

describe('hitState', () => {
  const fmt = { due: String, day: String };
  each('fx.states.cases', fx.states.cases, (c) => expect(hitState(c.row, fx.states.now, fmt)).toBe(c.state));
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
  each('marks.cases', marks.cases, (c) =>
    expect(searchMarks(c.row, c.query)).toEqual({ title: c.title, snip: c.snip }),
  );
});
