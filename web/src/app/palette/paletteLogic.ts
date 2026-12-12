import { EFFORT_LABEL, EFFORT_LEVELS, type Effort, type ProviderOption } from '../../../../shared/protocol';
import { providerModes, type ModeOption } from '../../../../shared/workspace/providers';
import { paletteFeature, shownFeature } from '../../../../shared/workspace/featureUse';
import { isBlock, jobName, meetingTitle, pageTitle, shownTitle } from '../../../../shared/util';
import { codexMeetings } from '../../hub/data';
import { isTask, searchAll, type Hit } from '../../hub/ask/data/search';
import { dayLabel } from '../../hub/data/dates';
import { meetingWhen, when } from '../../hub/tasks/week/time';
import {
  hitSnippet,
  hitState,
  matchHits,
  parseQuery,
  searchMarks,
  searchTasks,
  type SearchRow,
} from '../../../../shared/tasks/taskSearch';
import { searchMeetings, type MeetingRow } from '../../../../shared/tasks/meetingSearch';
import { live, wikiClaims, type Fact, type Job, type Page } from '../../hub/wiki/data/wiki';
import { searchWikiJobs } from '../../../../shared/wiki/wikiJobSearch';
import type { Snapshot } from '../../hub/data/store';
import { rowKey } from '../../hub/data/sync';
import type { Filter } from '../../hub/view';
import { LISTS } from '../../hub/nav';
import { workbenchLabel } from '../../workspace/editor/keys/workbenchKeys';

export type Command = { id: string; label: string; key?: string; pinned?: boolean };
export type Match = { score: number; hits: number[] };
export type Row = { cmd: Command; hits: number[]; recent: boolean };

export type PaletteItem = {
  kind: 'task' | 'meeting' | 'wiki' | 'claim' | 'job';
  profile: string;
  id: string;
  title: string;
  at: number | null;
  state?: string;
  row?: SearchRow;
  meeting?: MeetingRow;
  page?: Page;
  fact?: Fact;
  job?: Job;
  said?: { text: string; hits: number[]; query: string };
};
export type ItemHit = { item: PaletteItem; hits: number[]; snip?: { text: string; hits: number[] } };

export const KEY = 'agentview.palette';
export const MAX_RECENT_ITEMS = 5;
const MAX_ITEMS = 8;
export const MAX_ROWS = 12;
const MAX_PINNED = 20;

