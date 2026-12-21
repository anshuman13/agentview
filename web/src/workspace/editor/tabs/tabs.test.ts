import { describe, expect, it } from 'bun:test';
import {
  closeTabs,
  moveTabs,
  openTab,
  othersOf,
  pinTab,
  reopenTab,
  rightOf,
  savedOf,
  tabsOf,
  untitledName,
} from './tabs';

describe('editor tabs', () => {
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

  it('moves tabs, pins and the reopen stack with a renamed file or folder', () => {
    const s = {
      files: ['src/a.ts', 'src/ab.ts', 'b.ts'],
      pinned: ['src/a.ts'],
      closed: ['src/x/c.ts'],
      preview: 'src/ab.ts',
    };
    expect(moveTabs(s, 'src/a.ts', 'lib/a.ts')).toEqual({
      files: ['lib/a.ts', 'src/ab.ts', 'b.ts'],
      pinned: ['lib/a.ts'],
      closed: ['src/x/c.ts'],
      preview: 'src/ab.ts',
    });
    expect(moveTabs(s, 'src', 'app').closed).toEqual(['app/x/c.ts']);
    expect(moveTabs(s, 'src', 'app').preview).toBe('app/ab.ts');
  });

  it('replaces the preview tab in its place with the next preview open', () => {
    let s = openTab(tabsOf(['a']), 'b', true);
    s = openTab(openTab(s, 'c'), 'd', true);
    expect(s.files).toEqual(['a', 'd', 'c']);
    expect(s.preview).toBe('d');
    expect(openTab(s, 'a', true)).toBe(s);
  });

  it('never opens untitled or dirty files as preview and keeps a dirty preview tab', () => {
    expect(openTab(tabsOf([]), untitledName([]), true).preview ?? null).toBeNull();
    expect(openTab(tabsOf([]), 'a', true, ['a']).preview ?? null).toBeNull();
    const s = openTab(openTab(tabsOf([]), 'a', true), 'b', true, ['a']);
    expect(s.files).toEqual(['a', 'b']);
    expect(s.preview).toBe('b');
  });
});
