import { useEffect, useState } from 'react';
import { setUi, useStore } from '../../app/store';
import { IconButton, EmptyState, ListRow, RowList, SectionHeader } from '../../ui';
import { Icon } from '../../ui/Icon';
import { useDirtyPaths } from '../editor/buffers';
import { useCloseGuard } from '../editor/tabs/closeDirty';
import { closeGuarded, TabMenuItems } from '../editor/tabs/TabMenu';
import { useTabs } from '../editor/tabs/tabStore';
import { save, stored } from '../../ui/util';
import { FileIcon } from './FileIcon';
import { parentOf } from './useFileTree';

// A file added to the list shows only after the double-click window, so the Explorer tree below stays
// still between the two clicks of a double-click on an unopened file.
const DOUBLE_CLICK_MS = 500;

function useSettledList(list: string[]) {
  const [shown, setShown] = useState(list);
  const grew = list.length > shown.length && list.some((f) => !shown.includes(f));
  if (!grew && shown !== list) setShown(list);
  useEffect(() => {
    if (!grew) return;
    const t = setTimeout(() => setShown(list), DOUBLE_CLICK_MS);
    return () => clearTimeout(t);
  }, [grew, list]);
  return grew ? shown.filter((f) => list.includes(f)) : list;
}

// The editor's file tabs as a list, in tab order.
export function OpenEditors({ cwd }: { cwd: string }) {
  const openFile = useStore((s) => s.ui.openFile);
  const recent = useStore((s) => s.recentFiles);
  const tabs = useTabs();
  const opened = useSettledList(tabs.files);
  const chat = useStore((s) => s.session.id);
  const dirty = useDirtyPaths(chat);
  const { guard, dialog } = useCloseGuard();
  const [editorsOpen, setEditorsOpen] = useState<boolean>(() => stored('explorer.editors', true));
  useEffect(() => save('explorer.editors', editorsOpen), [editorsOpen]);

  return (
    <>
      <SectionHeader
        label="Open editors"
        count={opened.length || undefined}
        open={editorsOpen}
        onToggle={() => setEditorsOpen(!editorsOpen)}
        actions={
          opened.length > 0 && (
            <IconButton icon="close-all" label="Close All Editors" onClick={() => closeGuarded(guard, opened)} />
          )
        }
      />
      {editorsOpen && (
        <RowList label="Open editors" className="ex-editors">
          {opened.length === 0 && <EmptyState look="line" title="No open files" />}
          {opened.map((f) => {
            const name = f.split('/').pop();
            const pinned = tabs.pinned.includes(f);
            return (
              <ListRow
                key={f}
                selected={f === openFile}
                data-path={f}
                className={recent.includes(f) ? 'changed' : undefined}
                icon={<FileIcon name={f} />}
                label={name ?? f}
                tip={f}
                description={parentOf(f)}
                trailing={
                  dirty.includes(f) ? (
                    <span className="ex-dirty" role="img" aria-label="Unsaved changes">
                      <Icon name="circle-filled" small />
                    </span>
                  ) : pinned ? (
                    <span className="ex-dirty" role="img" aria-label="Pinned">
                      <Icon name="pinned" small />
                    </span>
                  ) : undefined
                }
                actions={
                  !pinned && (
                    <IconButton
                      icon="close"
                      label={`Close ${name}`}
                      onClick={(e) => {
                        const row = e.currentTarget.closest('.lr');
                        (
                          (row?.nextElementSibling ?? row?.previousElementSibling) as HTMLElement | null | undefined
                        )?.focus();
                        closeGuarded(guard, [f]);
                      }}
                    />
                  )
                }
                menu={<TabMenuItems path={f} tabs={tabs} dirty={dirty} cwd={cwd} guard={guard} />}
                onClick={() => setUi({ openFile: f, follow: false })}
              />
            );
          })}
        </RowList>
      )}
      {dialog}
    </>
  );
}