const VIEWS = [
  ['explorer', 'Explorer'],
  ['changes', 'Source Control'],
  ['github', 'GitHub Pull Requests'],
  ['chats', 'Sessions'],
  ['sessions', 'Workspace'],
];
const TABS = [
  ['chat', 'Chat'],
  ['code', 'Files'],
  ['term', 'Terminal'],
  ['browser', 'Browser'],
  ['agents', 'Agents'],
];
export function buildCommands(
  models: { value: string; displayName: string }[],
  deploy: boolean,
  efforts: readonly Effort[] = EFFORT_LEVELS,
  providers: ProviderOption[] = [],
  modes: ModeOption[] = providerModes(),
  hidden: string[] = [],
  portfolio = false,
): Command[] {
  return [
    ...VIEWS.map(([id, title]) => ({ id: `view:${id}`, label: `View: Show ${title}` })),
    ...TABS.map(([id, title]) => ({ id: `tab:${id}`, label: `Tab: ${title}` })),
    ...LISTS.map((l) => ({ id: `codex:${l.id}`, label: `Codex: ${l.label}` })),
    { id: 'codex:newtask', label: 'Codex: New task' },
    { id: 'terminal', label: 'View: Toggle Terminal', key: workbenchLabel('workbench.terminal') },
    { id: 'switchEditor', label: 'View: Switch File and Browser', key: workbenchLabel('workbench.switchEditor') },
    { id: 'toggleSidebar', label: 'View: Toggle Left Sidebar', key: workbenchLabel('workbench.toggleSidebar') },
    { id: 'toggleChat', label: 'View: Toggle Chat', key: workbenchLabel('workbench.toggleChat') },
    ...(deploy ? [{ id: 'page:deploy', label: 'View: Deploy' }] : []),
    { id: 'page:mcp', label: 'View: MCP Servers' },
    { id: 'page:sketches', label: 'View: Sketches' },
    { id: 'page:travel', label: 'View: Travel' },
    { id: 'page:finance', label: 'View: Finance' },
    { id: 'finance:portfolio', label: portfolio ? 'Finance: Hide portfolio' : 'Finance: Show portfolio' },
    { id: 'finance:personal', label: 'Finance: My finances' },
    { id: 'file', label: 'Go to File', key: workbenchLabel('workbench.quickOpen') },
    { id: 'untitled', label: 'File: New Untitled Text File', key: workbenchLabel('workbench.new') },
    { id: 'repo', label: 'Chat: Open Repository', key: workbenchLabel('workbench.repo') },
    { id: 'newChat', label: 'Chat: New Chat' },
    ...providers
      .filter((p) => p.id !== 'claude')
      .map((p) => ({ id: `newChat:${p.id}`, label: `Chat: New ${p.label} Chat${p.enabled ? '' : ` (${p.note})`}` })),
    { id: 'forkChat', label: 'Chat: Fork Chat' },
    ...models.map((m) => ({ id: `model:${m.value}`, label: `Model: ${m.displayName}` })),
    ...efforts.map((e) => ({ id: `effort:${e}`, label: `Effort: ${EFFORT_LABEL[e]}` })),
    ...modes.map((m) => ({ id: `mode:${m.value}`, label: `Permission Mode: ${m.label}` })),
    { id: 'compact', label: 'Chat: Compact Context' },
    { id: 'review', label: 'Chat: Toggle Review Changes' },
    { id: 'spec', label: 'Chat: Start with a spec' },
    { id: 'stop', label: 'Chat: Stop the Agent' },
    { id: 'theme', label: 'Preferences: Toggle Theme' },
    { id: 'notify', label: 'Preferences: Toggle Notifications' },
    { id: 'shortcuts', label: 'Keyboard shortcuts', key: '?' },
    { id: 'keybindings', label: 'Preferences: Open Keyboard Shortcuts', key: workbenchLabel('workbench.keybindings') },
    { id: 'phone', label: 'Open on Phone' },
    { id: 'restart', label: 'Developer: Restart Server When Agents Are Idle' },
  ].filter((c) => {
    const feature = c.id.startsWith('page:')
      ? c.id
      : c.id.startsWith('finance:')
        ? 'page:finance'
        : paletteFeature(c.id);
    return !feature || shownFeature(feature, hidden);
  });
}

export function pinCommands(
  pins: string[],
  live: { sessionId: string | null; title: string }[],
  saved: { sessionId: string; title: string }[],
): Command[] {
  return pins
    .flatMap((id) => {
      const title = live.find((c) => c.sessionId === id)?.title ?? saved.find((s) => s.sessionId === id)?.title;
      return title ? [{ id: `pin:${id}`, label: `Chat: ${title}`, pinned: true }] : [];
    })
    .slice(0, MAX_PINNED);
}

const boundary = (lower: string, i: number) => i === 0 || !/[a-z0-9]/.test(lower[i - 1]);

function matchWord(lower: string, w: string): Match | null {
  let best: Match | null = null;
  for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + 1)) {
    const score = 100 + (boundary(lower, at) ? 50 : 0) + (at === 0 ? 20 : 0);
    if (!best || score > best.score) best = { score, hits: Array.from(w, (_, i) => at + i) };
  }
  if (best) return best;
  const hits: number[] = [];
  let score = 0;
  let at = -1;
  for (const ch of w) {
    at = lower.indexOf(ch, at + 1);
    if (at < 0) return null;
    score += 1 + (boundary(lower, at) ? 3 : 0) + (hits[hits.length - 1] === at - 1 ? 2 : 0);
    hits.push(at);
  }
  return { score, hits };
}

