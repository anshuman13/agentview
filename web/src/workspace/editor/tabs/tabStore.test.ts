import { afterAll, describe, expect, it } from 'bun:test';
import { getState, setUi } from '../../../app/store';
import { dropPaths, focusGroup, getGroups, getTabs, movePaths, setTabs, splitEditor } from './tabStore';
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
