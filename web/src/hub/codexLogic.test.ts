import { describe, expect, it } from 'bun:test';
import type { ItemRow } from './data/sync';
import { assistantPage, openTask } from './codexLogic';

const row = (profile: string, id: string, deleted = false) => ({ profile, id, deleted }) as unknown as ItemRow;
const items = [row('work', 'a'), row('personal', 'b'), row('work', 'gone', true)];

describe('openTask', () => {
  it('follows a task moved to the other profile', () => {
    expect(openTask('tasks', 'work:b', items)).toBe(items[1]);
  });
});

describe('assistantPage', () => {
  it('is locked until the hub is ready', () => {
    expect(assistantPage(false, 'tasks', 'work:a', null, items)).toEqual({ kind: 'locked' });
  });
});