export function matchCommand(label: string, query: string): Match | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { score: 0, hits: [] };
  const lower = label.toLowerCase();
  const hits = new Set<number>();
  let score = 0;
  for (const w of words) {
    const m = matchWord(lower, w);
    if (!m) return null;
    score += m.score;
    for (const h of m.hits) hits.add(h);
  }
  const phrase = words.length > 1 && lower.includes(words.join(' ')) ? 100 : 0;
  return { score: score + phrase - label.length / 100, hits: [...hits].sort((a, b) => a - b) };
}

export function rankCommands(commands: Command[], query: string, recent: string[], max = MAX_ROWS): Row[] {
  const pos = new Map(recent.map((id, i) => [id, i]));
  const at = (cmd: Command) => pos.get(cmd.id) ?? Infinity;
  const empty = !query.trim();
  const rows = commands.map((cmd) => ({ cmd, m: matchCommand(cmd.label, query) })).filter((r) => r.m) as {
    cmd: Command;
    m: Match;
  }[];
  rows.sort((a, b) => {
    const pa = Boolean(a.cmd.pinned),
      pb = Boolean(b.cmd.pinned);
    if (empty && pa !== pb) return pa ? -1 : 1;
    if (empty && pa) return 0;
    const ra = at(a.cmd),
      rb = at(b.cmd);
    if (Number.isFinite(ra) !== Number.isFinite(rb)) return ra - rb;
    return b.m.score - a.m.score || (pa === pb ? 0 : pa ? -1 : 1) || (ra === rb ? 0 : ra - rb);
  });
  return rows.slice(0, max).map((r) => ({ cmd: r.cmd, hits: r.m.hits, recent: Number.isFinite(at(r.cmd)) }));
}

export function remember(recent: string[], id: string, max = MAX_ROWS): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, max);
}

export const itemKey = (i: { kind: string; profile: string; id: string }) => `${i.kind}:${rowKey(i)}`;

// The Search page's recently opened key: a claim counts as its page, a claim with no page is not kept.
export const openedKey = (i: PaletteItem): string | null =>
  i.kind !== 'claim' ? itemKey(i) : i.fact?.page_id ? `wiki:${i.profile}:${i.fact.page_id}` : null;

// Items of the profile Show picks, as the Search page and seeAllCount keep them.
export function paletteItems(
  data: Pick<Snapshot, 'items' | 'meetings' | 'pages' | 'facts' | 'jobs'>,
  filter: Filter = 'all',
  now = Date.now(),
): PaletteItem[] {
  const all: PaletteItem[] = [
    ...data.items.filter(isTask).map(
      (r): PaletteItem => ({
        kind: 'task',
        profile: r.profile,
        id: r.id,
        title: shownTitle(r),
        at: null,
        state: hitState(r, now, { due: (at) => when(at, now), day: dayLabel }) ?? undefined,
        row: r,
      }),
    ),
    ...live(data.meetings)
      .filter((m) => !isBlock(m.id))
      .map(
        (m): PaletteItem => ({
          kind: 'meeting',
          profile: m.profile,
          id: m.id,
          title: meetingTitle(m),
          at: m.starts_at,
          state: m.starts_at ? meetingWhen(m.starts_at, now) : undefined,
          meeting: m,
        }),
      ),
    ...live(data.pages).map(
      (p): PaletteItem => ({ kind: 'wiki', profile: p.profile, id: p.id, title: pageTitle(p), at: null, page: p }),
    ),
    ...wikiClaims(data.facts ?? []).flatMap((f): PaletteItem[] =>
      f.text ? [{ kind: 'claim', profile: f.profile, id: f.id, title: f.text, at: null, fact: f }] : [],
    ),
    ...live(data.jobs ?? []).map(
      (j): PaletteItem => ({ kind: 'job', profile: j.profile, id: j.id, title: jobName(j), at: null, job: j }),
    ),
  ];
  return filter === 'all' ? all : all.filter((i) => i.profile === filter);
}

