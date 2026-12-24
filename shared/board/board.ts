// The planning board's rules, also in Android (codex/board/BoardLogic.kt) and the desktop app (hub/board/rules.rs).
// Cases in shared/fixtures/board-moves.json and board-view.json run on all sides, board-tokens.json here and on Android.

// The stored values, in order: Unrefined backlog, Backlog, In progress, Done.
export const COLUMNS = ['ideas', 'planned', 'building', 'done'] as const;
export type Column = (typeof COLUMNS)[number];

// Where every new card lands.
export const FIRST_COLUMN: Column = 'ideas';

export const CARD = 'card';
// The row of a project: title is its name, text its summary, board_order its place in the list.
export const PROJECT = 'project';

// Null for a card dropped before Delete replaced that column: the Board does not show it.
export function columnOf(board: string | null | undefined): Column | null {
  if (board === 'dropped') return null;
  if (board === 'check') return 'building';
  return COLUMNS.find((c) => c === board) ?? FIRST_COLUMN;
}

export function parseTokens(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d+(?:\.\d+)?)\s*([kKmM]?)$/.exec(t);
  if (!m) return undefined;
  const scale = { '': 1, k: 1e3, m: 1e6 }[m[2].toLowerCase() as '' | 'k' | 'm'];
  return Math.round(Number(m[1]) * scale);
}

const short = (n: number) => (n < 10 ? String(Math.round(n * 10) / 10) : String(Math.round(n)));

