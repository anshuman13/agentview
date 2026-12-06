import { snippet } from '../text/snippet';
import { shownTitle } from '../util';
// One task search for the Search page, the Tasks "/" search and Android (SearchLogic.kt): match every word, then rank.
export type SearchRow = {
  title?: string | null;
  text?: string | null;
  people?: string | null;
  source?: string | null;
  tags?: string | null;
  status?: string | null;
  at?: number | string | null;
  updated_at?: number | null;
};

const lower = (s: string | null | undefined) => (s ?? '').toLowerCase();
const tagList = (tags: string | null | undefined) =>
  lower(tags)
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/^#/, ''));

const atMs = (at: SearchRow['at']) => {
  if (at == null || at === '') return null;
  const n = Number(at);
  if (Number.isFinite(n)) return n;
  const p = Date.parse(String(at));
  return Number.isFinite(p) ? p : null;
};

const GROUP: Record<string, number> = { unassigned: 1, note: 2, done: 3 };
const group = (status: string | null | undefined) => GROUP[status ?? ''] ?? 0;

const byDue = (a: SearchRow, b: SearchRow) => {
  const x = atMs(a.at),
    y = atMs(b.at);
  return x == null ? (y == null ? 0 : 1) : y == null ? -1 : x - y;
};

const IS: Record<string, string[]> = {
  open: ['open', 'suggested'],
  done: ['done', 'dismissed'],
  note: ['note'],
  review: ['suggested'],
  unassigned: ['unassigned'],
};
const DUE = ['today', 'overdue', 'week'];

export type Query = { words: string[]; tags: string[]; people: string[]; is: string[]; due: string[] };

// Splits a query into plain words, #tags, @people and the is:/due: filters; an unknown is:/due: value stays a plain word.
export function parseQuery(query: string): Query {
  const q: Query = { words: [], tags: [], people: [], is: [], due: [] };
  for (const w of lower(query).split(/\s+/).filter(Boolean)) {
    if (w.startsWith('#')) {
      if (w.length > 1) q.tags.push(w.slice(1));
    } else if (w.startsWith('@')) {
      if (w.length > 1) q.people.push(w.slice(1));
    } else if (w.startsWith('is:') && Object.hasOwn(IS, w.slice(3))) q.is.push(w.slice(3));
    else if (w.startsWith('due:') && DUE.includes(w.slice(4))) q.due.push(w.slice(4));
    else q.words.push(w);
  }
  return q;
}

const isEmpty = (q: Query) => !q.words.length && !q.tags.length && !q.people.length && !q.is.length && !q.due.length;

function dueBefore(due: string, now: number) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + (due === 'week' ? 7 : due === 'today' ? 1 : 0));
  return day.getTime();
}

// The rule of the Tasks Overdue section: open and due before the start of today.
export const overdue = (row: SearchRow, now: number) => {
  const at = atMs(row.at);
  return row.status === 'open' && at != null && at < dueBefore('overdue', now);
};

const passes = (q: Query, row: SearchRow, now: number) => {
  if (!q.is.every((v) => IS[v].includes(row.status ?? ''))) return false;
  if (!q.due.length) return true;
  const at = atMs(row.at);
  return (
    row.status === 'open' &&
    at != null &&
    q.due.every((d) => (d === 'overdue' ? overdue(row, now) : at < dueBefore(d, now)))
  );
};

export function searchTasks<T extends SearchRow>(rows: T[], query: string, now = Date.now()): T[] {
  const q = parseQuery(query);
  if (isEmpty(q)) return [];
  const plain = q.words;
  const scored: { row: T; group: number; tier: number }[] = [];
  for (const row of rows) {
    if (!passes(q, row, now)) continue;
    const tags = tagList(row.tags);
    if (!q.tags.every((w) => tags.some((t) => t.includes(w)))) continue;
    const people = lower(row.people);
    if (!q.people.every((w) => people.includes(w))) continue;
    const hay = [row.title, row.text, row.people, row.source, tags.join(' ')].map(lower).join(' ');
    if (!plain.every((w) => hay.includes(w))) continue;
    const title = lower(shownTitle(row));
    const inTitle = plain.filter((w) => title.includes(w)).length;
    const tier = inTitle === plain.length ? 0 : inTitle > 0 ? 1 : 2;
    scored.push({ row, group: group(row.status), tier });
  }
  return scored
    .sort(
      (a, b) =>
        a.group - b.group ||
        a.tier - b.tier ||
        (a.group <= 1 ? byDue(a.row, b.row) : (b.row.updated_at ?? 0) - (a.row.updated_at ?? 0)),
    )
    .map((s) => s.row);
}

