import type { KeyboardEvent } from 'react';
import type { Column } from '../../../../shared/board/board';
import type { BoardActions, Card } from './boardData';

export const focusCard = (id: string) =>
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"]`)?.focus());

const ARROWS: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
};

type Keys = {
  columns: Record<Column, Card[]>;
  shown: Column[];
  act: BoardActions;
  open: (card: Card) => void;
  menu: (card: Card) => void;
};

// Alt with an arrow: up and down within the column, left and right to the next shown column at the same place.
function moveBy(card: Card, [dx, dy]: [number, number], k: Keys) {
  const i = k.columns[card.column].indexOf(card);
  const to = dy ? card.column : k.shown[k.shown.indexOf(card.column) + dx];
  if (to) k.act.move(card, to, dy ? Math.max(0, i + dy) : Math.min(i, k.columns[to].length), !dy);
  focusCard(card.id);
}

// Up and Down within a column, Left and Right to the nearest card of the next column that has one.
function focusBy(card: Card, [dx, dy]: [number, number], k: Keys) {
  const list = k.columns[card.column];
  const i = list.indexOf(card);
  if (dy) {
    const next = list[i + dy];
    if (next) focusCard(next.id);
    return;
  }
  for (let c = k.shown.indexOf(card.column) + dx; c >= 0 && c < k.shown.length; c += dx) {
    const other = k.columns[k.shown[c]];
    if (other.length) return focusCard(other[Math.min(i, other.length - 1)].id);
  }
}

// Each column is a list with one tab stop: arrows move focus, Alt with an arrow moves the card, Enter opens the
// sheet, the menu key or Shift+F10 opens the card menu.
export function boardKey(card: Card, e: KeyboardEvent<HTMLElement>, k: Keys) {
  if (e.target !== e.currentTarget) return;
  const arrow = ARROWS[e.key];
  if (e.key === 'Enter') k.open(card);
  else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) k.menu(card);
  else if (arrow && e.altKey) moveBy(card, arrow, k);
  else if (arrow) focusBy(card, arrow, k);
  else return;
  e.preventDefault();
}
