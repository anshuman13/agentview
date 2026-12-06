import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CARD,
  COLUMN_LABEL,
  DEFAULT_VIEW,
  VIEW_ID,
  cardChats,
  columnOf,
  dropOrder,
  movedText,
  readView,
  type BoardCard,
  type BoardView,
  type CardAsk,
  type CardInfo,
  type Column,
} from '../../../../shared/board/board';
import { fetchCardInfo } from './boardApi';
import { toast } from '../../ui';
import { useAssistantStore, useAssistantTable } from '../data';
import { parseTimes, type ItemRow, type Profile } from '../data/sync';
import type { Brief } from '../wiki/data/wiki';
import type { Filter } from '../view';
import type { LiveChat } from '../../../../shared/protocol';

// A card as the board reads it: the row and the fields the shared rules order and filter by.
export type Card = BoardCard & {
  row: ItemRow;
  title: string;
  column: Column;
  est: number | null;
  spec: string | null;
  chats: string[];
};

export function toCard(r: ItemRow): Card {
  const times = parseTimes(r.field_times);
  const made = times.source ?? r.updated_at;
  return {
    id: r.id,
    row: r,
    title: r.title ?? '',
    board: r.board ?? null,
    column: columnOf(r.board),
    board_order: r.board_order ?? null,
    priority: r.priority ?? null,
    repo: r.repo ?? null,
    est: r.est_tokens ?? null,
    spec: r.spec ?? null,
    chats: cardChats(r.chats),
    made,
    entered: times.board ?? made,
    updated: r.updated_at,
  };
}

// The cards of the profile the Show filter picks, both under All.
export function useCards(filter: Filter): Card[] {
  const items = useAssistantTable('items');
  return useMemo(
    () =>
      items.filter((r) => r.status === CARD && !r.deleted && (filter === 'all' || r.profile === filter)).map(toCard),
    [items, filter],
  );
}

export const cardProfile = (filter: Filter): Profile => (filter === 'all' ? 'work' : filter);

const viewRow = (): Brief => ({
  id: VIEW_ID,
  profile: 'work',
  version: 0,
  updated_at: 0,
  deleted: 0,
  field_times: '{}',
  dirty: 0,
  kind: VIEW_ID,
  text: null,
  rows: null,
  from_at: null,
  to_at: null,
  dismissed: null,
});

// The board view lives in one briefs row, so every device and the phone share it.
export function useBoardView(): [BoardView, (patch: Partial<BoardView>) => void] {
  const store = useAssistantStore();
  const briefs = useAssistantTable('briefs');
  const row = briefs.find((b) => b.kind === VIEW_ID && !b.deleted);
  const view = useMemo(() => (row ? readView(row.text) : DEFAULT_VIEW), [row]);
  const save = (patch: Partial<BoardView>) =>
    void store.editRow('briefs', row ?? viewRow(), { kind: VIEW_ID, text: JSON.stringify({ ...view, ...patch }) });
  return [view, save];
}

const REFRESH = 60_000;

// Each card's tokens and spec progress from the server; refreshed while the page shows. A failed ask keeps the last.
export function useCardInfo(cards: Card[]): Record<string, CardInfo> {
  const asks: CardAsk[] = cards.map((c) => ({ id: c.id, chats: c.chats, repo: c.repo, spec: c.spec }));
  const key = JSON.stringify(asks);
  const [info, setInfo] = useState<Record<string, CardInfo>>({});
  useEffect(() => {
    let live = true;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      fetchCardInfo(JSON.parse(key))
        .then((r) => live && r && setInfo(r))
        .catch(() => undefined);
    };
    ask();
    const t = setInterval(ask, REFRESH);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [key]);
  return info;
}

export type CardPr = { n: number; cwd: string };

// The pull requests of a card's linked chats and of the builds they started, from the live chat list (nothing is
// fetched for them); one per repo and number.
export function cardPrs(chats: string[], live: LiveChat[]): CardPr[] {
  const found = new Map<string, CardPr>();
  for (const c of live) {
    const linked = [c.firstSession, c.sessionId, c.spawnedBy].some((s) => s && chats.includes(s));
    if (linked && c.pr) found.set(`${c.prRepo ?? c.cwd} ${c.pr}`, { n: c.pr, cwd: c.cwd });
  }
  return [...found.values()];
}

export type CardPatch = Partial<
  Pick<ItemRow, 'title' | 'text' | 'repo' | 'est_tokens' | 'spec' | 'chats' | 'priority' | 'tags' | 'board'>
>;

// Add, move, edit, delete and drop, each with the toast the design asks for.
export function useBoardActions(view: BoardView, cards: Card[], filter: Filter) {
  const store = useAssistantStore();
  const latest = useRef(cards);
  latest.current = cards;
  const columnCards = (col: Column, but?: string) => latest.current.filter((c) => c.column === col && c.id !== but);
  const count = (col: Column) => latest.current.filter((c) => c.column === col).length;

  const add = async (col: Column, title: string, repo: string | null = view.repo) => {
    // A new card goes on top of its column, where its add field was.
    const first = Math.min(0, ...columnCards(col).map((c) => (c.board_order ?? 0) - 1));
    const row = await store.capture(title, CARD, cardProfile(filter));
    await store.update(row, { board: col, board_order: first, repo });
  };

  // repo is the lane a card was dropped in (rows by repo): undefined keeps the card's repo.
  // The cards a drop index counts among: the column's, in the lane (or under the repo filter) when there is one.
  const neighbours = (card: Card, to: Column, repo: string | null | undefined) => {
    const lane = repo === undefined ? view.repo : repo;
    return columnCards(to, card.id).filter((c) => lane == null || c.repo === lane);
  };

  // repo is the lane a card was dropped in (rows by repo): undefined keeps the card's repo.
  const move = (card: Card, to: Column, index: number, announce = true, repo?: string | null) => {
    const board_order = dropOrder(neighbours(card, to, repo), index, view.order, card, to);
    const moved = to !== card.column || (repo !== undefined && repo !== card.repo);
    if (!moved && board_order === card.board_order) return;
    const before = { board: card.row.board ?? null, board_order: card.row.board_order ?? null, repo: card.repo };
    void store.update(card.row, { board: to, board_order, repo: repo === undefined ? card.repo : repo });
    if (!announce || !moved) return;
    const n = count(to) + (to === card.column ? 0 : 1);
    // A full column takes the drop; the count in the words says it is over.
    toast(movedText(to, n, view.limits[to]), { undo: () => void store.update(card.row, before) });
  };

  const edit = (card: Card, patch: CardPatch) => store.update(card.row, patch);

  // The card sheet's save: a new column is a move (to the end, with its toast), the rest an edit.
  const save = (card: Card, { board, ...patch }: CardPatch) => {
    if (board && board !== card.column) move(card, columnOf(board), Infinity);
    void edit(card, patch);
  };

  const remove = (card: Card) => {
    void store.update(card.row, { deleted: 1 });
    toast('Card deleted', { undo: () => void store.update(card.row, { deleted: 0 }) });
  };

  const drop = (card: Card) => {
    const before = card.row.board ?? null;
    void store.update(card.row, { board: 'dropped' });
    toast(`Moved to ${COLUMN_LABEL.dropped}`, { undo: () => void store.update(card.row, { board: before }) });
  };

  return { add, move, edit, save, remove, drop };
}

export type BoardActions = ReturnType<typeof useBoardActions>;
