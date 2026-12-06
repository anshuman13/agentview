import type { ItemRow } from '../../data/sync';
import { snippet } from '../../../../../shared/text/snippet';
import { POINT, RAISED } from '../../meetings/data/points';
import { keyWords } from '../../../../../shared/wiki/claimMatch';
import { GOAL } from '../../tasks/data/goals';
import {
  currentClaim,
  isOld,
  live,
  rowMatcher,
  searchWiki,
  type Fact,
  type Job,
  type Meeting,
  type Page,
} from '../../wiki/data/wiki';
import { peopleOf, sameName } from '../../meetings/data/meetings';
import { attends, searchMeetings } from '../../../../../shared/tasks/meetingSearch';
import { jobName, meetingTitle, pageTitle, shownTitle } from '../../../../../shared/util';
import {
  hitSnippet,
  hitState,
  matchHits,
  parseQuery,
  searchMarks,
  searchTasks,
} from '../../../../../shared/tasks/taskSearch';
import { dayLabel } from '../../data/dates';
import { searchWikiJobs } from '../../../../../shared/wiki/wikiJobSearch';

export { snippet };

export const GROUP_CAP = 5;
const WIKI_CLAIM_CAP = 30;

export type Hit = {
  id: string;
  profile: string;
  title: string;
  snippet: string;
  page?: string | null;
  when?: string;
  state?: string;
  done?: boolean;
  titleHits?: number[];
  snippetHits?: number[];
};
export type Group = { hits: Hit[]; total: number };
export type Results = { tasks: Group; meetings: Group; wiki: Group; jobs: Group; total: number };
type SearchData = { items: ItemRow[]; meetings: Meeting[]; facts: Fact[]; pages: Page[]; jobs: Job[] };

// The query's words marked in a hit's title and snippet.
export const marked = (h: Hit, query: string): Hit => ({
  ...h,
  titleHits: matchHits(h.title, query),
  snippetHits: matchHits(h.snippet, query),
});

// The hub's transcript hits (profile:id to said text) as marked hits on the filter's live meetings that have every @person, in the hub's order.
export function transcriptHits(
  said: Map<string, string>,
  meetings: Meeting[],
  filter: string,
  plain: string,
  people: string[] = [],
): Hit[] {
  const byKey = new Map(
    live(meetings)
      .filter((m) => (filter === 'all' || m.profile === filter) && attends(m, people))
      .map((m) => [`${m.profile}:${m.id}`, m]),
  );
  return [...said].flatMap(([k, text]): Hit[] => {
    const m = byKey.get(k);
    return m
      ? [
          marked(
            {
              id: m.id,
              profile: m.profile,
              title: meetingTitle(m),
              snippet: text,
              when: m.starts_at ? dayLabel(m.starts_at) : undefined,
            },
            plain,
          ),
        ]
      : [];
  });
}

// Builds hits only for the rows shown, since a short query can match thousands of rows.
const group = <T>(rows: T[], hit: (r: T) => Hit, cap = GROUP_CAP, query = ''): Group => ({
  hits: rows.slice(0, cap).map((r) => marked(hit(r), query)),
  total: rows.length,
});

export const isTask = (r: ItemRow) => !r.deleted && !['dismissed', POINT, RAISED, GOAL].includes(r.status ?? '');

// A task hit marks the query's plain words, with a snippet only when its title has none (searchMarks).
const taskHit = (r: ItemRow, query: string, now: number, due: (at: number) => string): Hit => {
  const m = searchMarks(r, query);
  return {
    id: r.id,
    profile: r.profile,
    title: shownTitle(r),
    snippet: m.snip?.text ?? '',
    titleHits: m.title,
    snippetHits: m.snip?.hits ?? [],
    page: r.meeting_id,
    state: hitState(r, now, { due, day: dayLabel }) ?? undefined,
    done: r.status === 'done',
  };
};

export type OpenedKind = 'task' | 'meeting' | 'wiki' | 'job';
export type Opened = Hit & { kind: OpenedKind };

