import { describe, expect, it } from 'bun:test';
import {
  closeTabs,
  moveTab,
  moveTabs,
  nextShown,
  openTab,
  othersOf,
  pinTab,
  reopenTab,
  rightOf,
  savedOf,
  stepTab,
  tabsOf,
} from './tabs';

describe('editor tabs', () => {
  it('opens a file once, at the end', () => {
    const s = openTab(openTab(tabsOf(['a']), 'b'), 'a');
    expect(s.files).toEqual(['a', 'b']);
  });

  it('closes files onto the reopen stack, newest last, at most 10', () => {
    let s = tabsOf(Array.from({ length: 12 }, (_, i) => `f${i}`));
    for (const f of [...s.files]) s = closeTabs(s, [f]);
    expect(s.files).toEqual([]);
    expect(s.closed).toEqual(Array.from({ length: 10 }, (_, i) => `f${i + 2}`));
    const r = reopenTab(s);
    expect(r?.path).toBe('f11');
    expect(r?.state.files).toEqual(['f11']);
    expect(reopenTab(r?.state ?? tabsOf([]))?.path).toBe('f10');
  });

  it('skips closed files that are open again and drops them from the stack when opened', () => {
    const s = openTab(closeTabs(tabsOf(['a', 'b']), ['a', 'b']), 'b');
    expect(s.closed).toEqual(['a']);
    expect(reopenTab(tabsOf(['a']))).toBeNull();
  });

  it('keeps pinned tabs first and out of Close Others, to the Right and Saved', () => {
    const s = pinTab(tabsOf(['a', 'b', 'c', 'd']), 'c', true);
    expect(s.files).toEqual(['c', 'a', 'b', 'd']);
    expect(othersOf(s, 'b')).toEqual(['a', 'd']);
    expect(rightOf(s, 'c')).toEqual(['a', 'b', 'd']);
    expect(rightOf(s, 'b')).toEqual(['d']);
    expect(savedOf(s, ['a'])).toEqual(['b', 'd']);
    const closed = closeTabs(s, othersOf(s, 'b'));
    expect(closed.files).toEqual(['c', 'b']);
    expect(pinTab(closed, 'c', false)).toEqual({ ...closed, pinned: [] });
  });

  it('reorders within the pinned or unpinned group', () => {
    const s = pinTab(tabsOf(['a', 'b', 'c']), 'a', true);
    expect(moveTab(s, 'c', 1).files).toEqual(['a', 'c', 'b']);
    expect(moveTab(s, 'c', 0).files).toEqual(['a', 'c', 'b']);
    expect(moveTab(s, 'a', 2).files).toEqual(['a', 'b', 'c']);
    expect(moveTab(s, 'b', 9).files).toEqual(['a', 'c', 'b']);
  });

  it('shows the right neighbour after closing the shown file, else the left one', () => {
    expect(nextShown(['a', 'b', 'c'], ['a', 'c'], 'b')).toBe('c');
    expect(nextShown(['a', 'b', 'c'], ['a', 'b'], 'c')).toBe('b');
    expect(nextShown(['a', 'b', 'c'], ['b'], 'c')).toBe('b');
    expect(nextShown(['a', 'b'], ['b'], 'b')).toBe('b');
    expect(nextShown(['a'], [], 'a')).toBeNull();
  });

  it('steps between tabs with wrap-around', () => {
    const s = tabsOf(['a', 'b', 'c']);
    expect(stepTab(s, 'c', 1)).toBe('a');
    expect(stepTab(s, 'a', -1)).toBe('c');
    expect(stepTab(s, null, 1)).toBe('a');
    expect(stepTab(tabsOf([]), 'a', 1)).toBeNull();
  });

  it('moves tabs, pins and the reopen stack with a renamed file or folder', () => {
    const s = { files: ['src/a.ts', 'src/ab.ts', 'b.ts'], pinned: ['src/a.ts'], closed: ['src/x/c.ts'] };
    expect(moveTabs(s, 'src/a.ts', 'lib/a.ts')).toEqual({
      files: ['lib/a.ts', 'src/ab.ts', 'b.ts'],
      pinned: ['lib/a.ts'],
      closed: ['src/x/c.ts'],
    });
    expect(moveTabs(s, 'src', 'app').closed).toEqual(['app/x/c.ts']);
  });
});
