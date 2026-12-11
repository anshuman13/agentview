import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { getState, setUi, useCodeDir, useStore } from '../../../app/store';
import { MAC } from '../../../app/shell/workbench/keys';
import { Menu, Tabs, type TabItem } from '../../../ui';
import { FileIcon } from '../../files/FileIcon';
import { useDirtyPaths } from '../buffers';
import { useCloseGuard } from './closeDirty';
import { closeGuarded, TabMenuItems } from './TabMenu';
import { fileAction } from '../saveActions';
import { SaveAsInput } from './saveAs';
import { keepTab, moveTab, pinTab, tabName, tabTitle } from './tabs';
import {
  canDropTab,
  dragOverGroup,
  dropTab,
  endTabDrag,
  focusGroup,
  getGroups,
  getTabs,
  moveShownToGroup,
  newUntitled,
  reopenClosed,
  setTabs,
  showTab,
  splitEditor,
  startTabDrag,
  useGroups,
  useTabDrag,
  useTabs,
  type Group,
} from './tabStore';

export const FILE_TAB = 'file:';

type Guard = ReturnType<typeof useCloseGuard>['guard'];

type TabAct =
  | 'new'
  | 'saveAs'
  | 'close'
  | 'reopen'
  | 'prev'
  | 'next'
  | 'split'
  | 'group1'
  | 'group2'
  | 'movePrev'
  | 'moveNext';

// The tab key a keydown means: ⌘N new untitled file, ⇧⌘S Save As, ⌘W, ⇧⌘T, ⌥⌘←/→, ⌃Tab / ⌃⇧Tab, ⌘\ split, ⌘1 / ⌘2 group
// focus and ⌃⌘← / ⌃⌘→ move the shown tab into the left or right group.
const TAB_KEYS: [string, (e: KeyboardEvent, mod: boolean) => boolean, TabAct][] = [
  ['arrowleft', (e) => e.ctrlKey && e.metaKey && !e.altKey, 'movePrev'],
  ['arrowright', (e) => e.ctrlKey && e.metaKey && !e.altKey, 'moveNext'],
  ['n', (e, mod) => mod && !e.altKey && !e.shiftKey, 'new'],
  ['s', (e, mod) => mod && !e.altKey && e.shiftKey, 'saveAs'],
  ['w', (e, mod) => mod && !e.altKey && !e.shiftKey, 'close'],
  ['t', (e, mod) => mod && !e.altKey && e.shiftKey, 'reopen'],
  ['arrowleft', (e, mod) => mod && e.altKey, 'prev'],
  ['arrowright', (e, mod) => mod && e.altKey, 'next'],
  ['tab', (e) => e.ctrlKey && !e.metaKey && e.shiftKey, 'prev'],
  ['tab', (e) => e.ctrlKey && !e.metaKey && !e.shiftKey, 'next'],
  ['\\', (e, mod) => mod && !e.altKey && !e.shiftKey, 'split'],
  ['1', (e, mod) => mod && !e.altKey && !e.shiftKey, 'group1'],
  ['2', (e, mod) => mod && !e.altKey && !e.shiftKey, 'group2'],
];
const tabKey = (e: KeyboardEvent): TabAct | null =>
  TAB_KEYS.find(([key, when]) => e.key.toLowerCase() === key && when(e, MAC ? e.metaKey : e.ctrlKey))?.[2] ?? null;

// ⌘1 / ⌘2: the group takes focus and its text the caret; nothing happens without a split.
function focusGroupKey(g: Group) {
  if (!getGroups().split) return false;
  focusGroup(g);
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.cd-group.focused .cm-content')?.focus());
  return true;
}

// ⌘N and ⇧⌘T work with no file shown.
function openTabKey(act: 'new' | 'reopen', showFile: () => void) {
  if (act === 'new') newUntitled();
  else if (getTabs().closed.length) reopenClosed();
  else return false;
  showFile();
  return true;
}

// ⌘1 / ⌘2 focus a group, ⌃⌘← / ⌃⌘→ move the shown tab into one.
const GROUP_KEYS = {
  group1: () => focusGroupKey(0),
  group2: () => focusGroupKey(1),
  movePrev: () => moveShownToGroup(-1),
  moveNext: () => moveShownToGroup(1),
};

function runTabKey(act: TabAct, fileShown: boolean, guard: Guard, showFile: () => void): boolean {
  if (act === 'new' || act === 'reopen') return openTabKey(act, showFile);
  const shown = getState().ui.openFile;
  if (!fileShown || !shown) return false;
  if (act in GROUP_KEYS) return GROUP_KEYS[act as keyof typeof GROUP_KEYS]();
  if (act === 'split') splitEditor();
  else if (act === 'saveAs') fileAction('saveAs')();
  else if (act === 'close') closeGuarded(guard, [shown]);
  else showTab(act === 'prev' ? -1 : 1);
  return true;
}

// Only group 0's strip listens, so a split does not run a key twice.
function useTabKeys(owner: boolean, fileShown: boolean, guard: Guard, showFile: () => void) {
  const fresh = useRef({ guard, showFile });
  fresh.current = { guard, showFile };
  useEffect(() => {
    if (!owner) return;
    const onKey = (e: KeyboardEvent) => {
      const act = tabKey(e);
      if (act && runTabKey(act, fileShown, fresh.current.guard, fresh.current.showFile)) e.preventDefault();
    };
    // The palette's File: New Untitled Text File.
    const onCommand = (e: Event) => {
      if ((e as CustomEvent<{ id: string }>).detail.id === 'untitled')
        runTabKey('new', fileShown, fresh.current.guard, fresh.current.showFile);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('agentview:command', onCommand);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('agentview:command', onCommand);
    };
  }, [owner, fileShown]);
}

