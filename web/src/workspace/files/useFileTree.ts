import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { listDir } from '../fileApi';
import { save, stored } from '../../ui/util';
import { openPreview } from '../editor/tabs/tabStore';
import { rowHeight } from '../../ui/hooks/useRowSlice';

export type TreeEntry = { name: string; dir: boolean; hidden: boolean };
export type Row = TreeEntry & { path: string; depth: number };

// The visible rows: each folder's entries in order, an expanded folder's children right after it.
export function treeRows(dirs: Record<string, TreeEntry[]>, expanded: Set<string>, showHidden: boolean) {
  const rows: Row[] = [];
  const missing: string[] = [];
  const walk = (p: string, depth: number) => {
    const list = dirs[p];
    if (!list) return void missing.push(p);
    for (const e of list) {
      if (e.hidden && !showHidden) continue;
      const path = p ? `${p}/${e.name}` : e.name;
      rows.push({ ...e, path, depth });
      if (e.dir && expanded.has(path)) walk(path, depth + 1);
    }
  };
  walk('', 0);
  return { rows, missing };
}

export const parentOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), 0));
const ancestors = (p: string) =>
  p
    .split('/')
    .slice(0, -1)
    .map((_, i, a) => a.slice(0, i + 1).join('/'));

// The folders loaded so far, which are expanded, and the keyboard selection in the visible rows.
export function useFileTree(cwd: string, openFile: string | null, recent: string[]) {
  const [dirs, setDirs] = useState<Record<string, TreeEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(stored(`explorer.expanded:${cwd}`, [])));
  const [showHidden, setShowHidden] = useState<boolean>(() => stored('explorer.hidden', false));
  const [sel, setSel] = useState<string | null>(openFile);
  const loading = useRef(new Set<string>());
  const reveal = useRef<string | null>(openFile);
  const tree = useRef<HTMLDivElement>(null);
  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the explorer is keyed by cwd, so cwd never changes here
  useEffect(() => save(`explorer.expanded:${cwd}`, [...expanded]), [expanded]);
  useEffect(() => save('explorer.hidden', showHidden), [showHidden]);

  const fetchDir = (p: string) => {
    loading.current.add(p);
    void listDir(p)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((list: TreeEntry[] | null) => {
        loading.current.delete(p);
        if (list) setDirs((d) => ({ ...d, [p]: list }));
      });
  };
  const refresh = (paths = Object.keys(dirsRef.current)) => paths.forEach(fetchDir);

  const { rows, missing } = treeRows(dirs, expanded, showHidden);

  // biome-ignore lint/correctness/useExhaustiveDependencies: fetches when the missing folders change; fetchDir reads refs and setters
  useEffect(() => {
    if (cwd) missing.filter((p) => !loading.current.has(p)).forEach(fetchDir);
  }, [cwd, missing.join('\n')]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: recent[0] is the trigger: a file edit refreshes its folders
  useEffect(() => {
    if (recent[0]) refresh(['', ...ancestors(recent[0])].filter((p) => dirsRef.current[p]));
  }, [recent[0]]);

  useEffect(() => {
    if (!openFile) return;
    setSel(openFile);
    reveal.current = openFile;
    setExpanded((prev) =>
      ancestors(openFile).every((a) => prev.has(a)) ? prev : new Set([...prev, ...ancestors(openFile)]),
    );
  }, [openFile]);

  useEffect(() => {
    if (!reveal.current) return;
    const el = tree.current?.querySelector(`[data-path="${CSS.escape(reveal.current)}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
      reveal.current = null;
      return;
    }
    // A row outside the rendered slice: scroll it into the middle so the slice renders it, then reveal it next render.
    const box = tree.current;
    const i = rows.findIndex((r) => r.path === reveal.current);
    if (box && i >= 0) box.scrollTop = i * rowHeight(box) - box.clientHeight / 2;
  });

  const toggle = (p: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(p) ? next.delete(p) : next.add(p);
      return next;
    });
  const activate = (r: Row) => (r.dir ? toggle(r.path) : openPreview(r.path));
  const go = (r?: Row) => {
    if (!r) return;
    setSel(r.path);
    reveal.current = r.path;
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    // Keys move the selection on the tree itself; refocusing from the keyboard shows its ring after a mouse click.
    const box = tree.current;
    if (box && /^Arrow|^Enter$/.test(e.key) && (e.target !== box || !box.matches(':focus-visible'))) {
      box.blur();
      box.focus({ preventScroll: true });
    }
    const i = rows.findIndex((r) => r.path === sel);
    const r = rows[i];
    const open = r?.dir && expanded.has(r.path);
    if (e.key === 'ArrowDown') go(rows[i + 1]);
    else if (e.key === 'ArrowUp') go(rows[Math.max(i - 1, 0)]);
    else if (e.key === 'ArrowRight' && r?.dir)
      open ? (rows[i + 1]?.depth ?? 0) > r.depth && go(rows[i + 1]) : toggle(r.path);
    else if (e.key === 'ArrowLeft' && r)
      open
        ? toggle(r.path)
        : go(
            rows
              .slice(0, i)
              .reverse()
              .find((x) => x.depth < r.depth),
          );
    else if (e.key === 'Enter' && r) activate(r);
    else return;
    e.preventDefault();
  };

  return {
    rows,
    dirs,
    expanded,
    showHidden,
    setShowHidden,
    toggle,
    sel,
    setSel,
    selAt: rows.findIndex((r) => r.path === sel),
    tree,
    refresh,
    collapseAll: () => setExpanded(new Set()),
    activate,
    onKey,
  };
}
