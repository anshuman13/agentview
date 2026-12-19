import { Fragment, lazy, Suspense, useId, useRef, useState } from 'react';
import { setUi, useCodeDir, useStore } from '../../app/store';
import { findHere, useWorkspace } from '../../sessions/pickers/folders';
import { Icon } from '../../ui/Icon';
import {
  Confirm,
  type ConfirmRequest,
  IconButton,
  ListRow,
  Menu,
  MenuItem,
  MenuSeparator,
  SectionHeader,
  toast,
  Tooltip,
} from '../../ui';
import { ariaKeys, keyText } from '../../app/shell/workbench/keys';
import { FileIcon } from './FileIcon';
import { CopyPathMenu, type MenuPoint } from './CopyPathItems';
import { OpenEditors } from './OpenEditors';
import { Outline } from '../editor/nav/Outline';
import { TimelineSection } from '../editor/history/TimelineSection';
import { keepFile, openCompare, selectForCompare, useCompareSelected } from '../editor/tabs/tabStore';
import { isCompare } from '../editor/tabs/tabs';
import { parentOf, useFileTree, type Row } from './useFileTree';
import { EntryInput } from './EntryInput';
import { HistoryItems } from '../blame/HistoryItems';
import { createEntry, deleteEntry, dirtyUnder, renameEntry } from './fileOps';
import { useTreeDrag } from './useTreeDrag';
import { isTsFile } from '../editor/ts/tsApi';
import { FileSearch, searching } from './FileSearch';
import { EMPTY_SEARCH, SearchForm } from './SearchForm';
import { RowGap, useRowSlice } from '../../ui/hooks/useRowSlice';
import { errText } from '../../../../shared/util';

// A name being typed in the tree: a new file or folder in parent, or a rename of path.
type Edit = { kind: 'new'; dir: boolean; parent: string } | { kind: 'rename'; path: string; dir: boolean };
const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);

const FolderPicker = lazy(() =>
  import('../../sessions/pickers/FolderPicker').then((m) => ({ default: m.FolderPicker })),
);

export function Explorer() {
  const cwd = useCodeDir();
  return <ExplorerView key={cwd} cwd={cwd} />;
}

type MenuProps = {
  showHidden: boolean;
  setShowHidden: (v: boolean) => void;
  nest: boolean;
  setNest: (v: boolean) => void;
  refresh: () => void;
  collapseAll: () => void;
};

function FilesMenu({ showHidden, setShowHidden, nest, setNest, refresh, collapseAll }: MenuProps) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={more}
        icon="kebab-horizontal"
        label="More"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
      />
      {menu && (
        <Menu trigger={more} onClose={() => setMenu(false)}>
          <MenuItem
            icon="search"
            aria-keyshortcuts={ariaKeys('⌘P')}
            shortcut={keyText('⌘P')}
            onClick={() => {
              setMenu(false);
              setUi({ switcherOpen: true });
            }}
          >
            Go to File
          </MenuItem>
          <MenuItem
            icon={showHidden ? 'eye' : 'eye-closed'}
            onClick={() => {
              setMenu(false);
              setShowHidden(!showHidden);
            }}
          >
            {showHidden ? 'Hide ignored files' : 'Show ignored files'}
          </MenuItem>
          <MenuItem
            icon="list-tree"
            onClick={() => {
              setMenu(false);
              setNest(!nest);
            }}
          >
            {nest ? 'Show test files flat' : 'Nest test files'}
          </MenuItem>
          <MenuItem
            icon="refresh"
            onClick={() => {
              setMenu(false);
              refresh();
            }}
          >
            Refresh Explorer
          </MenuItem>
          <MenuItem
            icon="collapse-all"
            onClick={() => {
              setMenu(false);
              collapseAll();
            }}
          >
            Collapse Folders
          </MenuItem>
        </Menu>
      )}
    </>
  );
}

type TreeRowProps = {
  r: Row;
  id: string;
  open: boolean;
  loading: boolean;
  changed: boolean;
  selected: boolean;
  onClick: () => void;
  onToggle: () => void;
  onMenu: (at: { x: number; y: number }) => void;
  input?: React.ReactNode;
  drag: ReturnType<ReturnType<typeof useTreeDrag>['rowProps']>;
  dropTarget: boolean;
};

