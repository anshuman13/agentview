import { describe, expect, it } from 'bun:test';
import type { ItemRow } from './data/sync';
import { assistantPage, openTask } from './codexLogic';

const row = (profile: string, id: string, deleted = false) => ({ profile, id, deleted }) as unknown as ItemRow;
const items = [row('work', 'a'), row('personal', 'b'), row('work', 'gone', true)];

describe('openTask', () => {
  it('finds the open task by key', () => {
    expect(openTask('tasks', 'work:a', items)).toBe(items[0]);
  });
  it('follows a task moved to the other profile', () => {
    expect(openTask('tasks', 'work:b', items)).toBe(items[1]);
  });
  it('skips deleted rows, other lists and no open task', () => {
    expect(openTask('tasks', 'work:gone', items)).toBeUndefined();
    expect(openTask('today', 'work:a', items)).toBeUndefined();
    expect(openTask('tasks', null, items)).toBeUndefined();
  });
});

describe('assistantPage', () => {
  it('is locked until the hub is ready', () => {
    expect(assistantPage(false, 'tasks', 'work:a', null, items)).toEqual({ kind: 'locked' });
  });
  it('opens the editor before a tag page', () => {
    expect(assistantPage(true, 'tasks', 'work:a', 'x', items)).toEqual({ kind: 'editor', row: items[0] });
  });
  it('opens a tag page on tasks only', () => {
    expect(assistantPage(true, 'tasks', null, 'x', items)).toEqual({ kind: 'tag', tag: 'x' });
    expect(assistantPage(true, 'today', null, 'x', items)).toEqual({ kind: 'list', list: 'today' });
  });
  it('picks a lazy page for the other lists', () => {
    expect(assistantPage(true, 'wiki', 'work:a', null, items)).toEqual({ kind: 'page', list: 'wiki' });
    expect(assistantPage(true, 'search', null, null, items)).toEqual({ kind: 'page', list: 'search' });
  });
  it('shows the task list when a missing task is open', () => {
    expect(assistantPage(true, 'tasks', 'work:zz', null, items)).toEqual({ kind: 'list', list: 'tasks' });
  });
});