// One group's file tabs and shown file; any action on a tab focuses its group first, so it acts on `getTabs()`.
function useGroupTabs(group: Group) {
  const groups = useGroups();
  const focusedTabs = useTabs();
  const openFile = useStore((s) => s.ui.openFile);
  const focused = !groups.split || groups.focused === group;
  return focused ? { tabs: focusedTabs, shown: openFile } : { tabs: groups.other.tabs, shown: groups.other.file };
}

// The editor strip's file tabs: one per open file, with drag to reorder, middle-click close and a context menu.
// Group 0's tabs sit in the shell's strip, which also owns the tab keys; a split's right group has its own strip.
export function useFileTabs(fileShown: boolean, showFile: () => void, group: Group = 0) {
  const chat = useStore((s) => s.session.id);
  const cwd = useCodeDir();
  const { tabs, shown } = useGroupTabs(group);
  const dirty = useDirtyPaths(chat);
  const { guard, dialog } = useCloseGuard();
  const [drag, setDrag] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const point = useRef<HTMLSpanElement>(null);
  useTabKeys(group === 0, fileShown, guard, showFile);
  const inGroup =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A) => {
      focusGroup(group);
      fn(...a);
    };

  // The menu opens at the pointer: the point is placed before the Menu below measures it.
  const placePoint = (el: HTMLSpanElement | null) => {
    point.current = el;
    if (el && menu) Object.assign(el.style, { left: `${menu.x}px`, top: `${menu.y}px` });
  };
  const close = inGroup((f: string) => closeGuarded(guard, [f]));
  const crossDrag = useTabDrag();
  const across = Boolean(crossDrag && crossDrag.group !== group);
  const sameDrop = inGroup((f: string) => {
    if (drag) setTabs(moveTab(getTabs(), drag, getTabs().files.indexOf(f)));
    setDrag(null);
  });
  const drop = (e: DragEvent, f?: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (canDropTab(group)) dropTab(group, f === undefined ? undefined : tabs.files.indexOf(f));
    else if (f !== undefined) sameDrop(f);
  };
  const dragOver = (e: DragEvent) => {
    if (!drag && !canDropTab(group)) return;
    e.preventDefault();
    if (canDropTab(group)) dragOverGroup(group);
  };
  // The strip around the tabs takes a tab from the other group at its end.
  const strip = {
    className: across && crossDrag?.over === group ? 'drop-target' : undefined,
    attrs: {
      onDragOver: dragOver,
      onDragLeave: (e: DragEvent<HTMLDivElement>) =>
        !e.currentTarget.contains(e.relatedTarget as Node) && dragOverGroup(null),
      onDrop: (e: DragEvent) => drop(e),
    },
  };
  const items: TabItem[] = tabs.files.map((f) => {
    const name = tabName(f);
    const pinned = tabs.pinned.includes(f);
    return {
      id: FILE_TAB + f,
      label: name,
      title: tabTitle(f),
      icon: <FileIcon name={name} />,
      dirty: dirty.includes(f),
      pinned,
      onClose: pinned ? inGroup(() => setTabs(pinTab(getTabs(), f, false))) : () => close(f),
      closeLabel: `${pinned ? 'Unpin' : 'Close'} ${name}`,
      className: [drag === f && 'dragging', tabs.preview === f && 'preview'].filter(Boolean).join(' ') || undefined,
      attrs: {
        draggable: true,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', f);
          setDrag(f);
          startTabDrag(group, f);
        },
        onDragEnd: () => {
          setDrag(null);
          endTabDrag();
        },
        onDragOver: dragOver,
        onDrop: (e) => drop(e, f),
        onMouseDown: (e) => e.button === 1 && e.preventDefault(),
        onDoubleClick: inGroup(() => setTabs(keepTab(getTabs(), f))),
        onAuxClick: (e) => e.button === 1 && !pinned && close(f),
        onContextMenu: inGroup((e) => {
          e.preventDefault();
          setMenu({ path: f, x: e.clientX + 2, y: e.clientY });
        }),
      },
    };
  });
  const overlay = (
    <>
      {menu && (
        <span className="ed-tabmenu">
          <span ref={placePoint} className="lr-point" />
          <Menu trigger={point} anchor={point} onClose={() => setMenu(null)}>
            {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: closes the menu after an item's click */}
            <span className="ed-tabmenu-items" onClick={() => setMenu(null)}>
              <TabMenuItems path={menu.path} tabs={tabs} dirty={dirty} cwd={cwd} guard={guard} />
            </span>
          </Menu>
        </span>
      )}
      {dialog}
      {group === 0 && <SaveAsInput />}
    </>
  );
  // Picks a tab: its group takes focus and shows the file.
  const pick = (f: string) => {
    focusGroup(group);
    if (f !== getState().ui.openFile) setUi({ openFile: f, follow: false });
    showFile();
  };
  return { items, overlay, shown, pick, strip };
}

const stay = () => undefined;

// The tab strip of a split's right group, beside the shell strip.
export function GroupTabs({ group, trailing }: { group: Group; trailing?: ReactNode }) {
  const { items, overlay, shown, pick, strip } = useFileTabs(true, stay, group);
  return (
    <>
      <Tabs
        variant="bar"
        label={`Editor group ${group + 1}`}
        items={items}
        value={shown ? FILE_TAB + shown : ''}
        onChange={(id) => pick(id.slice(FILE_TAB.length))}
        trailing={trailing}
        className={strip.className}
        attrs={strip.attrs}
      />
      {overlay}
    </>
  );
}