export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${short(n / 1e3)}k`;
  return `${short(n / 1e6)}M`;
}

export function tokenChip(used: number | null, est: number | null): { text: string; over: boolean } | null {
  if (!used && !est) return null;
  const u = formatTokens(used ?? 0);
  return est ? { text: `${u} / ${formatTokens(est)}`, over: (used ?? 0) > est } : { text: u, over: false };
}

// What a card needs for its place: made is its creation time, group_name its project.
export type BoardCard = {
  id: string;
  board: string | null;
  board_order: number | null;
  group_name: string | null;
  // The task it is a subtask of.
  parent?: string | null;
  made: number;
};

export const projectOf = (group: string | null | undefined) => group?.trim() || null;

// The names that cards on the Board have, and those of the projects' own rows.
export function projects(cards: Pick<BoardCard, 'board' | 'group_name'>[], rows: string[] = []): string[] {
  const used = cards.filter((c) => columnOf(c.board)).flatMap((c) => projectOf(c.group_name) ?? []);
  const names = [...used, ...rows.flatMap((n) => projectOf(n) ?? [])];
  const key = (name: string) => name.toLowerCase();
  const less = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...new Set(names)].sort((a, b) => less(key(a), key(b)) || less(a, b));
}

// The task a card is a subtask of. There is one level: a card under a subtask, or whose parent is not on the Board,
// stands by itself.
export function parentOf<C extends BoardCard>(cards: C[], card: C): C | null {
  const on = (id: string | null | undefined) => cards.find((c) => c.id === id && columnOf(c.board)) ?? null;
  const parent = card.parent && card.parent !== card.id ? on(card.parent) : null;
  return parent && !(parent.parent && parent.parent !== parent.id && on(parent.parent)) ? parent : null;
}

export type Progress = { done: number; total: number; state: 'todo' | 'going' | 'done' };

// How far a project is by its tasks, or a task by its subtasks.
export function progressOf(cards: BoardCard[]): Progress {
  const columns = cards.map((c) => columnOf(c.board));
  const [done, total] = [columns.filter((c) => c === 'done').length, cards.length];
  const state = total && done === total ? 'done' : done || columns.includes('building') ? 'going' : 'todo';
  return { done, total, state };
}

// Rounded down, so that 100 means all of them.
export const percentOf = (p: Progress) => (p.total ? Math.floor((100 * p.done) / p.total) : 0);

export type ProjectRow = { id: string; title: string | null; board_order: number | null; made: number };
export type Project = { name: string; row: string | null; progress: Progress };

// The list of projects: those with a row in their order, then the others by name. Subtasks do not count.
export function projectList(rows: ProjectRow[], cards: BoardCard[]): Project[] {
  const tasks = cards.filter((c) => columnOf(c.board) && !parentOf(cards, c));
  const at = (r: ProjectRow) => r.board_order ?? 0;
  const own = new Map<string, string>();
  for (const r of [...rows].sort((a, b) => at(a) - at(b) || a.made - b.made)) {
    const name = projectOf(r.title);
    if (name && !own.has(name)) own.set(name, r.id);
  }
  const names = [...own.keys(), ...projects(tasks).filter((n) => !own.has(n))];
  return names.map((name) => ({
    name,
    row: own.get(name) ?? null,
    progress: progressOf(tasks.filter((c) => projectOf(c.group_name) === name)),
  }));
}

// What a device remembers of the Board. A view saved before the projects has other fields, which are left out.
export type BoardView = { project: string | null };

export function readView(text: string | null | undefined): BoardView {
  try {
    const project = JSON.parse(text ?? '{}')?.project;
    return { project: typeof project === 'string' ? projectOf(project) : null };
  } catch {
    return { project: null };
  }
}

// The project to filter by: a remembered one that is gone shows all.
export const shownProject = (cards: BoardCard[], view: BoardView, rows: string[] = []) =>
  view.project && projects(cards, rows).includes(view.project) ? view.project : null;

export const sortCards = <C extends BoardCard>(cards: C[]): C[] =>
  [...cards].sort((a, b) => (a.board_order ?? 0) - (b.board_order ?? 0) || a.made - b.made);

// The board_order of a card dropped at index among the others of its new column.
export function dropOrder(others: BoardCard[], index: number): number {
  const orders = sortCards(others).map((c) => c.board_order ?? 0);
  if (!orders.length) return 0;
  const at = Math.max(0, Math.min(index, orders.length));
  if (at === 0) return orders[0] - 1;
  if (at === orders.length) return orders[at - 1] + 1;
  return (orders[at - 1] + orders[at]) / 2;
}

// Each column's shown cards in order. Subtasks are on the page of their task.
export function viewCards<C extends BoardCard>(cards: C[], view: BoardView, rows: string[] = []): Record<Column, C[]> {
  const project = shownProject(cards, view, rows);
  const columns: Record<Column, C[]> = { ideas: [], planned: [], building: [], done: [] };
  for (const c of sortCards(cards)) {
    const col = columnOf(c.board);
    if (col && !parentOf(cards, c) && (!project || projectOf(c.group_name) === project)) columns[col].push(c);
  }
  return columns;
}

export const cardChats = (chats: string | null | undefined) => (chats ?? '').split(/\s+/).filter(Boolean);

// What the server answers for a card (POST /api/board): its linked chats' tokens and its spec's task boxes.
export type CardTokens = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type CardSpec = { done: number; total: number } | { missing: true };
export type CardInfo = { tokens: CardTokens; spec?: CardSpec };
export type CardAsk = { id: string; chats: string[]; repo?: string | null; spec?: string | null };

export function linkChat(chats: string | null | undefined, chat: string): string | null {
  const ids = cardChats(chats);
  return ids.includes(chat) ? null : [...ids, chat].join(' ');
}

const specKey = (spec: string) =>
  spec
    .trim()
    .replace(/^\.\//, '')
    .replace(/^\.agentview\//, '.mekk/');
const repoKey = (repo: string) => repo.replace(/\/+$/, '');

export type LinkableCard = {
  id: string;
  profile: string;
  status?: unknown;
  deleted?: unknown;
  spec?: unknown;
  repo?: unknown;
  chats?: unknown;
};

export function linkBuildToCard<C extends LinkableCard>(
  cards: C[],
  build: { chat: string; spec: string; repo: string },
): { card: C; chats: string }[] {
  return cards.flatMap((card) => {
    const { status, deleted, spec, repo, chats } = card;
    if (status !== CARD || deleted || typeof spec !== 'string' || typeof repo !== 'string') return [];
    if (specKey(spec) !== specKey(build.spec) || repoKey(repo) !== repoKey(build.repo)) return [];
    const next = linkChat(typeof chats === 'string' ? chats : null, build.chat);
    return next ? [{ card, chats: next }] : [];
  });
}
