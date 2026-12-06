import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { setUi } from '../../app/store';
import { listDir } from '../fileApi';
import { save, stored } from '../../ui/util';
import { rowHeight } from '../../ui/hooks/useRowSlice';

export type TreeEntry = { name: string; dir: boolean; hidden: boolean };
export type Row = TreeEntry & { path: string; depth: number; nest?: boolean };

// Test files that fold under their source file, VS Code file nesting style: `foo.test.ts` under `foo.ts`.
export function nestOf(list: TreeEntry[]): Map<string, string> {
  const files = new Set(list.filter((e) => !e.dir).map((e) => e.name));
  const parent = new Map<string, string>();
  for (const e of list) {
    const m = e.dir ? null : /^(.+)\.(test|spec)\.([^.]+)$/.exec(e.name);
    if (m && files.has(`${m[1]}.${m[3]}`)) parent.set(e.name, `${m[1]}.${m[3]}`);
  }
  return parent;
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
  const [nest, setNest] = useState<boolean>(() => stored('explorer.nest', true));
  const [sel, setSel] = useState<string | null>(openFile);
  const loading = useRef(new Set<string>());
  const reveal = useRef<string | null>(openFile);
  const tree = useRef<HTMLDivElement>(null);
  const dirsRef = useRef(dirs);
  dirsRef.current = dirs;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the explorer is keyed by cwd, so cwd never changes here
  useEffect(() => save(`explorer.expanded:${cwd}`, [...expanded]), [expanded]);
  useEffect(() => save('explorer.hidden', showHidden), [showHidden]);
  useEffect(() => save('explorer.nest', nest), [nest]);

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

  const rows: Row[] = [];
  const missing: string[] = [];
  const walk = (p: string, depth: number) => {
    const list = dirs[p];
    if (!list) return void missing.push(p);
    const shown = list.filter((e) => showHidden || !e.hidden);
    const under = nest ? nestOf(shown) : new Map<string, string>();
    const at = (name: string) => (p ? `${p}/${name}` : name);
    for (const e of shown) {
      if (under.has(e.name)) continue;
      const path = at(e.name);
      const kids = shown.filter((k) => under.get(k.name) === e.name);
      rows.push({ ...e, path, depth, nest: kids.length > 0 || undefined });
      if (e.dir && expanded.has(path)) walk(path, depth + 1);
      if (kids.length && expanded.has(path))
        for (const k of kids) rows.push({ ...k, path: at(k.name), depth: depth + 1 });
    }
  };
  walk('', 0);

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
  const activate = (r: Row) => (r.dir ? toggle(r.path) : setUi({ openFile: r.path, follow: false }));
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
    const open = (r?.dir || r?.nest) && expanded.has(r.path);
    if (e.key === 'ArrowDown') go(rows[i + 1]);
    else if (e.key === 'ArrowUp') go(rows[Math.max(i - 1, 0)]);
    else if (e.key === 'ArrowRight' && (r?.dir || r?.nest))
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
    nest,
    setNest,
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
