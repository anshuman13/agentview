import { useEffect, useState } from 'react';
import { setUi, useStore } from '../../app/store';
import { setOpened, useOpened } from './opened';
import { IconButton, EmptyState, ListRow, MenuItem, MenuSeparator, RowList, SectionHeader } from '../../ui';
import { Icon } from '../../ui/Icon';
import { useDirtyPaths } from '../editor/buffers';
import { useCloseGuard } from '../editor/closeDirty';
import { CopyPathItems } from './CopyPathItems';
import { save, stored } from '../../ui/util';
import { FileIcon } from './FileIcon';
import { parentOf } from './useFileTree';

export function OpenEditors({ cwd }: { cwd: string }) {
  const openFile = useStore((s) => s.ui.openFile);
  const recent = useStore((s) => s.recentFiles);
  const opened = useOpened();
  const chat = useStore((s) => s.session.id);
  const dirty = useDirtyPaths(chat);
  const { guard, dialog } = useCloseGuard();
  const [editorsOpen, setEditorsOpen] = useState<boolean>(() => stored('explorer.editors', true));
  useEffect(() => save('explorer.editors', editorsOpen), [editorsOpen]);

  const close = (f: string) =>
    guard([f], () => {
      const i = opened.indexOf(f);
      const rest = opened.filter((x) => x !== f);
      setOpened(rest);
      if (f === openFile) setUi({ openFile: rest[Math.min(i, rest.length - 1)] ?? null, follow: false });
    });

  return (
    <>
      <SectionHeader
        label="Open editors"
        count={opened.length || undefined}
        open={editorsOpen}
        onToggle={() => setEditorsOpen(!editorsOpen)}
        actions={
          opened.length > 0 && (
            <IconButton
              icon="close-all"
              label="Close All Editors"
              onClick={() =>
                guard(opened, () => {
                  setOpened([]);
                  setUi({ openFile: null, follow: false });
                })
              }
            />
          )
        }
      />
      {editorsOpen && (
        <RowList label="Open editors" className="ex-editors">
          {opened.length === 0 && <EmptyState look="line" title="No open files" />}
          {opened.map((f) => {
            const name = f.split('/').pop();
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
                  ) : undefined
                }
                actions={
                  <IconButton
                    icon="close"
                    label={`Close ${name}`}
                    onClick={(e) => {
                      const row = e.currentTarget.closest('.lr');
                      (
                        (row?.nextElementSibling ?? row?.previousElementSibling) as HTMLElement | null | undefined
                      )?.focus();
                      close(f);
                    }}
                  />
                }
                menu={
                  <>
                    <MenuItem icon="close" onClick={() => close(f)}>
                      Close
                    </MenuItem>
                    <MenuItem
                      icon="close-all"
                      disabled={opened.length < 2}
                      onClick={() =>
                        guard(
                          opened.filter((x) => x !== f),
                          () => {
                            setOpened([f]);
                            if (openFile !== f) setUi({ openFile: f, follow: false });
                          },
                        )
                      }
                    >
                      Close Others
                    </MenuItem>
                    <MenuSeparator />
                    <CopyPathItems path={f} cwd={cwd} />
                  </>
                }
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
