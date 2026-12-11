import { useEffect, useMemo, useState } from 'react';
import type { EditorView } from '@codemirror/view';
import { setUi } from '../../app/store';
import { activeEditorView, addEditorCommands, keyLabel } from '../editor/commands';
import { allScopes, jumpTo } from '../editor/nav/scopes';
import { isTsFile, offsetOf, requestTs } from '../editor/ts/tsClient';
import { formatTarget } from '../editor/format';
import { match } from './fuzzyMatch';
import { openSwitcher } from './switcherPrefix';

type Sym = { name: string; icon: string; line: number; col: number; depth: number; path?: string; container?: string };
export type PickRow = {
  key: string;
  icon: string;
  name: string;
  hits: number[];
  detail: string;
  depth: number;
  run: () => void;
};

// tsserver kinds as codicon symbol icons.
const KIND_ICONS: Record<string, string> = {
  class: 'symbol-class',
  'local class': 'symbol-class',
  interface: 'symbol-interface',
  type: 'symbol-parameter',
  enum: 'symbol-enum',
  'enum member': 'symbol-enum-member',
  module: 'symbol-namespace',
  method: 'symbol-method',
  constructor: 'symbol-method',
  function: 'symbol-function',
  'local function': 'symbol-function',
  property: 'symbol-property',
  getter: 'symbol-property',
  setter: 'symbol-property',
  const: 'symbol-constant',
  var: 'symbol-variable',
  let: 'symbol-variable',
  'local var': 'symbol-variable',
};
const iconOf = (kind: string) => KIND_ICONS[kind] ?? 'symbol-field';

async function fileSymbols(view: EditorView): Promise<Sym[]> {
  const r = await requestTs(view, 'navtree');
  if (r && 'symbols' in r) return r.symbols.map((s) => ({ ...s, icon: iconOf(s.kind) }));
  return allScopes(view.state).map((s) => ({ ...s, col: s.from - view.state.doc.line(s.line).from + 1 }));
}

function goTo(view: EditorView, s: Pick<Sym, 'line' | 'col' | 'path'>) {
  setUi({ switcherOpen: false });
  if (s.path && s.path !== view.state.facet(formatTarget)?.path) {
    setUi({ openFile: s.path, openLine: s.line, follow: false });
    return;
  }
  jumpTo(view, offsetOf(view.state.doc, s.line, s.col));
}

// ':12' or ':12:5' as a line and column.
export function lineTarget(q: string) {
  const m = /^:\s*(\d+)(?::(\d+))?\s*$/.exec(q);
  return m ? { line: Number(m[1]), col: Number(m[2] ?? 1) } : null;
}

const symRows = (view: EditorView, list: Sym[], q: string, sort: boolean): PickRow[] => {
  const rows = list
    .map((s, i) => ({ s, i, m: match(s.name, q) }))
    .filter((x) => x.m)
    .map(({ s, i, m }) => ({
      key: `${s.path ?? ''}:${i}`,
      icon: s.icon,
      name: s.name,
      hits: m?.hits ?? [],
      detail: s.path ? [s.container, `${s.path}:${s.line}`].filter(Boolean).join(' · ') : `${s.line}`,
      depth: q ? 0 : s.depth,
      score: m?.score ?? 0,
      run: () => goTo(view, s),
    }));
  return (sort && q ? rows.sort((a, b) => b.score - a.score) : rows).slice(0, 200);
};

type PickList = { rows: PickRow[]; empty: string };

function lineRows(view: EditorView, q: string): PickList {
  const at = lineTarget(q);
  const lines = view.state.doc.lines;
  if (!at) return { rows: [], empty: `Type a line number between 1 and ${lines} to go to` };
  const line = Math.min(at.line, lines);
  const name = `Go to line ${line}${at.col > 1 ? `, column ${at.col}` : ''}`;
  const run = () => goTo(view, { line, col: at.col });
  return { rows: [{ key: 'line', icon: 'go-to-file', name, hits: [], detail: '', depth: 0, run }], empty: '' };
}

function workspaceRows(view: EditorView, rest: string, found: Sym[] | null): PickList {
  if (!isTsFile(view.state.facet(formatTarget)?.path ?? ''))
    return { rows: [], empty: 'Workspace symbols need a TypeScript or JavaScript file open' };
  if (!rest) return { rows: [], empty: 'Type to search symbols in the workspace' };
  return { rows: found ? symRows(view, found, rest, true) : [], empty: found ? 'No matching symbols' : 'Searching...' };
}

// The rows of the switcher's '@', '#' and ':' modes, and the message to show when there are none.
export function useSymbolPick(open: boolean, q: string): PickList | null {
  const mode = q[0] === '@' || q[0] === '#' || q[0] === ':' ? q[0] : '';
  const rest = q.slice(1).trim();
  const view = open && mode ? activeEditorView() : null;
  const [symbols, setSymbols] = useState<Sym[] | null>(null);
  const [found, setFound] = useState<Sym[] | null>(null);

  useEffect(() => {
    setSymbols(null);
    if (!view || mode !== '@') return;
    let live = true;
    void fileSymbols(view).then((s) => live && setSymbols(s));
    return () => {
      live = false;
    };
  }, [view, mode]);

  useEffect(() => {
    if (!view || mode !== '#' || !rest) return setFound(null);
    let live = true;
    const t = setTimeout(async () => {
      const r = await requestTs(view, 'navto', 0, undefined, undefined, rest);
      if (live) setFound(r && 'symbols' in r ? r.symbols.map((s) => ({ ...s, icon: iconOf(s.kind) })) : []);
    }, 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [view, mode, rest]);

  return useMemo(() => {
    if (!mode) return null;
    if (!view) return { rows: [], empty: 'Open a file in the editor first' };
    if (mode === ':') return lineRows(view, q);
    if (mode === '@')
      return {
        rows: symbols ? symRows(view, symbols, rest, false) : [],
        empty: symbols ? 'No matching symbols' : 'Loading symbols...',
      };
    return workspaceRows(view, rest, found);
  }, [mode, view, q, rest, symbols, found]);
}

addEditorCommands([
  {
    id: 'editor:goToSymbol',
    label: 'Go to Symbol in Editor...',
    key: keyLabel('Mod-Shift-o'),
    run: () => {
      openSwitcher('@');
      return true;
    },
  },
  {
    id: 'editor:workspaceSymbol',
    label: 'Go to Symbol in Workspace...',
    key: keyLabel('Mod-t'),
    run: () => {
      openSwitcher('#');
      return true;
    },
  },
]);