// Same total as the Search page: its groups plus the transcript hits.
export function seeAllCount(
  data: Pick<Snapshot, 'items' | 'meetings' | 'facts' | 'pages' | 'jobs'>,
  filter: Filter,
  q: string,
  transcripts = 0,
): number {
  const keep = <T extends { profile: string }>(rows: T[]) =>
    rows.filter((x) => filter === 'all' || x.profile === filter);
  return (
    searchAll(
      {
        items: keep(data.items),
        meetings: keep(codexMeetings(data.meetings)),
        facts: keep(data.facts),
        pages: keep(data.pages),
        jobs: keep(data.jobs),
      },
      q,
    ).total + transcripts
  );
}

// Transcript hits as meeting items carrying the said text, for meetings the palette lists.
export function saidItems(items: PaletteItem[], hits: Hit[], query: string): PaletteItem[] {
  const byKey = new Map(items.filter((i) => i.kind === 'meeting').map((i) => [itemKey(i), i]));
  return hits.flatMap((h) => {
    const item = byKey.get(`meeting:${h.profile}:${h.id}`);
    return item ? [{ ...item, said: { text: h.snippet, hits: h.snippetHits ?? [], query } }] : [];
  });
}

export function recentItems(items: PaletteItem[], recent: string[], max = MAX_RECENT_ITEMS): ItemHit[] {
  const byKey = new Map(items.map((i) => [itemKey(i), i]));
  return recent
    .flatMap((k) => byKey.get(k) ?? [])
    .slice(0, max)
    .map((item) => ({ item, hits: [] }));
}

// recent orders only a blank field; with words the order is the Search page's.
export function rankItems(
  items: PaletteItem[],
  query: string,
  recent: string[],
  max = MAX_ITEMS,
  now = Date.now(),
  said: PaletteItem[] = [],
): ItemHit[] {
  if (!query.trim())
    return firstRecent(
      items.map((item) => ({ item, hits: [] })),
      recent,
      max,
    );
  const tasks = items.filter((i) => i.kind === 'task');
  const byRow = new Map(tasks.map((i) => [i.row ?? { title: i.title }, i]));
  const found = searchTasks([...byRow.keys()], query, now).map((r): ItemHit => {
    // biome-ignore lint/style/noNonNullAssertion: searchTasks returns the rows it was given, which are the map's keys
    const item = byRow.get(r)!;
    const m = searchMarks(r, query, item.title);
    return m.snip ? { item, hits: m.title, snip: m.snip } : { item, hits: m.title };
  });
  const { words: plain, people } = parseQuery(query);
  const words = plain.join(' ');
  const byMeeting = new Map(
    items.filter((i) => i.kind === 'meeting').map((i) => [i.meeting ?? { title: i.title, starts_at: i.at }, i]),
  );
  const meetings = searchMeetings([...byMeeting.keys()], plain, now, people).map((m) => {
    // biome-ignore lint/style/noNonNullAssertion: searchMeetings returns the rows it was given, which are the map's keys
    const item = byMeeting.get(m)!;
    return { item, hits: matchHits(item.title, words) };
  });
  const of = (kind: PaletteItem['kind']) => items.filter((i) => i.kind === kind);
  const byPage = new Map(of('wiki').map((i) => [i.page ?? { title: i.title }, i]));
  const byFact = new Map(of('claim').map((i) => [i.fact ?? { text: i.title }, i]));
  const byJob = new Map(of('job').map((i) => [i.job ?? { name: i.title }, i]));
  const wiki = searchWikiJobs([...byPage.keys()], [...byFact.keys()], [...byJob.keys()], plain, people);
  const hit =
    <K>(by: Map<K, PaletteItem>) =>
    (k: K) => {
      // biome-ignore lint/style/noNonNullAssertion: searchWikiJobs returns the rows it was given, which are the map's keys
      const item = by.get(k)!;
      return { item, hits: matchHits(item.title, words) };
    };
  const listed = new Set(meetings.map((m) => itemKey(m.item)));
  const transcripts = said
    .filter((i) => !listed.has(itemKey(i)) && listed.add(itemKey(i)))
    .map((item) => ({ item, hits: matchHits(item.title, words) }));
  const rows = [
    ...found,
    ...meetings,
    ...transcripts,
    ...wiki.pages.map(hit(byPage)),
    ...wiki.claims.map(hit(byFact)),
    ...wiki.jobs.map(hit(byJob)),
  ].slice(0, max);
  return rows.map((h) => (h.item.said || h.item.kind === 'task' ? h : withSnip(h, plain, words)));
}

