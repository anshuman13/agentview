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
const tagList = (tags: string | null | undefined) => lower(tags).split(/\s+/).filter(Boolean).map((t) => t.replace(/^#/, ''));

const group = (status: string | null | undefined) => (status === 'done' ? 2 : status === 'note' ? 1 : 0);

const byDue = (a: SearchRow, b: SearchRow) => (a.at == null ? (b.at == null ? 0 : 1) : b.at == null ? -1 : Number(a.at) - Number(b.at));

export function searchTasks<T extends SearchRow>(rows: T[], query: string): T[] {
  const words = lower(query).split(/\s+/).filter(Boolean);
  const tagWords = words.filter((w) => w.startsWith('#')).map((w) => w.slice(1)).filter(Boolean);
  const plain = words.filter((w) => !w.startsWith('#'));
  if (!tagWords.length && !plain.length) return [];
  const scored: { row: T; group: number; tier: number }[] = [];
  for (const row of rows) {
    const tags = tagList(row.tags);
    if (!tagWords.every((w) => tags.some((t) => t.includes(w)))) continue;
    const hay = [row.title, row.text, row.people, row.source, tags.join(' ')].map(lower).join(' ');
    if (!plain.every((w) => hay.includes(w))) continue;
    const title = lower(row.title);
    const inTitle = plain.filter((w) => title.includes(w)).length;
    const tier = inTitle === plain.length ? 0 : inTitle > 0 ? 1 : 2;
    scored.push({ row, group: group(row.status), tier });
  }
  return scored
    .sort((a, b) => a.group - b.group || a.tier - b.tier || (a.group === 0 ? byDue(a.row, b.row) : (b.row.updated_at ?? 0) - (a.row.updated_at ?? 0)))
    .map((s) => s.row);
}

const atMs = (at: SearchRow['at']) => {
  if (at == null || at === '') return null;
  const n = Number(at);
  if (Number.isFinite(n)) return n;
  const p = Date.parse(String(at));
  return Number.isFinite(p) ? p : null;
};

// What a search hit is, in the task row's words: due and day come from the client's date formatting.
export function hitState(row: SearchRow, now: number, fmt: { due: (at: number) => string; day: (at: number) => string }): string | null {
  if (row.status === 'done' || row.status === 'dismissed') return `Done ${fmt.day(row.updated_at ?? 0)}`;
  if (row.status === 'note') return 'Note';
  if (row.status === 'suggested') return 'To review';
  const at = atMs(row.at);
  if (at == null) return null;
  return at < now ? 'Overdue' : `Due ${fmt.due(at)}`;
}

// Search page scopes, in chip order; Android mirrors them in SearchLogic.kt.
export const SEARCH_SCOPES = [
  { key: 'all', label: 'All' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'meetings', label: 'Meetings' },
  { key: 'transcripts', label: 'Transcripts' },
  { key: 'wiki', label: 'Wiki' },
  { key: 'jobs', label: 'Jobs' },
] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number]['key'];
