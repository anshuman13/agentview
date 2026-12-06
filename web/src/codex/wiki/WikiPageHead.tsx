import type { RefObject } from 'react';
import type { Fact, Page } from '../data/wiki/wiki';
import { hasLiveClaims, wikiMarkdown } from '../data/wiki/wikiMarkdown';
import { IconButton, MenuItem, MenuSeparator, MoreMenu, TextField } from '../../ui';
import { copyText, setView } from '../view';
import { REVIEW } from './shared';
import { pageTitle } from '../../../../shared/util';

type Props = {
  page: Page;
  isMemory: boolean;
  groups: Parameters<typeof wikiMarkdown>[1];
  pending: Fact[];
  renaming: string | null;
  setRenaming: (title: string | null) => void;
  cancelled: RefObject<boolean>;
  onRename: () => void;
  onPropose: () => void;
  menu: boolean;
  setMenu: (open: boolean) => void;
  moreBtn: RefObject<HTMLButtonElement | null>;
  onAsk: () => void;
  onArchive: () => void;
};

export function WikiPageHead({
  page,
  isMemory,
  groups,
  pending,
  renaming,
  setRenaming,
  cancelled,
  onRename,
  onPropose,
  menu,
  setMenu,
  moreBtn,
  onAsk,
  onArchive,
}: Props) {
  const pick = (run: () => void) => () => {
    setMenu(false);
    run();
  };
  return (
    <>
      {renaming === null ? (
        <span role="heading" aria-level={1} className="ph-title">
          <span className="ph-rest">{pageTitle(page)}</span>
        </span>
      ) : (
        <TextField
          autoFocus
          className="wk-rename"
          aria-label="Page title"
          value={renaming}
          onChange={(e) => setRenaming(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={onRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onRename();
            if (e.key === 'Escape') {
              e.stopPropagation();
              cancelled.current = true;
              setRenaming(null);
            }
          }}
        />
      )}
      <span className="ph-end">
        <IconButton icon="add" label={isMemory ? 'Remember' : 'Propose claim'} onClick={onPropose} />
        <MoreMenu className="wk-stale-more" button={moreBtn} open={menu} setOpen={setMenu}>
          {!isMemory && (
            <MenuItem icon="sparkle" onClick={pick(onAsk)}>
              Ask
            </MenuItem>
          )}
          {!isMemory && (
            <MenuItem
              icon="edit"
              onClick={pick(() => {
                cancelled.current = false;
                setRenaming(page.title ?? '');
              })}
            >
              Rename
            </MenuItem>
          )}
          {pending.length > 0 && (
            <MenuItem icon="checklist" onClick={pick(() => setView({ open: REVIEW, anchor: null }))}>
              Review
            </MenuItem>
          )}
          {hasLiveClaims(groups) && (
            <MenuItem icon="copy" onClick={pick(() => copyText(wikiMarkdown(page.title, groups), 'Page copied'))}>
              Copy as Markdown
            </MenuItem>
          )}
          {!isMemory && <MenuSeparator />}
          {!isMemory && (
            <MenuItem icon="archive" danger onClick={pick(onArchive)}>
              Archive
            </MenuItem>
          )}
        </MoreMenu>
      </span>
    </>
  );
}
