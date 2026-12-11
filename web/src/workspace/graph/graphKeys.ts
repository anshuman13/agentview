import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import type { GraphCommit } from '../../../../shared/protocol';
import { extendSelected, rowOf, stepKey } from './panel';

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity };

type Keys = {
  box: RefObject<HTMLElement | null>;
  work: number;
  commits: GraphCommit[];
  picked: string | null;
  expanded: boolean;
  selected: string[];
  // Picks a row, closing its details and clearing the selection.
  move: (key: string) => void;
  select: (keys: string[]) => void;
  expand: (on: boolean) => void;
};

const rowEl = (box: HTMLElement | null, key: string | null) =>
  key ? box?.querySelector<HTMLElement>(`.graph-row[data-key="${key}"]`) : null;

// Scrolls list row `i` into the box's view (rows are a fixed height, the panel is closed after a move).
function reveal(box: HTMLElement, i: number) {
  const row = box.querySelector<HTMLElement>('.graph-row')?.offsetHeight || 22;
  const top = i * row;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (top + row > box.scrollTop + box.clientHeight) box.scrollTop = top + row - box.clientHeight;
}

function openMenu(el: HTMLElement) {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 24, clientY: r.bottom }),
  );
}

// Up and Down among the open details' files, Left back to the commit row.
function fileKey(e: KeyboardEvent<HTMLElement>, file: HTMLElement, k: Keys) {
  const files = [...(file.closest('.graph-details')?.querySelectorAll<HTMLElement>('.lr') ?? [])];
  const step = STEPS[e.key];
  if (step) files[Math.min(files.length - 1, Math.max(0, files.indexOf(file) + step))]?.focus();
  else if (e.key === 'ArrowLeft') rowEl(k.box.current, k.picked)?.focus();
  else return false;
  return true;
}

// Picks the row `step` rows away, scrolls it into view and focuses it once rendered.
function moveBy(key: string | null, step: number, k: Keys, focus: (key: string) => void) {
  const to = stepKey(key, step, k.work, k.commits);
  if (!to) return;
  k.move(to);
  if (k.box.current) reveal(k.box.current, rowOf(to, k.work, k.commits));
  focus(to);
}

// Shift+Up/Down: moves like the arrow and adds both rows to the selection.
function extendBy(key: string | null, step: number, k: Keys, focus: (key: string) => void) {
  const { to, selected } = extendSelected(k.selected, key, step, k.work, k.commits);
  if (!to) return;
  moveBy(key, step, k, focus);
  k.select(selected);
}

// Keys on a commit row: arrows, Home and End move the picked row (closing its details), Right opens the details or
// steps into their files, Left closes them, Shift+Up/Down extends the selection, the menu key or Shift+F10 opens the
// commit menu. Enter is the row's click.
function rowKey(e: KeyboardEvent<HTMLElement>, row: HTMLElement, k: Keys, focus: (key: string) => void) {
  const key = row.dataset.key ?? null;
  const open = k.expanded && k.picked === key;
  const step = STEPS[e.key];
  if (e.shiftKey && Math.abs(step) === 1) extendBy(key, step, k, focus);
  else if (step) moveBy(key, step, k, focus);
  else if (e.key === 'ArrowRight' && open) k.box.current?.querySelector<HTMLElement>('.graph-details .lr')?.focus();
  else if (e.key === 'ArrowRight' && key) {
    k.move(key);
    k.expand(true);
  } else if (e.key === 'ArrowLeft' && open) k.expand(false);
  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) openMenu(row);
  else return false;
  return true;
}

// The graph list's keys, run before the list's own roving focus so moves reach rows outside the rendered window; `/`
// focuses the commit search.
export function useGraphKeys(k: Keys) {
  const [focusKey, setFocusKey] = useState<string | null>(null);
  // The row to focus once the window renders it.
  useLayoutEffect(() => {
    const el = rowEl(k.box.current, focusKey);
    if (!el) return;
    el.focus({ preventScroll: true });
    setFocusKey(null);
  });
  return (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    const file = t.matches('.graph-details .lr') ? t : null;
    if (!file && !t.matches('.graph-row')) return;
    let done = true;
    if (e.key === '/') t.closest('.graph')?.querySelector<HTMLElement>('.graph-search input')?.focus();
    else if (file) done = fileKey(e, file, k);
    else done = rowKey(e, t, k, setFocusKey);
    if (!done) return;
    e.preventDefault();
    e.stopPropagation();
  };
}
