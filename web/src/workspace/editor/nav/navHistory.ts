import { EditorView, type ViewUpdate } from '@codemirror/view';
import { getState, setUi, subscribe } from '../../../app/store';
import { activeEditorView, addEditorCommands, keyLabel } from '../commands';
import { movedPath } from '../tabs/tabs';

// A caret location: line is 1-based, col the offset in the line.
export type Loc = { path: string; line: number; col: number };
export type NavHistory = { back: Loc[]; forward: Loc[] };
export const EMPTY_NAV: NavHistory = { back: [], forward: [] };
export const NAV_CAP = 50;
const JUMP_LINES = 10;

const sameLine = (a: Loc | undefined, b: Loc) => !!a && a.path === b.path && a.line === b.line;

// A new location drops the forward list, as a new branch of history.
export function pushNav(h: NavHistory, loc: Loc): NavHistory {
  if (sameLine(h.back.at(-1), loc)) return { back: h.back, forward: [] };
  return { back: [...h.back, loc].slice(-NAV_CAP), forward: [] };
}

function step(from: Loc[], to: Loc[], here: Loc | null) {
  const target = from.at(-1);
  if (!target) return null;
  return { from: from.slice(0, -1), to: here ? [...to, here].slice(-NAV_CAP) : to, target };
}

export function navBack(h: NavHistory, here: Loc | null): { h: NavHistory; to: Loc } | null {
  const s = step(h.back, h.forward, here);
  return s && { h: { back: s.from, forward: s.to }, to: s.target };
}

export function navForward(h: NavHistory, here: Loc | null): { h: NavHistory; to: Loc } | null {
  const s = step(h.forward, h.back, here);
  return s && { h: { back: s.to, forward: s.from }, to: s.target };
}

const moveLoc = (l: Loc, from: string, to: string) => ({ ...l, path: movedPath(l.path, from, to) });
export const moveNav = (h: NavHistory, from: string, to: string): NavHistory => ({
  back: h.back.map((l) => moveLoc(l, from, to)),
  forward: h.forward.map((l) => moveLoc(l, from, to)),
});

// The live history: `here` follows the active editor's caret, a file switch or a long caret jump records the old one.
let nav = EMPTY_NAV;
let here: Loc | null = null;
let shownFile: string | null = null;
let navigating = false;
let pending: Loc | null = null;

const locOf = (state: EditorView['state'], path: string): Loc => {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return { path, line: line.number, col: head - line.from };
};

export function recordNav(loc: Loc | null = here) {
  if (loc && !navigating) nav = pushNav(nav, loc);
}

export function trackView(view: EditorView, path: string) {
  here = locOf(view.state, path);
}

export function movePathsNav(from: string, to: string) {
  nav = moveNav(nav, from, to);
  if (here) here = moveLoc(here, from, to);
  if (shownFile) shownFile = movedPath(shownFile, from, to);
}

export const navTracker = (path: string) =>
  EditorView.updateListener.of((u: ViewUpdate) => {
    if (activeEditorView() !== u.view) return;
    const loc = locOf(u.state, path);
    if (u.selectionSet && !u.docChanged) {
      const old = locOf(u.startState, path);
      if (Math.abs(loc.line - old.line) > JUMP_LINES) recordNav(old);
    }
    here = loc;
  });

// A view opening on a path the history went to puts the caret where it was.
export function takePendingCaret(path: string): Loc | null {
  if (pending?.path !== path) return null;
  const p = pending;
  pending = null;
  return p;
}

export function placeCaret(view: EditorView, loc: Loc) {
  const line = view.state.doc.line(Math.min(loc.line, view.state.doc.lines));
  const pos = Math.min(line.from + loc.col, line.to);
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
}

function go(to: Loc) {
  navigating = true;
  try {
    const view = activeEditorView();
    if (view && here?.path === to.path && getState().ui.openFile === to.path) {
      placeCaret(view, to);
      view.focus();
    } else {
      pending = to;
      setUi({ openFile: to.path, openLine: null, openFrom: null, follow: false });
    }
  } finally {
    navigating = false;
  }
}

export function goBack() {
  const r = navBack(nav, here);
  if (!r) return false;
  nav = r.h;
  go(r.to);
  return true;
}

export function goForward() {
  const r = navForward(nav, here);
  if (!r) return false;
  nav = r.h;
  go(r.to);
  return true;
}

const fileShown = () => !!getState().ui.openFile;

// ⌃- / ⌃⇧- anywhere while a file is shown, and the mouse back and forward buttons over the editor.
export function startNavHistory() {
  shownFile = getState().ui.openFile;
  subscribe(() => {
    const file = getState().ui.openFile;
    if (file === shownFile) return;
    if (here?.path === shownFile) recordNav();
    shownFile = file;
  });
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.metaKey || e.altKey || e.code !== 'Minus' || !fileShown()) return;
    if (e.shiftKey ? goForward() : goBack()) e.preventDefault();
  });
  const overEditor = (e: MouseEvent) =>
    (e.button === 3 || e.button === 4) && !!(e.target as Element)?.closest?.('.cm-editor');
  window.addEventListener('mousedown', (e) => {
    if (overEditor(e)) e.preventDefault();
  });
  window.addEventListener('mouseup', (e) => {
    if (!overEditor(e)) return;
    e.preventDefault();
    if (e.button === 3) goBack();
    else goForward();
  });
}

addEditorCommands([
  { id: 'editor:nav.back', label: 'Go Back', key: keyLabel('Ctrl--'), run: goBack },
  { id: 'editor:nav.forward', label: 'Go Forward', key: keyLabel('Ctrl-Shift--'), run: goForward },
]);
