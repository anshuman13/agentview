import { describe, expect, test } from 'bun:test';
import { EMPTY_HOT_EXIT, isStale, parseHotExit, type View, withBuffers, withView } from './hotExit';
import { EMPTY_TABS, tabsOf } from './tabs';

const view = (file: string): View => ({
  tabs: tabsOf([file]),
  file,
  split: false,
  focused: 0,
  other: { tabs: EMPTY_TABS, file: null, from: null },
});

describe('hot exit store', () => {
  test('saves the unsaved buffers and restores them from the stored text', () => {
    const saved = withBuffers(EMPTY_HOT_EXIT, new Map([['c1\na.ts', { text: 'x', mtime: 5 }]]));
    const restored = parseHotExit(JSON.stringify(saved));
    expect(restored.buffers).toEqual({ 'c1\na.ts': { text: 'x', mtime: 5 } });
  });

  test('a saved or dropped buffer leaves the record', () => {
    const saved = withBuffers(EMPTY_HOT_EXIT, new Map([['c1\na.ts', { text: 'x' }]]));
    expect(withBuffers(saved, new Map()).buffers).toEqual({});
  });

  test('keeps one view per chat and replaces it on a later write', () => {
    let saved = withView(EMPTY_HOT_EXIT, 'c1', view('a.ts'));
    saved = withView(saved, 'c2', view('b.ts'));
    saved = withView(saved, 'c1', view('c.ts'));
    expect(Object.keys(saved.views)).toEqual(['c2', 'c1']);
    expect(parseHotExit(JSON.stringify(saved)).views.c1.tabs.files).toEqual(['c.ts']);
  });

  test('bad stored text restores nothing', () => {
    expect(parseHotExit('{')).toEqual(EMPTY_HOT_EXIT);
    expect(parseHotExit(null)).toEqual(EMPTY_HOT_EXIT);
  });

  test('a buffer read at another disk mtime is stale', () => {
    expect(isStale({ text: 'x', mtime: 1 }, 2)).toBe(true);
    expect(isStale({ text: 'x', mtime: 2 }, 2)).toBe(false);
    expect(isStale({ text: 'x' }, 2)).toBe(false);
    expect(isStale(undefined, 2)).toBe(false);
  });
});
