// The planning board's rules, shared by web (web/src/hub/board) and Android (codex/board/BoardLogic.kt).
// Cases in shared/fixtures/board-tokens.json, board-moves.json and board-view.json run on both sides.

export const COLUMNS = ['ideas', 'planned', 'building', 'check', 'done', 'dropped'] as const;
export type Column = (typeof COLUMNS)[number];

export const COLUMN_LABEL: Record<Column, string> = {
  ideas: 'Ideas',
  planned: 'Planned',
  building: 'Building',
  check: 'Check',
  done: 'Done',
  dropped: 'Dropped',
};

// Codicons, the same names on Android: dotted, empty, half, ring with a tick, filled tick, crossed.
export const COLUMN_ICON: Record<Column, string> = {
  ideas: 'issue-draft',
  planned: 'circle-large-outline',
  building: 'color-mode',
  check: 'pass',
  done: 'pass-filled',
  dropped: 'circle-slash',
};

export const CARD = 'card';

export const columnOf = (board: string | null | undefined): Column =>
  (COLUMNS as readonly string[]).includes(board ?? '') ? (board as Column) : 'ideas';

// "400k", "2M", "1.5m", "900": a whole number of tokens; blank is null; anything else undefined (invalid).
export function parseTokens(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d+(?:\.\d+)?)\s*([kKmM]?)$/.exec(t);
  if (!m) return undefined;
  const scale = { '': 1, k: 1e3, m: 1e6 }[m[2].toLowerCase() as '' | 'k' | 'm'];
  return Math.round(Number(m[1]) * scale);
}

const short = (n: number) => (n < 10 ? String(Math.round(n * 10) / 10) : String(Math.round(n)));

// 900, 1.5k, 320k, 2M, 1.5M.
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 999_500) return `${short(n / 1e3)}k`;
  return `${short(n / 1e6)}M`;
}

// The card's token chip: used over the estimate, warn when over; null when neither is known.
export function tokenChip(used: number | null, est: number | null): { text: string; over: boolean } | null {
  if (!used && !est) return null;
  const u = formatTokens(used ?? 0);
  return est ? { text: `${u} / ${formatTokens(est)}`, over: (used ?? 0) > est } : { text: u, over: false };
}

// A column's count against its limit: "2 of 2", over when more cards than the limit.
export function wip(count: number, limit: number | null | undefined) {
  return limit ? { text: `${count} of ${limit}`, over: count > limit } : null;
}

export type Order = 'manual' | 'priority' | 'newest';
export type Period = 'week' | 'month' | 'all';
export type Layout = 'board' | 'list';
export type Rows = 'none' | 'repo';
export const FIELDS = ['repo', 'priority', 'spec', 'tokens', 'pr', 'tags', 'created'] as const;
export type Field = (typeof FIELDS)[number];

export type BoardView = {
  layout: Layout;
  rows: Rows;
  order: Order;
  period: Period;
  fields: Field[];
  hidden: Column[];
  limits: Partial<Record<Column, number>>;
  repo: string | null;
};

export const VIEW_ID = 'board-view';

export const DEFAULT_VIEW: BoardView = {
  layout: 'board',
  rows: 'none',
  order: 'manual',
  period: 'week',
  fields: ['repo', 'spec', 'tokens', 'pr'],
  hidden: ['dropped'],
  limits: { building: 2, check: 5 },
  repo: null,
};

const pick = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const list = <T extends string>(v: unknown, all: readonly T[], or: T[]): T[] =>
  Array.isArray(v) ? all.filter((x) => v.includes(x)) : or;