// Code point indexes of every occurrence of every plain word, #tag and @person word in text, for Hl; is:/due: are skipped.
export function matchHits(text: string | null | undefined, query: string): number[] {
  const q = parseQuery(query);
  const chars = [...(text ?? '')].map((c) => c.toLowerCase());
  const hits = new Set<number>();
  for (const w of [...q.words, ...q.tags, ...q.people]) {
    const word = [...w];
    for (let i = 0; i + word.length <= chars.length; i++) {
      if (word.every((c, j) => chars[i + j] === c)) for (let j = 0; j < word.length; j++) hits.add(i + j);
    }
  }
  return [...hits].sort((a, b) => a - b);
}

// A meeting, wiki page or job hit's snippet: only when its title has none of the plain words, as a task hit's.
export const hitSnippet = (title: string, words: string[], ...texts: (string | null | undefined)[]) =>
  matchHits(title, words.join(' ')).length ? '' : snippet(words, ...texts);

// A query's plain words marked in a task's title; when the title has none, the marked snippet of its text, people, source or #tags.
// #tag, @person and is:/due: tokens are never marked. title is the text the row shows (its trimmed title, else first text line, else Untitled).
export function searchMarks(row: SearchRow, query: string, title = shownTitle(row)) {
  const words = parseQuery(query).words;
  const plain = words.join(' ');
  const hits = matchHits(title, plain);
  const text =
    hits.length || !words.length
      ? ''
      : snippet(
          words,
          row.text,
          row.people,
          row.source,
          tagList(row.tags)
            .map((t) => `#${t}`)
            .join(' '),
        );
  return { title: hits, snip: text ? { text, hits: matchHits(text, plain) } : null };
}

// What a search hit is, in the task row's words: due and day come from the client's date formatting.
export function hitState(
  row: SearchRow,
  now: number,
  fmt: { due: (at: number) => string; day: (at: number) => string },
): string | null {
  if (row.status === 'done' || row.status === 'dismissed') return `Done ${fmt.day(row.updated_at ?? 0)}`;
  if (row.status === 'note') return 'Note';
  if (row.status === 'suggested') return 'To review';
  if (row.status === 'unassigned') return 'Unassigned';
  const at = atMs(row.at);
  if (at == null) return null;
  return overdue(row, now) ? 'Overdue' : `Due ${fmt.due(at)}`;
}

// Search page scopes, in chip order; Android mirrors them in SearchLogic.kt.
export const SEARCH_SCOPES = [
  { key: 'all', label: 'All' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'meetings', label: 'Meetings' },
  { key: 'transcripts', label: 'Transcripts' },
  { key: 'wiki', label: 'Library' },
  { key: 'jobs', label: 'Routines' },
] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number]['key'];

// The filter chips row shows under the scope chips only for scopes that hold tasks.
export const filterChipsShown = (scope: SearchScope) => scope === 'all' || scope === 'tasks';

// Filter chips under the Tasks "/" field and on the Search start, in order; Android mirrors them in SearchLogic.kt.
export const TASK_CHIPS = [
  { token: 'is:open', label: 'Open' },
  { token: 'due:today', label: 'Due today' },
  { token: 'due:week', label: 'This week' },
  { token: 'due:overdue', label: 'Overdue' },
  { token: 'is:review', label: 'Review' },
  { token: 'is:unassigned', label: 'Unassigned' },
  { token: 'is:note', label: 'Notes' },
  { token: 'is:done', label: 'Done' },
] as const;

const words = (query: string) => query.split(/\s+/).filter(Boolean);
const chipKey = (token: string) => token.slice(0, token.indexOf(':') + 1);

// A chip is on when its token is a word of the query, in any case.
export const hasToken = (query: string, token: string) => words(query).some((w) => w.toLowerCase() === token);

// Removes the token when it is on, else adds it last and drops the other chip tokens with its key; other words stay.
export function toggleToken(query: string, token: string): string {
  const ws = words(query);
  if (hasToken(query, token)) return ws.filter((w) => w.toLowerCase() !== token).join(' ');
  const rivals: string[] = TASK_CHIPS.map((c) => c.token).filter((t) => chipKey(t) === chipKey(token));
  return [...ws.filter((w) => !rivals.includes(w.toLowerCase())), token].join(' ');
}
