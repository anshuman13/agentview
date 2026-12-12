import { type MutableRefObject, useEffect, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { useStore } from '../../../app/store';
import { EmptyState, ListRow, MenuItem, QuickPick, RowList, SectionHeader, toast } from '../../../ui';
import { ago, save, stored } from '../../../ui/util';
import { createStore } from '../../../ui/hooks/createStore';
import { CopyPathMenu } from '../../files/CopyPathItems';
import { isCompare, isUntitled } from '../tabs/tabs';
import { savedFiles } from '../save/saveActions';
import { addEditorCommands, editorStatus } from '../commands';
import { formatTarget } from '../save/format';
import {
  deleteEntry,
  historyBump,
  historyCompare,
  itemText,
  loadTimeline,
  restoreText,
  type TimelineItem,
} from './localHistory';

function useTimeline(path: string | null, chat: string | undefined, on: boolean) {
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const bump = historyBump.use();
  const saved = savedFiles.use();
  // biome-ignore lint/correctness/useExhaustiveDependencies: bump and saved are the triggers that read the list again
  useEffect(() => {
    if (!on || !path) return setItems(null);
    let live = true;
    void loadTimeline(path, chat).then((list) => live && setItems(list));
    return () => {
      live = false;
    };
  }, [on, path, chat, bump, saved]);
  return items;
}

async function withText(path: string, item: TimelineItem, chat: string | undefined, run: (text: string) => unknown) {
  try {
    await run(await itemText(path, item, chat));
  } catch (e) {
    toast(`Could not read the entry: ${(e as Error).message}`);
  }
}

const compareWith = (path: string, item: TimelineItem, chat?: string) =>
  withText(path, item, chat, (text) => historyCompare.set({ path, id: item.id, label: item.label, text }));

const restore = (path: string, item: TimelineItem, chat?: string) =>
  withText(path, item, chat, async (text) => {
    if (!(await restoreText(path, text))) toast('Open the file in the editor to restore it');
  });

// The Explorer's Timeline section: the shown file's Local History snapshots and commits, newest first.
export function TimelineSection() {
  const path = useStore((s) => s.ui.openFile);
  // The editable view's target names the chat of a file linked from another chat.
  const chat = editorStatus.use((s) => {
    const target = s?.view.state.facet(formatTarget);
    return target?.path === path ? target.chat : undefined;
  });
  const cwd = useStore((s) => s.session.cwd);
  const file = path && !isCompare(path) && !isUntitled(path) ? path : null;
  const [open, setOpen] = useState<boolean>(() => stored('explorer.timeline', false));
  const [menu, setMenu] = useState<{ item: TimelineItem; x: number; y: number } | null>(null);
  useEffect(() => save('explorer.timeline', open), [open]);
  const items = useTimeline(file, chat, open);

  return (
    <div className={`ex-outline ex-timeline${open ? ' open' : ''}`}>
      <SectionHeader label="Timeline" open={open} onToggle={() => setOpen(!open)} />
      {open && (
        <RowList label="Timeline" className="ex-outline-list">
          {!file ? (
            <EmptyState look="line" title="The active editor cannot provide timeline information." />
          ) : items && !items.length ? (
            <EmptyState look="line" title="No timeline information was provided." />
          ) : (
            items?.map((item) => (
              <ListRow
                key={`${item.source}:${item.id}`}
                icon={item.source === 'git' ? 'git-commit' : item.source === 'agent' ? 'sparkle' : 'save'}
                label={item.label}
                description={ago(item.at, ' ago')}
                tip={new Date(item.at).toLocaleString()}
                data-source={item.source}
                onClick={() => void compareWith(file, item, chat)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu({ item, x: e.clientX, y: e.clientY });
                }}
              />
            ))
          )}
        </RowList>
      )}
      {menu && file && (
        <CopyPathMenu path={file} cwd={cwd} at={menu} onClose={() => setMenu(null)}>
          <MenuItem
            icon="diff"
            onClick={() => {
              setMenu(null);
              void compareWith(file, menu.item, chat);
            }}
          >
            Compare with File
          </MenuItem>
          <MenuItem
            icon="discard"
            onClick={() => {
              setMenu(null);
              void restore(file, menu.item, chat);
            }}
          >
            Restore Contents
          </MenuItem>
          {menu.item.source !== 'git' && (
            <MenuItem
              icon="trash"
              danger
              onClick={() => {
                setMenu(null);
                void deleteEntry(file, menu.item.id, chat).catch((e) => toast(`Not deleted: ${e.message}`));
              }}
            >
              Delete
            </MenuItem>
          )}
        </CopyPathMenu>
      )}
    </div>
  );
}

// Local History: Find Entry to Restore: the file's snapshots and commits; picking one restores its text.
const restorePick = createStore<EditorView | null>(null);

addEditorCommands([
  {
    id: 'editor:localHistory.restore',
    label: 'Local History: Find Entry to Restore',
    key: '',
    run: (view) => {
      restorePick.set(view);
      return true;
    },
  },
]);

export function RestorePick({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const view = restorePick.use();
  const shown = view && view === viewRef.current ? view : null;
  const target = shown?.state.facet(formatTarget) ?? null;
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  useEffect(() => {
    setItems(null);
    if (target) void loadTimeline(target.path, target.chat).then(setItems);
  }, [target]);
  if (!shown || !target || !items) return null;
  const close = () => {
    restorePick.set(null);
    shown.focus();
  };
  return (
    <QuickPick
      title="Select Local History Entry to Restore"
      note={items.length ? undefined : 'No entries for this file'}
      items={items.map((item, i) => ({
        value: String(i),
        label: item.label,
        detail: `${ago(item.at, ' ago')} · ${new Date(item.at).toLocaleString()}`,
      }))}
      onPick={(v) => {
        close();
        void restore(target.path, items[Number(v)], target.chat);
      }}
      onClose={close}
    />
  );
}