// Recently opened keys ("<kind>:<profile>:<id>") read back from the current rows, so the state is live; gone rows drop out.
export function openedHits(
  keys: string[],
  data: Omit<SearchData, 'facts'>,
  now = Date.now(),
  due: (at: number) => string = dayLabel,
): Opened[] {
  return keys.flatMap((k): Opened[] => {
    const [kind, profile, ...rest] = k.split(':');
    const id = rest.join(':');
    const mine = <T extends { profile: string; id: string }>(rows: T[]) =>
      rows.find((r) => r.profile === profile && r.id === id);
    if (kind === 'task') {
      const r = mine(data.items.filter(isTask));
      return r ? [{ ...taskHit(r, '', now, due), page: null, kind }] : [];
    }
    if (kind === 'meeting') {
      const m = mine(live(data.meetings));
      return m
        ? [
            {
              id,
              profile,
              title: meetingTitle(m),
              snippet: 'Meeting',
              when: m.starts_at ? dayLabel(m.starts_at) : undefined,
              kind,
            },
          ]
        : [];
    }
    if (kind === 'wiki') {
      const p = mine(live(data.pages));
      return p ? [{ id, profile, title: pageTitle(p), snippet: 'Wiki', page: id, kind }] : [];
    }
    if (kind === 'job') {
      const j = mine(live(data.jobs));
      return j ? [{ id, profile, title: jobName(j), snippet: 'Job', kind }] : [];
    }
    return [];
  });
}

// caps sets how many hits a group builds (GROUP_CAP by default); due formats a due time the way the task row does,
// meetingAt a meeting's day and time.
export function searchAll(
  data: SearchData,
  query: string,
  caps: Partial<Record<string, number>> = {},
  now = Date.now(),
  due: (at: number) => string = dayLabel,
  meetingAt: (at: number) => string = dayLabel,
): Results {
  // Filter tokens (is:, due:, @, #) narrow tasks; @ also narrows meetings and is a required word for wiki and jobs.
  const { words, people } = parseQuery(query);
  const plain = words.join(' ');
  const tasks = searchTasks(data.items.filter(isTask), query, now);
  const meetings = searchMeetings(live(data.meetings), words, now, people);
  const none = { hits: [], total: 0 };
  const need = [...words, ...people];
  if (!need.length && !tasks.length && !meetings.length)
    return { tasks: none, meetings: none, wiki: none, jobs: none, total: 0 };
  const hitJob = rowMatcher<Job>(need, 'job', (j) => [j.name, j.prompt]);
  const filtered = need.length ? searchWiki(data.pages, data.facts, need.join(' ')) : { pages: [], claims: [] };
  const found = searchWikiJobs(filtered.pages, filtered.claims, live(data.jobs).filter(hitJob), words, people);
  const wiki = [
    ...found.pages.map(
      (p) => (): Hit => ({
        id: p.id,
        profile: p.profile,
        title: pageTitle(p),
        snippet: hitSnippet(pageTitle(p), words, p.summary),
        page: p.id,
      }),
    ),
    ...found.claims
      .slice(0, WIKI_CLAIM_CAP)
      .map((f) => (): Hit => ({ id: f.id, profile: f.profile, title: f.text || '', snippet: '', page: f.page_id })),
  ];
  const jobs = found.jobs;
  return {
    tasks: {
      hits: tasks.slice(0, caps.tasks ?? GROUP_CAP).map((r) => taskHit(r, query, now, due)),
      total: tasks.length,
    },
    meetings: group(
      meetings,
      (m) => ({
        id: m.id,
        profile: m.profile,
        title: meetingTitle(m),
        when: m.starts_at ? meetingAt(m.starts_at) : undefined,
        snippet: hitSnippet(meetingTitle(m), words, m.summary, m.decisions, m.notes, m.people),
      }),
      caps.meetings,
      plain,
    ),
    wiki: group(wiki, (hit) => hit(), caps.wiki, plain),
    jobs: group(
      jobs,
      (j) => ({ id: j.id, profile: j.profile, title: jobName(j), snippet: hitSnippet(jobName(j), words, j.prompt) }),
      caps.jobs,
      plain,
    ),
    total: tasks.length + meetings.length + wiki.length + jobs.length,
  };
}

// Related while writing: current wiki claims, meetings and Slack chats sharing key words with the text.
export type Related = {
  kind: 'wiki' | 'meeting' | 'slack';
  profile: string;
  id: string;
  title: string;
  at: number;
  page?: string | null;
  url?: string | null;
};
type RelatedData = { items: ItemRow[]; meetings: Meeting[]; facts: Fact[]; pages: Page[] };
type Index = Map<string, Related[]>;

const indexes = new WeakMap<object, Index>();
// One inverted index per source array, built once and reused while the array is unchanged.
function indexOf<T extends object>(rows: T[], entries: (rows: T[]) => [Related, string][]) {
  let idx = indexes.get(rows);
  if (idx) return idx;
  idx = new Map();
  for (const [r, text] of entries(rows))
    for (const w of keyWords(text)) {
      const list = idx.get(w);
      if (list) list.push(r);
      else idx.set(w, [r]);
    }
  indexes.set(rows, idx);
  return idx;
}

