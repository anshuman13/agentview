import { lazy, Suspense, useId, useRef, useState } from 'react';
import { setUi, useStore } from '../../app/store';
import { findHere, useWorkspace } from '../../sessions/pickers/folders';
import { Icon } from '../../ui/Icon';
import { IconButton, ListRow, Menu, MenuItem, SearchBox, SectionHeader, Tooltip } from '../../ui';
import { ariaKeys, keyText } from '../../app/shell/workbench/keys';
import { FileIcon } from './FileIcon';
import { CopyPathMenu, type MenuPoint } from './CopyPathItems';
import { OpenEditors } from './OpenEditors';
import { useFileTree, type Row } from './useFileTree';
import { FileSearch, searching } from './FileSearch';
import { RowGap, useRowSlice } from '../../ui/hooks/useRowSlice';

const FolderPicker = lazy(() =>
  import('../../sessions/pickers/FolderPicker').then((m) => ({ default: m.FolderPicker })),
);

export function Explorer() {
  const cwd = useStore((s) => s.session.cwd);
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
            onClick={() => {
              setMenu(false);
              setUi({ switcherOpen: true });
            }}
          >
            Go to File<span className="ex-kbd">{keyText('⌘P')}</span>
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
};

function TreeRow({ r, id, open, loading, changed, selected, onClick, onToggle, onMenu }: TreeRowProps) {
  return (
    <ListRow
      id={id}
      role="treeitem"
      indent={r.depth}
      aria-level={r.depth + 1}
      aria-expanded={r.dir || r.nest ? open : undefined}
      selected={selected}
      data-path={r.path}
      className={r.hidden ? 'ignored' : undefined}
      icon={
        <>
          <span className="ex-guides">
            {Array.from({ length: r.depth }, (_, k) => (
              <span key={k} />
            ))}
          </span>
          <span
            className="ex-twistie"
            onClick={
              r.nest
                ? (e) => {
                    e.stopPropagation();
                    onToggle();
                  }
                : undefined
            }
          >
            {(r.dir || r.nest) && (
              <Icon name={loading ? 'loading' : open ? 'chevron-down' : 'chevron-right'} spin={loading} small />
            )}
          </span>
          <FileIcon name={r.name} dir={r.dir} open={open} />
        </>
      }
      label={
        <Tooltip text={r.path}>
          <span className={`ex-name${changed ? ' changed' : ''}`}>{r.name}</span>
        </Tooltip>
      }
      trailing={changed ? <span className="ex-m">M</span> : undefined}
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu({ x: e.clientX, y: e.clientY });
      }}
    />
  );
}

function ExplorerView({ cwd }: { cwd: string }) {
  const openFile = useStore((s) => s.ui.openFile);
  const recent = useStore((s) => s.recentFiles);
  const [picking, setPicking] = useState(false);
  const [copy, setCopy] = useState<MenuPoint | null>(null);
  const [query, setQuery] = useState('');
  const here = findHere(useWorkspace(cwd).folders, cwd);
  const treeId = useId();
  const t = useFileTree(cwd, openFile, recent);
  const slice = useRowSlice(t.tree, t.rows.length);
  const menu = (
    <FilesMenu
      showHidden={t.showHidden}
      setShowHidden={t.setShowHidden}
      nest={t.nest}
      setNest={t.setNest}
      refresh={() => t.refresh()}
      collapseAll={t.collapseAll}
    />
  );

  return (
    <div className="explorer ex">
      <OpenEditors cwd={cwd} />
      <SectionHeader label="Files" actions={menu} />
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
        <SearchBox value={query} onChange={setQuery} label="Search in files" />
      </div>
      {searching(query) ? (
        <FileSearch query={query} />
      ) : (
        <div
          className="ex-tree"
          ref={t.tree}
          tabIndex={0}
          role="tree"
          aria-label="Files"
          aria-activedescendant={t.selAt >= 0 ? `${treeId}-${t.selAt}` : undefined}
          onKeyDown={t.onKey}
        >
          <RowGap height={slice.before} />
          {t.rows.slice(slice.from, slice.to).map((r, k) => {
            const i = slice.from + k;
            const open = (r.dir || !!r.nest) && t.expanded.has(r.path);
            return (
              <TreeRow
                key={r.path}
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
                onMenu={(at) => setCopy({ path: r.path, ...at })}
              />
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
        />
      )}
    </div>
  );
}
