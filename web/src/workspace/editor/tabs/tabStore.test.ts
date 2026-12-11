import { afterAll, describe, expect, it } from 'bun:test';
import { getState, setUi } from '../../../app/store';
import {
  dropPaths,
  focusGroup,
  getGroups,
  getTabs,
  moveShownToGroup,
  moveToOtherGroup,
  movePaths,
  resetGroups,
  setTabs,
  splitEditor,
} from './tabStore';
import { tabsOf, underPath } from './tabs';

// setUi updates the window title.
const g = globalThis as Record<string, unknown>;
g.document ??= { title: '' };
afterAll(() => delete g.document);

describe('tab store groups', () => {
  it('moves a folder path in both groups and the shown file, then a delete closes both', () => {
    setTabs(tabsOf(['src/a.ts', 'README.md']));
    setUi({ openFile: 'src/a.ts' });
    splitEditor();
    setTabs(tabsOf(['src/a.ts', 'src/b/c.ts']));
    setUi({ openFile: 'src/b/c.ts' });

    movePaths('src', 'app');
    expect(getTabs().files).toEqual(['app/a.ts', 'app/b/c.ts']);
    expect(getState().ui.openFile).toBe('app/b/c.ts');
    expect(getGroups().other.tabs.files).toEqual(['app/a.ts', 'README.md']);
    expect(getGroups().other.file).toBe('app/a.ts');

    focusGroup(0);
    dropPaths((p) => underPath(p, 'app'));
    expect(getGroups().split).toBe(false);
    expect(getTabs()).toEqual({ files: ['README.md'], pinned: [], closed: [], preview: null });
    expect(getState().ui.openFile).toBe('README.md');
  });
});

describe('move editor to the other group', () => {
  const start = (files: string[], shown: string, extra: Partial<ReturnType<typeof getTabs>> = {}) => {
    resetGroups();
    setTabs({ ...tabsOf(files), ...extra });
    setUi({ openFile: shown });
  };

  it('splits first with one group and keeps the preview mark', () => {
    start(['a.ts', 'b.ts'], 'b.ts', { preview: 'b.ts' });
    expect(moveShownToGroup(1)).toBe(true);
    expect(getGroups()).toMatchObject({ split: true, focused: 1 });
    expect(getTabs()).toEqual({ files: ['b.ts'], pinned: [], closed: [], preview: 'b.ts' });
    expect(getGroups().other).toMatchObject({ file: 'a.ts', tabs: { files: ['a.ts'], preview: null, closed: [] } });
    expect(getState().ui.openFile).toBe('b.ts');
  });

  it('moves a pinned tab at a place, and the last tab closes its group', () => {
    start(['a.ts', 'b.ts'], 'a.ts');
    splitEditor();
    setTabs({ ...tabsOf(['p.ts', 'c.ts']), pinned: ['p.ts'] });
    setUi({ openFile: 'p.ts' });
    moveToOtherGroup('p.ts', 1);
    expect(getGroups().focused).toBe(0);
    expect(getTabs()).toMatchObject({ files: ['p.ts', 'a.ts', 'b.ts'], pinned: ['p.ts'] });
    expect(getGroups().other).toMatchObject({ file: 'c.ts', tabs: { files: ['c.ts'], pinned: [] } });

    focusGroup(1);
    expect(moveShownToGroup(1)).toBe(false);
    moveShownToGroup(-1);
    expect(getGroups().split).toBe(false);
    expect(getTabs().files).toEqual(['p.ts', 'a.ts', 'b.ts', 'c.ts']);
    expect(getState().ui.openFile).toBe('c.ts');
  });

  it('shows the tab the other group already has once', () => {
    start(['a.ts', 'b.ts'], 'a.ts');
    splitEditor();
    setTabs(tabsOf(['a.ts', 'c.ts']));
    moveToOtherGroup('a.ts');
    expect(getGroups().focused).toBe(0);
    expect(getTabs().files).toEqual(['a.ts', 'b.ts']);
    expect(getGroups().other.tabs.files).toEqual(['c.ts']);
    expect(getGroups().other.file).toBe('c.ts');
  });

  it('leaves a lone tab in one group where it is', () => {
    start(['a.ts'], 'a.ts');
    expect(moveShownToGroup(1)).toBe(false);
    expect(getGroups().split).toBe(false);
  });
});