const claimEntries =
  (pages: Page[]) =>
  (facts: Fact[]): [Related, string][] => {
    const title = new Map(pages.map((p) => [`${p.profile}:${p.id}`, p.title ?? '']));
    const current = currentClaim(facts);
    return live(facts)
      .filter((f) => current(f) && !isOld(f) && f.text)
      .map((f) => {
        const t = title.get(`${f.profile}:${f.page_id}`) ?? '';
        return [
          { kind: 'wiki', profile: f.profile, id: f.id, title: f.text!, at: f.at ?? 0, page: f.page_id },
          `${f.text} ${t}`,
        ];
      });
  };
const meetingEntries = (meetings: Meeting[]): [Related, string][] =>
  live(meetings).map((m) => [
    { kind: 'meeting', profile: m.profile, id: m.id, title: meetingTitle(m), at: m.starts_at ?? 0 },
    [m.title, m.notes, m.summary, m.decisions].join(' '),
  ]);
const slackEntries = (items: ItemRow[]): [Related, string][] =>
  items
    .filter((r) => !r.deleted && r.source === 'slack' && r.source_url)
    .map((r) => [
      {
        kind: 'slack',
        profile: r.profile,
        id: r.id,
        title: r.title?.trim() || r.text?.trim() ? shownTitle(r) : 'Slack',
        at: r.updated_at,
        url: r.source_url,
      },
      [r.title, r.text, r.people].join(' '),
    ]);

// The top hits sharing at least two key words with the text, most shared first, then newest; meetings yet to start are left out.
export function related(
  data: RelatedData,
  text: string,
  profile: string,
  skip: string[] = [],
  now = Date.now(),
  max = 3,
): Related[] {
  const words = keyWords(text);
  if (words.size < 2) return [];
  const all = [
    indexOf(data.facts, claimEntries(data.pages)),
    indexOf(data.meetings, meetingEntries),
    indexOf(data.items, slackEntries),
  ];
  const n = new Map<Related, number>();
  for (const idx of all)
    for (const w of words) for (const r of idx.get(w) ?? []) if (r.profile === profile) n.set(r, (n.get(r) ?? 0) + 1);
  const out: Related[] = [];
  for (const [r, c] of n) if (c >= 2 && !skip.includes(r.id) && !(r.kind === 'meeting' && r.at > now)) out.push(r);
  return out.sort((a, b) => n.get(b)! - n.get(a)! || b.at - a.at).slice(0, max);
}

const peopleList = (s: string | null | undefined) => [
  ...new Set(
    (s ?? '')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean),
  ),
];

// Past meetings and Slack chats of the saved task's profile: two shared title key words, or one plus a shared person. Most shared first, then newest (meeting start, Slack updated_at).
export function relatedToTask(
  data: { items: ItemRow[]; meetings: Meeting[] },
  task: Pick<ItemRow, 'id' | 'profile' | 'title' | 'text' | 'people'>,
  now = Date.now(),
  max = 5,
): Related[] {
  const words = keyWords(shownTitle(task));
  if (!words.size) return [];
  const n = new Map<Related, number>();
  for (const idx of [indexOf(data.meetings, meetingEntries), indexOf(data.items, slackEntries)])
    for (const w of words)
      for (const r of idx.get(w) ?? []) if (r.profile === task.profile) n.set(r, (n.get(r) ?? 0) + 1);
  const mine = peopleList(task.people);
  const actions = new Set(data.items.filter((r) => r.meeting_id).map((r) => r.profile + r.id));
  const byId = new Map<string, string[]>();
  if (mine.length) {
    for (const m of data.meetings) byId.set('meeting' + m.profile + m.id, peopleOf(m));
    for (const r of data.items) byId.set('slack' + r.profile + r.id, peopleList(r.people));
  }
  const out: Related[] = [];
  for (const [r, c] of n) {
    if (r.id === task.id && r.kind === 'slack') continue;
    if (r.kind === 'meeting' ? r.at > now : actions.has(r.profile + r.id)) continue;
    if (c >= 2 || mine.some((p) => (byId.get(r.kind + r.profile + r.id) ?? []).some((q) => sameName(p, q))))
      out.push(r);
  }
  return out.sort((a, b) => n.get(b)! - n.get(a)! || b.at - a.at).slice(0, max);
}
