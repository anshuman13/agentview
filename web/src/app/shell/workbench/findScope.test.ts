import { describe, expect, it } from 'bun:test';
import { findScope, type FindFocus, type FindScope } from './findScope';
import type { List } from '../../../hub/view';

describe('findScope', () => {
  const cases: [string, FindFocus, boolean, boolean, List | null, FindScope][] = [
    ['a sheet, dialog or palette', 'modal', true, true, 'tasks', null],
    ['terminal', 'terminal', true, false, 'today', null],
    ['file editor', 'editor', true, true, 'tasks', null],
    ['sidebar with a chat', 'sidebar', true, false, 'today', 'chat'],
    ['composer', 'chat', true, true, 'tasks', 'chat'],
    ['Codex Tasks', 'codex', true, true, 'tasks', 'tasks'],
    ['wiki index', 'codex', true, true, 'wiki', 'wiki'],
    ['a wiki page', 'codex', true, true, null, 'search'],
    ['Codex Meetings', 'codex', true, true, 'meetings', 'search'],
    ['Codex shown and no chat', 'none', false, true, 'tasks', 'tasks'],
    ['nothing focused with Codex and a chat', 'none', true, true, 'tasks', 'chat'],
    ['nothing shown', 'none', false, false, 'today', null],
  ];
  it('picks the find scope from focus and the shown panes', () => {
    for (const [name, focus, chatShown, codexShown, list, expected] of cases)
      expect([name, findScope({ focus, chatShown, codexShown, list })]).toEqual([name, expected]);
  });
});