// The fields the Search page snippets for each kind, only when the title has no hit (hitSnippet), as on the Search page.
function snipText(i: PaletteItem, words: string[]): string {
  if (i.kind === 'meeting')
    return hitSnippet(i.title, words, i.meeting?.summary, i.meeting?.decisions, i.meeting?.notes, i.meeting?.people);
  if (i.kind === 'wiki') return hitSnippet(i.title, words, i.page?.summary);
  if (i.kind === 'job') return hitSnippet(i.title, words, i.job?.prompt);
  return '';
}

function withSnip(h: ItemHit, words: string[], query: string): ItemHit {
  const text = snipText(h.item, words);
  return text ? { ...h, snip: { text, hits: matchHits(text, query) } } : h;
}

function firstRecent(rows: ItemHit[], recent: string[], max: number): ItemHit[] {
  const pos = new Map(recent.map((k, i) => [k, i]));
  const at = (h: ItemHit) => pos.get(itemKey(h.item)) ?? Infinity;
  const first = rows.filter((h) => Number.isFinite(at(h))).sort((a, b) => at(a) - at(b));
  return [...first, ...rows.filter((h) => !Number.isFinite(at(h)))].slice(0, max);
}

export const PALETTE_TABS = ['All', 'Chats', 'Tasks', 'Meetings', 'Library', 'Routines', 'Commands'] as const;
export type PaletteTab = (typeof PALETTE_TABS)[number];
const TAB_KINDS: Partial<Record<PaletteTab, PaletteItem['kind'][]>> = {
  Tasks: ['task'],
  Meetings: ['meeting'],
  Library: ['wiki', 'claim'],
  Routines: ['job'],
};
export const tabKinds = (tab: PaletteTab) => TAB_KINDS[tab];

export type PaletteEntry = { row: Row } | { item: ItemHit } | { all: number } | { query: string };

// A blank field: up to 5 stored queries, then the recently opened items, then the commands.
export const blankEntries = (queries: string[], items: ItemHit[], rows: Row[]): PaletteEntry[] => [
  ...queries.slice(0, 5).map((query) => ({ query })),
  ...items.map((item) => ({ item })),
  ...rows.map((row) => ({ row })),
];

export function tabEntries<E extends PaletteEntry>(entries: E[], tab: PaletteTab): E[] {
  if (tab === 'All') return entries;
  return entries.filter((e) => {
    if ('all' in e || 'query' in e) return false;
    if ('item' in e) return Boolean(TAB_KINDS[tab]?.includes(e.item.item.kind));
    return tab === 'Chats' ? Boolean(e.row.cmd.pinned) : tab === 'Commands' && !e.row.cmd.pinned;
  });
}

export const entryKey = (e: PaletteEntry) =>
  'all' in e
    ? 'see-all'
    : 'query' in e
      ? `query:${e.query}`
      : 'row' in e
        ? `cmd:${e.row.cmd.id}`
        : `${e.item.item.said ? 'said:' : ''}${itemKey(e.item.item)}`;

export function selIndex(entries: PaletteEntry[], key: string | null): number {
  const i = key === null ? -1 : entries.findIndex((e) => entryKey(e) === key);
  return Math.max(0, i);
}

export function nextTab(tab: PaletteTab, dir: 1 | -1): PaletteTab {
  const i = PALETTE_TABS.indexOf(tab);
  return PALETTE_TABS[(i + dir + PALETTE_TABS.length) % PALETTE_TABS.length];
}

export function tabKeyDir(key: string, value: string, start: number | null, end: number | null): 1 | -1 | 0 {
  if (start !== end) return 0;
  if (key === 'ArrowLeft' && (!value || start === 0)) return -1;
  if (key === 'ArrowRight' && (!value || start === value.length)) return 1;
  return 0;
}
