import { setUi } from '../../../app/store';
import { MenuItem, MenuSeparator } from '../../../ui';
import { command } from '../../../ui/util';
import { keyText } from '../../../app/shell/workbench/keys';
import { CopyPathItems } from '../../files/CopyPathItems';
import { HistoryItems } from '../../blame/HistoryItems';
import { closeFiles, getGroups, getTabs, moveToOtherGroup, setTabs, splitEditor } from './tabStore';
import { othersOf, pinTab, rightOf, savedOf, type TabState } from './tabs';

type Guard = (paths: string[], close: () => void) => void;

export const closeGuarded = (guard: Guard, paths: string[]) => {
  if (paths.length) guard(paths, () => closeFiles(paths));
};

// Split Right: the tab opens again in a new right group.
function splitRight(path: string) {
  setUi({ openFile: path, follow: false });
  splitEditor();
}

// The context menu of a file tab and of an Open editors row.
export function TabMenuItems({
  path,
  tabs,
  dirty,
  cwd,
  guard,
}: {
  path: string;
  tabs: TabState;
  dirty: string[];
  cwd: string;
  guard: Guard;
}) {
  const pinned = tabs.pinned.includes(path);
  const close = (paths: string[]) => () => closeGuarded(guard, paths);
  return (
    <>
      <MenuItem icon="close" shortcut={keyText('⌘W')} onClick={close([path])}>
        Close
      </MenuItem>
      <MenuItem icon="close-all" disabled={!othersOf(tabs, path).length} onClick={close(othersOf(tabs, path))}>
        Close Others
      </MenuItem>
      <MenuItem disabled={!rightOf(tabs, path).length} onClick={close(rightOf(tabs, path))}>
        Close to the Right
      </MenuItem>
      <MenuItem disabled={!savedOf(tabs, dirty).length} onClick={close(savedOf(tabs, dirty))}>
        Close Saved
      </MenuItem>
      <MenuItem onClick={close(tabs.files)}>Close All</MenuItem>
      <MenuSeparator />
      <MenuItem icon={pinned ? 'pinned' : 'pin'} onClick={() => setTabs(pinTab(getTabs(), path, !pinned))}>
        {pinned ? 'Unpin' : 'Pin'}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="split-horizontal" disabled={getGroups().split} onClick={() => splitRight(path)}>
        Split Right
      </MenuItem>
      <MenuItem
        disabled={!getGroups().split && tabs.files.length < 2}
        shortcut={keyText(getGroups().split && getGroups().focused === 1 ? '⌃⌘←' : '⌃⌘→')}
        onClick={() => moveToOtherGroup(path)}
      >
        Move to Other Group
      </MenuItem>
      <MenuSeparator />
      <CopyPathItems path={path} cwd={cwd} />
      <MenuItem
        icon="list-tree"
        onClick={() => {
          setUi({ openFile: path, follow: false });
          command('view:explorer');
        }}
      >
        Reveal in Explorer
      </MenuItem>
      <HistoryItems path={path} />
    </>
  );
}