function TreeRow(p: TreeRowProps) {
  const { r, id, open, loading, changed, selected, onClick, onToggle, onMenu, input, drag, dropTarget } = p;
  const className = [r.hidden && 'ignored', dropTarget && 'drop-target'].filter(Boolean).join(' ');
  return (
    <ListRow
      {...drag}
      id={id}
      role="treeitem"
      oneLine
      indent={r.depth}
      aria-level={r.depth + 1}
      expanded={r.dir || r.nest ? open : null}
      loading={loading}
      onTwistie={r.nest ? onToggle : undefined}
      selected={selected}
      data-path={r.path}
      className={className || undefined}
      icon={
        <>
          <span className="ex-guides">
            {Array.from({ length: r.depth }, (_, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: indent guides are identical empty spans
              <span key={k} />
            ))}
          </span>
          <FileIcon name={r.name} dir={r.dir} open={open} />
        </>
      }
      label={
        input ?? (
          <Tooltip text={r.path} whenTruncated>
            <span className={`ex-name${changed ? ' changed' : ''}`}>{r.name}</span>
          </Tooltip>
        )
      }
      trailing={changed ? <span className="ex-m">M</span> : undefined}
      onClick={onClick}
      onDoubleClick={() => !r.dir && keepFile(r.path)}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY });
      }}
    />
  );
}

// A compare tab has no row in the tree.
const treeFile = (p: string | null) => (p && isCompare(p) ? null : p);

// Select for Compare holds a file; Compare with Selected on another opens the two in a compare tab.
function CompareItems({ path, onDone }: { path: string; onDone: () => void }) {
  const first = useCompareSelected();
  return (
    <>
      <MenuSeparator />
      <MenuItem
        icon="diff"
        onClick={() => {
          onDone();
          selectForCompare(path);
        }}
      >
        Select for Compare
      </MenuItem>
      {first && first !== path && (
        <MenuItem
          icon="diff"
          onClick={() => {
            onDone();
            openCompare(first, path);
          }}
        >
          Compare with Selected
        </MenuItem>
      )}
    </>
  );
}