// The saved view (JSON in the board-view brief row) over the defaults; anything unreadable is the default.
export function readView(text: string | null | undefined): BoardView {
  let o: Record<string, unknown> = {};
  try {
    const v = JSON.parse(text ?? '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) o = v;
  } catch {
    o = {};
  }
  const d = DEFAULT_VIEW;
  const limits: Partial<Record<Column, number>> = {};
  const raw = o.limits && typeof o.limits === 'object' ? (o.limits as Record<string, unknown>) : d.limits;
  for (const c of COLUMNS) {
    const n = raw[c];
    if (typeof n === 'number' && Number.isInteger(n) && n > 0) limits[c] = n;
  }
  return {
    layout: pick(o.layout, ['board', 'list'], d.layout),
    rows: pick(o.rows, ['none', 'repo'], d.rows),
    order: pick(o.order, ['manual', 'priority', 'newest'], d.order),
    period: pick(o.period, ['week', 'month', 'all'], d.period),
    fields: list(o.fields, FIELDS, d.fields),
    hidden: list(o.hidden, COLUMNS, d.hidden),
    limits,
    repo: typeof o.repo === 'string' && o.repo ? o.repo : null,
  };
}

// What a card needs for ordering and filtering: made is its creation time, entered when it came into its column.
export type BoardCard = {
  id: string;
  board: string | null;
  board_order: number | null;
  priority: number | null;
  repo: string | null;
  made: number;
  entered: number;
  updated: number;
};

// A column's cards in the view's order: Manual by board_order, Priority high first, Newest by creation.
export function sortCards<C extends BoardCard>(cards: C[], order: Order): C[] {
  const manual = (a: C, b: C) => (a.board_order ?? 0) - (b.board_order ?? 0) || a.made - b.made;
  const by =
    order === 'priority'
      ? (a: C, b: C) => (b.priority ?? 0) - (a.priority ?? 0) || manual(a, b)
      : order === 'newest'
        ? (a: C, b: C) => b.made - a.made
        : manual;
  return [...cards].sort(by);
}

// The board_order a card takes when dropped at index among a column's other cards (in the view's order). Under
// Priority and Newest only the column changes: a card that stays keeps its order, a new one goes last.
export function dropOrder<C extends BoardCard>(others: C[], index: number, order: Order, moving: C, to: Column) {
  const manual = sortCards(others, 'manual').map((c) => c.board_order ?? 0);
  const last = manual.length ? manual[manual.length - 1] : 0;
  if (order !== 'manual')
    return columnOf(moving.board) === to && moving.board_order != null ? moving.board_order : last + 1;
  const at = Math.max(0, Math.min(index, manual.length));
  if (!manual.length) return 0;
  if (at === 0) return manual[0] - 1;
  if (at === manual.length) return last + 1;
  return (manual[at - 1] + manual[at]) / 2;
}

// The start of the Done period, in local time: Monday 00:00 of this week, the 1st of this month, or 0 for All.
export function periodStart(period: Period, now: number): number {
  if (period === 'all') return 0;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (period === 'month') d.setDate(1);
  else d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

// Each column's shown cards in order, and how many the view leaves out: Done cards that entered before since, and
// cards of another repo than the filter.
export function viewCards<C extends BoardCard>(cards: C[], view: Pick<BoardView, 'order' | 'repo'>, since: number) {
  const columns = Object.fromEntries(COLUMNS.map((c) => [c, [] as C[]])) as Record<Column, C[]>;
  let hidden = 0;
  for (const c of cards) {
    const col = columnOf(c.board);
    if ((view.repo && c.repo !== view.repo) || (col === 'done' && c.entered < since)) hidden++;
    else columns[col].push(c);
  }
  for (const col of COLUMNS) columns[col] = sortCards(columns[col], view.order);
  return { columns, hidden };
}

// Lanes for rows by repo: repos by their most recently changed card, cards with no repo last.
export function lanes<C extends BoardCard>(cards: C[]): (string | null)[] {
  const newest = new Map<string, number>();
  let none = false;
  for (const c of cards) {
    if (!c.repo) none = true;
    else newest.set(c.repo, Math.max(newest.get(c.repo) ?? 0, c.updated));
  }
  const repos = [...newest.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r]) => r);
  return none ? [...repos, null] : repos;
}

export const cardChats = (chats: string | null | undefined) => (chats ?? '').split(/\s+/).filter(Boolean);

export const repoName = (repo: string) => repo.replace(/\/+$/, '').split('/').pop() || repo;

export const hiddenText = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'} hidden`;

export const movedText = (col: Column, count: number, limit: number | undefined) =>
  `Moved to ${COLUMN_LABEL[col]}${limit ? `, ${count} of ${limit}` : ''}`;

// What the server answers for a card (POST /api/board): its linked chats' tokens and its spec's task boxes.
export type CardTokens = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type CardSpec = { done: number; total: number } | { missing: true };
export type CardInfo = { tokens: CardTokens; spec?: CardSpec };
export type CardAsk = { id: string; chats: string[]; repo?: string | null; spec?: string | null };

// One total, as the Usage page sums the four kinds.
export const tokenTotal = (t: CardTokens | null | undefined) =>
  t ? t.input + t.output + t.cacheWrite + t.cacheRead : 0;

// The chats field with chat added at the end; null when the card already has it.
export function linkChat(chats: string | null | undefined, chat: string): string | null {
  const ids = cardChats(chats);
  return ids.includes(chat) ? null : [...ids, chat].join(' ');
}

export const unlinkChat = (chats: string | null | undefined, chat: string) =>
  cardChats(chats)
    .filter((c) => c !== chat)
    .join(' ') || null;

const specKey = (spec: string) => spec.trim().replace(/^\.\//, '');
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

// A build chat started on a card's spec in the card's repo links itself to that card (the board's one automatic step:
// it attaches the chat and moves nothing). build.chat is the build chat's first session, build.repo the main checkout
// of its folder and build.spec its spec path from there. Answers the cards to change with their new chats field.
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
