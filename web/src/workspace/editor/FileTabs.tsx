import { useEffect, useRef, useState, type DragEvent } from 'react';
import { getState, useCodeDir, useStore } from '../../app/store';
import { MAC } from '../../app/shell/workbench/keys';
import { Menu, type TabItem } from '../../ui';
import { FileIcon } from '../files/FileIcon';
import { useDirtyPaths } from './buffers';
import { useCloseGuard } from './closeDirty';
import { closeGuarded, TabMenuItems } from './TabMenu';
import { moveTab, pinTab } from './tabs';
import { getTabs, reopenClosed, setTabs, showTab, useTabs } from './tabStore';

export const FILE_TAB = 'file:';

type Guard = ReturnType<typeof useCloseGuard>['guard'];

type TabAct = 'close' | 'reopen' | 'prev' | 'next';

// The tab key a keydown means: ⌘W, ⇧⌘T, ⌥⌘←/→ and ⌃Tab / ⌃⇧Tab.
const TAB_KEYS: [string, (e: KeyboardEvent, mod: boolean) => boolean, TabAct][] = [
  ['w', (e, mod) => mod && !e.altKey && !e.shiftKey, 'close'],
  ['t', (e, mod) => mod && !e.altKey && e.shiftKey, 'reopen'],
  ['arrowleft', (e, mod) => mod && e.altKey, 'prev'],
  ['arrowright', (e, mod) => mod && e.altKey, 'next'],
  ['tab', (e) => e.ctrlKey && !e.metaKey && e.shiftKey, 'prev'],
  ['tab', (e) => e.ctrlKey && !e.metaKey && !e.shiftKey, 'next'],
];
const tabKey = (e: KeyboardEvent): TabAct | null =>
  TAB_KEYS.find(([key, when]) => e.key.toLowerCase() === key && when(e, MAC ? e.metaKey : e.ctrlKey))?.[2] ?? null;

function runTabKey(act: TabAct, fileShown: boolean, guard: Guard, showFile: () => void): boolean {
  if (act === 'reopen') {
    if (!getTabs().closed.length) return false;
    reopenClosed();
    showFile();
    return true;
  }
  const shown = getState().ui.openFile;
  if (!fileShown || !shown) return false;
  if (act === 'close') closeGuarded(guard, [shown]);
  else showTab(act === 'prev' ? -1 : 1);
  return true;
}

function useTabKeys(fileShown: boolean, guard: Guard, showFile: () => void) {
  const fresh = useRef({ guard, showFile });
  fresh.current = { guard, showFile };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const act = tabKey(e);
      if (act && runTabKey(act, fileShown, fresh.current.guard, fresh.current.showFile)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fileShown]);
}

// The editor strip's file tabs: one per open file, with drag to reorder, middle-click close and a context menu.
export function useFileTabs(fileShown: boolean, showFile: () => void) {
  const chat = useStore((s) => s.session.id);
  const cwd = useCodeDir();
  const tabs = useTabs();
  const dirty = useDirtyPaths(chat);
  const { guard, dialog } = useCloseGuard();
  const [drag, setDrag] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null);
  const point = useRef<HTMLSpanElement>(null);
  useTabKeys(fileShown, guard, showFile);

  // The menu opens at the pointer: the point is placed before the Menu below measures it.
  const placePoint = (el: HTMLSpanElement | null) => {
    point.current = el;
    if (el && menu) Object.assign(el.style, { left: `${menu.x}px`, top: `${menu.y}px` });
  };
  const close = (f: string) => closeGuarded(guard, [f]);
  const drop = (e: DragEvent, f: string) => {
    e.preventDefault();
    if (drag) setTabs(moveTab(getTabs(), drag, getTabs().files.indexOf(f)));
    setDrag(null);
  };
  const items: TabItem[] = tabs.files.map((f) => {
    const name = f.split('/').pop() ?? f;
    const pinned = tabs.pinned.includes(f);
    return {
      id: FILE_TAB + f,
      label: name,
      title: f,
      icon: <FileIcon name={name} />,
      dirty: dirty.includes(f),
      pinned,
      onClose: pinned ? () => setTabs(pinTab(getTabs(), f, false)) : () => close(f),
      closeLabel: `${pinned ? 'Unpin' : 'Close'} ${name}`,
      className: drag === f ? 'dragging' : undefined,
      attrs: {
        draggable: true,
        onDragStart: (e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', f);
          setDrag(f);
        },
        onDragEnd: () => setDrag(null),
        onDragOver: (e) => drag && e.preventDefault(),
        onDrop: (e) => drop(e, f),
        onMouseDown: (e) => e.button === 1 && e.preventDefault(),
        onAuxClick: (e) => e.button === 1 && !pinned && close(f),
        onContextMenu: (e) => {
          e.preventDefault();
          setMenu({ path: f, x: e.clientX + 2, y: e.clientY });
        },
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
    </>
  );
  return { items, overlay };
}
