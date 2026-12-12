import { useEffect, useMemo, useRef, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { EmptyState, IconButton, ListRow, Menu, MenuItem, MenuSeparator, RowList, SectionHeader } from '../../../ui';
import { save, stored } from '../../../ui/util';
import { editorStatus } from '../commands';
import { hasLanguageServer, requestTs } from '../ts/tsClient';
import { allScopes } from './scopes';
import { pathAt, sortTree, treeFromNavtree, treeFromScopes, type OutlineNode, type OutlineSort } from './outlineTree';

const REFRESH_MS = 500;
const SORTS: [OutlineSort, string][] = [
  ['position', 'Sort By: Position'],
  ['name', 'Sort By: Name'],
  ['kind', 'Sort By: Category'],
];

async function symbolsOf(view: EditorView, path: string): Promise<OutlineNode[]> {
  const { doc } = view.state;
  // Large files skip the language server, as the editor does (editor/largeFile.ts).
  if (hasLanguageServer(path) && doc.length <= 2_000_000 && doc.lines <= 50_000) {
    const r = await requestTs(view, 'navtree');
    if (r && 'symbols' in r) return treeFromNavtree(r.symbols, view.state.doc);
  }
  return treeFromScopes(allScopes(view.state));
}

function reveal(view: EditorView, pos: number) {
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
  view.focus();
}

// The Explorer's Outline section: the shown file's symbols as a tree, following the caret.
export function Outline() {
  const status = editorStatus.use();
  const view = status?.view ?? null;
  const doc = view?.state.doc;
  const [open, setOpen] = useState<boolean>(() => stored('explorer.outline', false));
  const [sort, setSort] = useState<OutlineSort>(() => stored('explorer.outlineSort', 'position'));
  const [follow, setFollow] = useState<boolean>(() => stored('explorer.outlineFollow', true));
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [tree, setTree] = useState<{ view: EditorView; nodes: OutlineNode[] } | null>(null);
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => save('explorer.outline', open), [open]);
  useEffect(() => save('explorer.outlineSort', sort), [sort]);
  useEffect(() => save('explorer.outlineFollow', follow), [follow]);

  const path = status?.path ?? '';
  const fresh = tree?.view === view;
  // The first list of a view loads at once, a refresh after typing waits for a pause.
  const delay = useRef(0);
  delay.current = fresh ? REFRESH_MS : 0;
  useEffect(() => {
    if (!open || !view || !doc) return;
    let live = true;
    const t = setTimeout(
      () => void symbolsOf(view, path).then((nodes) => live && setTree({ view, nodes })),
      delay.current,
    );
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [open, view, path, doc]);

  const nodes = useMemo(() => (fresh && tree ? sortTree(tree.nodes, sort) : []), [fresh, tree, sort]);
  const head = view?.state.selection.main.head ?? -1;
  const chain = useMemo(() => (follow ? pathAt(nodes, head) : []), [follow, nodes, head]);
  const active = chain[chain.length - 1]?.key;
  const parents = chain.map((n) => n.key).join('\n');

  // Follow Cursor opens the caret symbol's parents and scrolls its row into view.
  useEffect(() => {
    if (!parents) return;
    const keys = parents.split('\n');
    setCollapsed((c) => (keys.some((k) => c.has(k)) ? new Set([...c].filter((k) => !keys.includes(k))) : c));
    requestAnimationFrame(() => list.current?.querySelector('.lr.selected')?.scrollIntoView({ block: 'nearest' }));
  }, [parents]);

  const toggle = (key: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const rows: { node: OutlineNode; depth: number }[] = [];
  const walk = (list: OutlineNode[], depth: number) => {
    for (const node of list) {
      rows.push({ node, depth });
      if (!collapsed.has(node.key)) walk(node.children, depth + 1);
    }
  };
  walk(nodes, 0);
  const collapseAll = () => {
    const keys = new Set<string>();
    const add = (list: OutlineNode[]) => {
      for (const n of list)
        if (n.children.length) {
          keys.add(n.key);
          add(n.children);
        }
    };
    add(nodes);
    setCollapsed(keys);
  };
  const pick = (run: () => void) => () => {
    setMenu(false);
    run();
  };

  return (
    <div className={`ex-outline${open ? ' open' : ''}`} ref={list}>
      <SectionHeader
        label="Outline"
        open={open}
        onToggle={() => setOpen(!open)}
        actions={
          open && (
            <>
              <IconButton icon="collapse-all" label="Collapse All" onClick={collapseAll} />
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
                    icon={follow ? 'check' : 'blank'}
                    aria-checked={follow}
                    onClick={pick(() => setFollow(!follow))}
                  >
                    Follow Cursor
                  </MenuItem>
                  <MenuSeparator />
                  {SORTS.map(([s, label]) => (
                    <MenuItem
                      key={s}
                      icon={sort === s ? 'check' : 'blank'}
                      aria-checked={sort === s}
                      onClick={pick(() => setSort(s))}
                    >
                      {label}
                    </MenuItem>
                  ))}
                </Menu>
              )}
            </>
          )
        }
      />
      {open && (
        <RowList label="Outline" className="ex-outline-list">
          {!view ? (
            <EmptyState look="line" title="The active editor cannot provide outline information." />
          ) : fresh && !rows.length ? (
            <EmptyState look="line" title={`No symbols found in document '${path.split('/').pop()}'`} />
          ) : (
            rows.map(({ node, depth }) => (
              <ListRow
                key={node.key}
                indent={depth}
                expanded={node.children.length ? !collapsed.has(node.key) : null}
                onTwistie={() => toggle(node.key)}
                icon={node.icon}
                label={node.name}
                selected={node.key === active}
                data-line={node.line}
                onClick={() => reveal(view, node.from)}
              />
            ))
          )}
        </RowList>
      )}
    </div>
  );
}