function ExplorerView({ cwd }: { cwd: string }) {
  const openFile = useStore((s) => treeFile(s.ui.openFile));
  const recent = useStore((s) => s.recentFiles);
  const [picking, setPicking] = useState(false);
  const [copy, setCopy] = useState<(MenuPoint & { dir: boolean }) | null>(null);
  const [search, setSearch] = useState(EMPTY_SEARCH);
  const here = findHere(useWorkspace(cwd).folders, cwd);
  const treeId = useId();
  const t = useFileTree(cwd, openFile, recent);
  const slice = useRowSlice(t.tree, t.rows.length);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const rowOf = (p: string | null) => t.rows.find((r) => r.path === p);
  const fail = (err: unknown) => toast(errText(err));

  const startNew = (dir: boolean, at = t.sel) => {
    const r = rowOf(at);
    const parent = !r ? '' : r.dir ? r.path : parentOf(r.path);
    if (parent && !t.expanded.has(parent)) t.toggle(parent);
    setEdit({ kind: 'new', dir, parent });
  };
  const startRename = (p = t.sel) => {
    const r = rowOf(p);
    if (r) setEdit({ kind: 'rename', path: r.path, dir: r.dir });
  };
  const askDelete = (p = t.sel) => {
    const r = rowOf(p);
    if (!r) return;
    const dirty = dirtyUnder(r.path);
    setAsk({
      title: `Delete '${r.name}'?`,
      detail: r.dir ? 'The folder and its contents move to the Trash.' : 'The file moves to the Trash.',
      warning: dirty.length
        ? `Unsaved changes in ${dirty.length === 1 ? baseName(dirty[0]) : `${dirty.length} files`} are lost.`
        : undefined,
      action: 'Move to Trash',
      icon: 'trash',
      run: () => deleteEntry(r.path).then(() => t.refresh([parentOf(r.path)]), fail),
    });
  };
  const moveEntry = async (from: string, to: string, dir: boolean) => {
    const n = await renameEntry(from, to, dir);
    t.refresh([...new Set([parentOf(from), parentOf(to)])]);
    t.setSel(to);
    if (n) toast(`Updated imports in ${n} file${n === 1 ? '' : 's'}`);
  };
  const dnd = useTreeDrag((from, dir) => {
    if (dir && !t.expanded.has(dir)) t.toggle(dir);
    moveEntry(from, joinPath(dir, baseName(from)), !!rowOf(from)?.dir).catch(fail);
  });
  const finishEdit = async (name: string | null) => {
    const e = edit;
    setEdit(null);
    t.tree.current?.focus({ preventScroll: true });
    if (!e || !name) return;
    try {
      if (e.kind === 'new') {
        const path = joinPath(e.parent, name);
        await createEntry(path, e.dir);
        t.refresh([e.parent]);
        t.setSel(path);
        return;
      }
      const to = joinPath(parentOf(e.path), name);
      if (to !== e.path) await moveEntry(e.path, to, e.dir);
    } catch (err) {
      fail(err);
    }
  };
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'F2') startRename();
    else if ((e.metaKey && e.key === 'Backspace') || e.key === 'Delete') askDelete();
    else return t.onKey(e);
    e.preventDefault();
  };
  const newRow = (depth: number) =>
    edit?.kind === 'new' && (
      <ListRow
        indent={depth}
        icon={<FileIcon name="" dir={edit.dir} open={false} />}
        label={<EntryInput value="" onDone={finishEdit} />}
      />
    );
  const menuNode = (
    <FilesMenu
      showHidden={t.showHidden}
      setShowHidden={t.setShowHidden}
      nest={t.nest}
      setNest={t.setNest}
      refresh={() => t.refresh()}
      collapseAll={t.collapseAll}
    />
  );
  const actions = (
    <>
      <IconButton icon="new-file" label="New File..." onClick={() => startNew(false)} />
      <IconButton icon="new-folder" label="New Folder..." onClick={() => startNew(true)} />
      {menuNode}
    </>
  );

  return (
    <div className="explorer ex">
      <OpenEditors cwd={cwd} />
      <SectionHeader label="Files" actions={actions} />
      <ListRow
        size="nav"
        className="ex-folder"
        icon={here.tree ? 'git-branch' : 'repo'}
        label={here.folder?.name ?? (cwd ? cwd.split('/').pop() : 'Files')}
        tip={`${cwd}\nSwitch worktree or chat`}
        description={here.label}
        trailing={<Icon name="chevron-down" small />}
        onClick={() => setPicking(true)}
      />
      {picking && (
        <Suspense fallback={null}>
          <FolderPicker onClose={() => setPicking(false)} />
        </Suspense>
      )}
      <div className="ex-search">
        <SearchForm value={search} onChange={setSearch} />
      </div>
      {searching(search.q) ? (
        <FileSearch input={search} />
      ) : (
        <div
          {...dnd.treeProps}
          className={`ex-tree${dnd.over === '' ? ' drop-target' : ''}`}
          ref={t.tree}
          tabIndex={0}
          role="tree"
          aria-label="Files"
          aria-activedescendant={t.selAt >= 0 ? `${treeId}-${t.selAt}` : undefined}
          onKeyDown={onKey}
        >
          {edit?.kind === 'new' && !edit.parent && newRow(0)}
          <RowGap height={slice.before} />
          {t.rows.slice(slice.from, slice.to).map((r, k) => {
            const i = slice.from + k;
            const open = (r.dir || !!r.nest) && t.expanded.has(r.path);
            return (
              <Fragment key={r.path}>
                <TreeRow
                  r={r}
                  id={`${treeId}-${i}`}
                  open={open}
                  loading={r.dir && open && !t.dirs[r.path]}
                  changed={!r.dir && recent.includes(r.path)}
                  selected={r.path === t.sel}
                  onClick={() => {
                    t.setSel(r.path);
                    t.activate(r);
                    t.tree.current?.focus({ preventScroll: true });
                  }}
                  onToggle={() => t.toggle(r.path)}
                  onMenu={(at) => setCopy({ path: r.path, dir: r.dir, ...at })}
                  drag={dnd.rowProps(r)}
                  dropTarget={r.dir && dnd.over === r.path}
                  input={
                    edit?.kind === 'rename' && edit.path === r.path ? (
                      <EntryInput value={r.name} onDone={finishEdit} />
                    ) : undefined
                  }
                />
                {edit?.kind === 'new' && edit.parent === r.path && newRow(r.depth + 1)}
              </Fragment>
            );
          })}
          <RowGap height={slice.after} />
        </div>
      )}
      {copy && (
        <CopyPathMenu
          path={copy.path}
          cwd={cwd}
          at={copy}
          onClose={() => {
            setCopy(null);
            t.tree.current?.focus();
          }}
        >
          <MenuItem
            icon="new-file"
            onClick={() => {
              setCopy(null);
              startNew(false, copy.path);
            }}
          >
            New File...
          </MenuItem>
          <MenuItem
            icon="new-folder"
            onClick={() => {
              setCopy(null);
              startNew(true, copy.path);
            }}
          >
            New Folder...
          </MenuItem>
          <MenuItem
            icon="edit"
            aria-keyshortcuts="F2"
            shortcut="F2"
            onClick={() => {
              setCopy(null);
              startRename(copy.path);
            }}
          >
            Rename...
          </MenuItem>
          <MenuItem
            icon="trash"
            danger
            aria-keyshortcuts={ariaKeys('⌘⌫')}
            shortcut={keyText('⌘⌫')}
            onClick={() => {
              setCopy(null);
              askDelete(copy.path);
            }}
          >
            Delete
          </MenuItem>
          {!copy.dir && isTsFile(copy.path) && (
            <MenuItem
              icon="references"
              onClick={() => {
                setCopy(null);
                void import('../editor/ts/tsClient').then((m) => m.fileReferencesOf(copy.path));
              }}
            >
              Find File References
            </MenuItem>
          )}
          {!copy.dir && <CompareItems path={copy.path} onDone={() => setCopy(null)} />}
          <MenuSeparator />
          <HistoryItems path={copy.path} dir={copy.dir} onDone={() => setCopy(null)} />
          <MenuSeparator />
        </CopyPathMenu>
      )}
      <Outline />
      <TimelineSection />
      {ask && <Confirm {...ask} onClose={() => setAsk(null)} />}
    </div>
  );
}
