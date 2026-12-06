import { isOld, RETIRE_AFTER } from '../../../../../shared/wiki/claimAge';
import { replaceTarget } from '../../../../../shared/wiki/claimActions';
import { givenPreferences } from '../../../../../shared/workspace/preferences';
import { decisionKey, keyWords, mayChange, similarClaim, titleWords } from '../../../../../shared/wiki/claimMatch';
import { proposalSource } from '../../../../../shared/build/proposalSource';
import { pageTitle } from '../../../../../shared/util';
import { searchWikiJobs } from '../../../../../shared/wiki/wikiJobSearch';
import { hitSnippet, matchHits, parseQuery } from '../../../../../shared/tasks/taskSearch';
import { newId, rowKey, type Profile } from '../../data/sync';
import type { AssistantStore } from '../../data/store';

type Common = {
  id: string;
  profile: Profile;
  version: number;
  updated_at: number;
  deleted: number;
  field_times: string;
  dirty: number;
};

// state is proposed, live, rejected or retired; null means live.
export type Page = Common & {
  title: string | null;
  section: string | null;
  summary: string | null;
  sort: number | null;
  state: string | null;
};

export type Fact = Common & {
  text: string | null;
  item_id: string | null;
  superseded_by: string | null;
  page_id: string | null;
  heading: string | null;
  sources: string | null;
  at: number | null;
  contested: string | null;
  state: string | null;
  replaces: string | null;
  added_by: string | null;
  used_count: number | null;
  used_at: number | null;
  why: string | null;
  decided_at: number | null;
  reject_reason: string | null;
};

export type Meeting = Common & {
  title: string | null;
  starts_at: number | null;
  ends_at: number | null;
  people: string | null;
  calendar_url: string | null;
  recorded_ms: number | null;
  notes: string | null;
  summary: string | null;
  decisions: string | null;
  transcript: string | null;
  tries: number | null;
  room: string | null;
  room_me: number | null;
  organizer_me: number | null;
  others: string | null;
  links: string | null;
};

export type Action = Common & {
  meeting_id: string | null;
  kind: string | null;
  target: string | null;
  title: string | null;
  body: string | null;
  fields: string | null;
  status: string | null;
  result_url: string | null;
};

export type Job = Common & {
  name: string | null;
  schedule: string | null;
  prompt: string | null;
  enabled: number | null;
  next_run_at: number | null;
  tools: string | null;
  repo: string | null;
  quiet: number | null;
  account: string | null;
  provider: string | null;
};
export type Run = Common & {
  job_id: string | null;
  started_at: number | null;
  finished_at: number | null;
  status: string | null;
  output: string | null;
  cost: number | null;
};

export type Chat = Common & {
  name: string | null;
  kind: string | null;
  url: string | null;
  summary: string | null;
  last_at: number | null;
  waiting?: number | null;
};
export type Brief = Common & {
  kind: string | null;
  text: string | null;
  rows: string | null;
  from_at: number | null;
  to_at: number | null;
  dismissed?: string | null;
};

export type Tables = {
  pages: Page;
  facts: Fact;
  meetings: Meeting;
  actions: Action;
  jobs: Job;
  runs: Run;
  chats: Chat;
  briefs: Brief;
};
export type Table = keyof Tables;

export type Source = {
  kind: 'meeting' | 'slack' | 'linear' | 'pr' | 'doc' | 'chat';
  label: string;
  url?: string;
  folder?: string;
};
export type Contest = { by: string; at: number; note: string };

const json = <T>(s: string | null, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) ?? fallback;
  } catch {
    return fallback;
  }
};

const parsedSources = new WeakMap<Fact, Source[]>();
export const sourcesOf = (f: Fact) => {
  let v = parsedSources.get(f);
  if (!v) parsedSources.set(f, (v = json<Source[]>(f.sources, [])));
  return v;
};
export const contestOf = (f: Fact) => json<Contest | null>(f.contested, null);
export const listOf = (s: string | null) => {
  const v = json<unknown>(s, []);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
};
export const fieldsOf = (a: Action) => json<Record<string, string>>(a.fields, {});
export const othersOf = (m: Meeting) => {
  const v = json<unknown>(m.others, []);
  return (Array.isArray(v) ? v : []).filter(
    (o): o is { who: string; what: string } => typeof o?.who === 'string' && typeof o?.what === 'string',
  );
};

export const linksOf = (m: Meeting) => {
  const v = json<unknown>(m.links, []);
  return (Array.isArray(v) ? v : []).filter(
    (l): l is { title: string; url: string } =>
      typeof l?.title === 'string' && typeof l?.url === 'string' && /^https?:\/\//.test(l.url),
  );
};

export const live = <T extends Common & { state?: string | null }>(rows: T[]) =>
  rows.filter((r) => !r.deleted && (r.state ?? 'live') === 'live');

export const archivedPages = (pages: Page[]) =>
  pages.filter((p) => !p.deleted && p.state === 'retired').sort((a, b) => b.updated_at - a.updated_at);

// A claim is current unless a live claim supersedes it.
export function currentClaim(facts: Fact[]) {
  const alive = new Set(live(facts).map(rowKey));
  return (f: Fact) => !f.superseded_by || !alive.has(`${f.profile}:${f.superseded_by}`);
}

export { isOld, RETIRE_AFTER };

// The live, current, uncontested Memory claims on the page's main list that chats do not get (shared/workspace/preferences.ts), as profile:id keys.
export function ungivenPreferences(facts: Fact[], now = Date.now()) {
  const given = new Set(
    [...new Set(facts.map((f) => f.profile))].flatMap((p) => givenPreferences(facts, p, now).map(rowKey)),
  );
  const current = currentClaim(facts);
  return new Set(
    live(facts)
      .filter((f) => !f.page_id && current(f) && !f.contested && !isOld(f, now) && !given.has(rowKey(f)))
      .map(rowKey),
  );
}

// The claims shown on a page: current claims newest first under each heading, headings with the newest claim first,
// each claim with the claims it superseded, directly or down the chain. Old claims are left to olderClaims.
export function pageClaims(facts: Fact[], pageId: string | null, now = Date.now()) {
  const all = live(facts);
  const current = currentClaim(facts);
  const byKey = new Map(all.map((f) => [rowKey(f), f]));
  const mine = all.filter((f) => (f.page_id ?? null) === pageId);
  const replaced = new Map<string, Fact[]>();
  for (const f of mine) {
    if (current(f)) continue;
    let top = f;
    const seen = new Set<string>();
    while (!current(top) && !seen.has(rowKey(top))) {
      seen.add(rowKey(top));
      top = byKey.get(`${top.profile}:${top.superseded_by}`)!;
    }
    if (current(top)) {
      const k = rowKey(top);
      const list = replaced.get(k);
      if (list) list.push(f);
      else replaced.set(k, [f]);
    }
  }
  const groups: { heading: string; claims: { fact: Fact; old: Fact[] }[] }[] = [];
  const add = (fact: Fact, old: Fact[]) => {
    const heading = fact.heading || 'Notes';
    let g = groups.find((x) => x.heading === heading);
    if (!g) groups.push((g = { heading, claims: [] }));
    g.claims.push({ fact, old });
  };
  for (const f of mine.filter((x) => current(x) && !isOld(x, now)))
    add(
      f,
      (replaced.get(rowKey(f)) ?? []).sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    );
  // Proposed claims show in place, so a new page reads as a whole while it waits for review.
  for (const f of proposals(facts).filter((x) => (x.page_id ?? null) === pageId)) add(f, []);
  const newest = (g: (typeof groups)[number]) => Math.max(...g.claims.map((c) => c.fact.at ?? 0));
  for (const g of groups) g.claims.sort((a, b) => (b.fact.at ?? 0) - (a.fact.at ?? 0));
  return groups.sort((a, b) => newest(b) - newest(a));
}

// Retired claims and current ones past RETIRE_AFTER, newest first.
export function olderClaims(facts: Fact[], pageId: string | null, now = Date.now()) {
  const current = currentClaim(facts);
  return facts
    .filter(
      (f) =>
        !f.deleted &&
        (f.page_id ?? null) === pageId &&
        (f.state === 'retired' || ((f.state ?? 'live') === 'live' && current(f))) &&
        isOld(f, now),
    )
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
}

// Live claims in Older only because they are past RETIRE_AFTER: the ones to confirm.
export const staleClaims = (facts: Fact[], pageId: string | null, now = Date.now()) =>
  olderClaims(facts, pageId, now).filter((f) => f.state !== 'retired');

export const factTime = (f: Fact) => Math.max(f.at ?? 0, contestOf(f)?.at ?? 0, f.updated_at);

export type PageStats = { claims: number; contested: number; updated: number };
export const NO_STATS: PageStats = { claims: 0, contested: 0, updated: 0 };

// Current claims per page in one pass; memory claims are under null.
export function statsByPage(facts: Fact[]) {
  const current = currentClaim(facts);
  const out = new Map<string | null, PageStats>();
  for (const f of live(facts)) {
    if (!current(f)) continue;
    const s = out.get(f.page_id ?? null) ?? { ...NO_STATS };
    s.claims++;
    if (f.contested) s.contested++;
    s.updated = Math.max(s.updated, factTime(f));
    out.set(f.page_id ?? null, s);
  }
  return out;
}

// Pages with a proposed claim waiting, built once per render.
export const proposedPageIds = (facts: Fact[]) =>
  new Set(facts.filter((f) => !f.deleted && f.state === 'proposed' && f.page_id).map((f) => f.page_id));

export const needsReview = (page: Page, proposed: Set<string | null>) =>
  page.state === 'proposed' || proposed.has(page.id);

export const pageStats = (facts: Fact[], pageId: string | null) => statsByPage(facts).get(pageId) ?? NO_STATS;

import { queryWords, rowMatcher } from '../../ask/data/match';
export { matcher, queryWords, rowMatcher } from '../../ask/data/match';

export function newPage(
  title: string,
  section: string,
  sort: number,
  profile: Profile = 'work',
  now = Date.now(),
): Page {
  return {
    id: newId(),
    profile,
    version: 0,
    updated_at: now,
    deleted: 0,
    dirty: 1,
    field_times: JSON.stringify({ title: now, section: now, summary: now, sort: now }),
    title,
    section,
    summary: null,
    sort,
    state: null,
  };
}

export function newFact(text: string, pageId: string | null, profile: Profile = 'work', now = Date.now()): Fact {
  return {
    id: newId(),
    profile,
    version: 0,
    updated_at: now,
    deleted: 0,
    dirty: 1,
    field_times: JSON.stringify({ text: now, page_id: now, at: now, state: now, added_by: now }),
    text,
    item_id: null,
    superseded_by: null,
    page_id: pageId,
    heading: null,
    sources: null,
    at: now,
    contested: null,
    state: 'proposed',
    replaces: null,
    added_by: 'you',
    used_count: null,
    used_at: null,
    why: null,
    decided_at: null,
    reject_reason: null,
  };
}

// A live Memory claim saved on the Memory page: trimmed, at most 400 characters, no source; null when blank. android WikiLogic.kt memoryClaim says the same.
export function memoryClaim(text: string, profile: Profile, now = Date.now()): Fact | null {
  const body = text.trim().slice(0, 400);
  return body ? { ...newFact(body, null, profile, now), state: 'live' } : null;
}

// The current live Memory claim (no page) of the profile that the remembered text overlaps; android WikiLogic.kt restatedClaim says the same.
export function restatedClaim(text: string, facts: Fact[], profile: Profile) {
  const current = currentClaim(facts);
  return similarClaim(
    text,
    live(facts)
      .filter((f) => f.profile === profile && !f.page_id && current(f))
      .map((f) => ({ text: f.text ?? '', fact: f })),
  )?.fact;
}

// Saves a live Memory claim, superseding the Memory claim it restates; its undo deletes it and clears that.
export function saveMemoryClaim(store: AssistantStore, fact: Fact) {
  const old = restatedClaim(fact.text ?? '', store.snapshot().facts, fact.profile);
  void store.editRow('facts', fact, old ? { replaces: old.id } : {});
  if (old) void store.editRow('facts', old, { superseded_by: fact.id });
  const undo = () => {
    void store.editRow('facts', fact, { deleted: 1 });
    if (old) void store.editRow('facts', old, { superseded_by: null });
  };
  return { replaced: !!old, undo };
}

// Pages whose title or summary match every word, then current claims that do; title hits first, then newest, as Search.
export function searchWiki(pages: Page[], facts: Fact[], query: string) {
  const words = queryWords(query);
  const hitPage = rowMatcher<Page>(words, 'page', (p) => [p.title, p.summary]);
  const hitFact = rowMatcher<Fact>(words, 'fact', (f) => [f.text, ...sourcesOf(f).map((s) => s.label)]);
  const { pages: ranked, claims } = searchWikiJobs(
    live(pages).filter(hitPage),
    wikiClaims(facts).filter(hitFact),
    [],
    words,
  );
  return { pages: ranked, claims };
}

// A Wiki search card's marks: the plain words in the title; under a title without one, the marked summary snippet.
export function wikiCardSearch(page: Page, query: string) {
  const words = parseQuery(query).words;
  const plain = words.join(' ');
  const title = pageTitle(page);
  const snip = hitSnippet(title, words, page.summary);
  const summary = snip || page.summary || '';
  return { titleHits: matchHits(title, plain), summary, summaryHits: snip ? matchHits(snip, plain) : [] };
}

// The claims search shows: retired ones and live current ones.
export function wikiClaims(facts: Fact[]) {
  const current = currentClaim(facts);
  return facts.filter((f) => !f.deleted && (f.state === 'retired' || ((f.state ?? 'live') === 'live' && current(f))));
}

// Current claims that a later decision (last `days` days) may change: the decision names the claim's page and shares at least two key words with the claim. Claims with a proposed replacement are left to Review. Newest decision first, one per claim.
export function driftFacts(facts: Fact[], pages: Page[], meetings: Meeting[], now = Date.now(), days = 90) {
  const cutoff = now - days * 86_400_000;
  const decisions = decisionLog(meetings)
    .filter((d) => d.at > cutoff && d.at <= now)
    .map((d) => ({ d, key: decisionKey(d.text, d.meeting.title) }));
  const pageWords = new Map(live(pages).map((p) => [`${p.profile}:${p.id}`, titleWords(p.title ?? '')]));
  const current = currentClaim(facts);
  const pending = new Set(
    proposals(facts)
      .filter((f) => f.replaces)
      .map((f) => `${f.profile}:${f.replaces}`),
  );
  const out: { fact: Fact; decision: Decision }[] = [];
  for (const f of live(facts)) {
    if (!current(f) || !f.page_id || pending.has(`${f.profile}:${f.id}`)) continue;
    const title = pageWords.get(`${f.profile}:${f.page_id}`);
    if (!title?.length) continue;
    const words = keyWords(f.text ?? '');
    const hit = decisions.find(
      ({ d, key }) => d.meeting.profile === f.profile && d.at > factTime(f) && mayChange(key, words, title),
    );
    if (hit) out.push({ fact: f, decision: hit.d });
  }
  return out.sort((a, b) => b.decision.at - a.decision.at);
}

// Current claims on a page that are old by `at` and which no recent meeting about the page's title touches; oldest first.
export function staleFacts(facts: Fact[], pages: Page[], meetings: Meeting[], now = Date.now()) {
  const cutoff = now - RETIRE_AFTER;
  const current = currentClaim(facts);
  const title = new Map(live(pages).map((p) => [`${p.profile}:${p.id}`, p.title]));
  const recent = live(meetings).filter((m) => (m.starts_at ?? 0) > cutoff);
  const touched = new Map<string, boolean>();
  const mentioned = (key: string) => {
    let v = touched.get(key);
    if (v === undefined) {
      const hit = rowMatcher<Meeting>(queryWords(title.get(key) ?? ''), 'stale', (m) => [
        m.title,
        m.summary,
        m.decisions,
      ]);
      touched.set(key, (v = recent.some(hit)));
    }
    return v;
  };
  return live(facts)
    .filter(
      (f) =>
        f.page_id &&
        title.has(`${f.profile}:${f.page_id}`) &&
        current(f) &&
        isOld(f, now) &&
        !mentioned(`${f.profile}:${f.page_id}`),
    )
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

export const proposals = (facts: Fact[]) =>
  facts.filter((f) => !f.deleted && f.state === 'proposed').sort((a, b) => (b.at ?? 0) - (a.at ?? 0));

export const REJECT_REASONS = ['Too narrow', 'Wrong', 'Already known', 'Not useful'];

type ReviewFilter = { key: string; label: string; count: number };
type ReviewSection = { key: string; title: string; claims: Fact[] };

// The Review claims list, checked by shared/fixtures/review-batch.json: the chips (All, one per source label, Memory, New pages; none at 0),
// the filter in use (All when the asked one has no rows), and the shown claims by page, newest first, Memory last.
export function reviewList(pages: Page[], facts: Fact[], filter: string) {
  const list = proposals(facts);
  const alive = new Map(pages.filter((p) => !p.deleted).map((p) => [rowKey(p), p]));
  const pageOf = (f: Fact) => (f.page_id ? alive.get(`${f.profile}:${f.page_id}`) : undefined);
  const sourceKey = (f: Fact) => {
    const s = proposalSource(f);
    return s && `source:${s.label}`;
  };
  const isMemory = (f: Fact) => !pageOf(f);
  const isNew = (f: Fact) => pageOf(f)?.state === 'proposed';
  const filters: ReviewFilter[] = [{ key: 'all', label: 'All', count: list.length }];
  for (const f of list) {
    const key = sourceKey(f);
    if (!key) continue;
    const c = filters.find((x) => x.key === key);
    if (c) c.count++;
    else filters.push({ key, label: proposalSource(f)!.label, count: 1 });
  }
  filters.push(
    { key: 'memory', label: 'Memory', count: list.filter(isMemory).length },
    { key: 'new', label: 'New pages', count: list.filter(isNew).length },
  );
  const chips = filters.filter((c) => c.key === 'all' || c.count > 0);
  const shown = chips.some((c) => c.key === filter) ? filter : 'all';
  const match = (f: Fact) =>
    shown === 'all' || (shown === 'memory' ? isMemory(f) : shown === 'new' ? isNew(f) : sourceKey(f) === shown);
  const sections = new Map<string, ReviewSection>();
  for (const f of list.filter(match)) {
    const page = pageOf(f);
    const key = page ? rowKey(page) : 'memory';
    const s = sections.get(key);
    if (s) s.claims.push(f);
    else
      sections.set(key, {
        key,
        title: page ? `${pageTitle(page)}${page.state === 'proposed' ? ' (new page)' : ''}` : 'Memory',
        claims: [f],
      });
  }
  return {
    filters: chips,
    filter: shown,
    sections: [...sections.values()].sort((a, b) => Number(a.key === 'memory') - Number(b.key === 'memory')),
  };
}

// How many claims wait for a decision, so the badge says 75 for 75 claims and not 3 for 3 pages.
export const reviewCount = (_pages: Page[], facts: Fact[]) => proposals(facts).length;

export const chatOf = (f: Fact) => /^(?:claude|openrouter|codex):(.+)$/.exec(f.added_by ?? '')?.[1] ?? null;

// The live claim a proposal replaces: the named claim, or the claim that has since superseded it.
export function replacedClaim(fact: Fact, facts: Fact[]) {
  const id = fact.replaces && replaceTarget(facts, fact.replaces, fact.profile);
  return id ? facts.find((f) => f.id === id && f.profile === fact.profile) : undefined;
}

// A decided claim records when and, for a rejection, why; Undo clears both.
const UNDECIDED = { state: 'proposed', decided_at: null, reject_reason: null };
const decided = (state: string, at: number, reason: string | null = null) => ({
  state,
  decided_at: at,
  reject_reason: reason,
});

// Approving sets the claim live, its proposed page live, and supersedes the claim it replaces.
export function approveChanges(fact: Fact, pages: Page[], facts: Fact[], at = Date.now()) {
  const page = pages.find((p) => p.id === fact.page_id && p.profile === fact.profile && p.state === 'proposed');
  const old = replacedClaim(fact, facts);
  return [
    { table: 'facts' as const, row: fact, patch: decided('live', at), undo: UNDECIDED },
    ...(page ? [{ table: 'pages' as const, row: page, patch: { state: 'live' }, undo: { state: 'proposed' } }] : []),
    ...(old
      ? [{ table: 'facts' as const, row: old, patch: { superseded_by: fact.id }, undo: { superseded_by: null } }]
      : []),
  ];
}

// For each proposed claim with no replaces, the current live claim of its profile that it repeats, keyed by profile and id.
export function similarLive(list: Fact[], facts: Fact[]) {
  const current = currentClaim(facts);
  const claims = live(facts)
    .filter(current)
    .map((c) => ({ text: c.text ?? '', fact: c }));
  const out = new Map<string, Fact>();
  for (const f of list) {
    const match = f.replaces
      ? undefined
      : similarClaim(
          f.text ?? '',
          claims.filter((c) => c.fact.profile === f.profile),
        )?.fact;
    if (match) out.set(rowKey(f), match);
  }
  return out;
}

// Approving several claims at once sets their proposed pages live once. Each approval sees the claims the ones before it changed.
export function approveAllChanges(list: Fact[], pages: Page[], facts: Fact[], at = Date.now()) {
  const seen = new Set<string>();
  const out: ReturnType<typeof approveChanges> = [];
  let now = facts;
  for (const f of list) {
    const changes = approveChanges(f, pages, now, at);
    for (const c of changes) {
      const k = `${c.row.profile}:${c.row.id}`;
      if (c.table === 'pages') {
        if (seen.has(k)) continue;
        seen.add(k);
      }
      out.push(c);
    }
    now = now.map((r) => {
      const c = changes.find((x) => x.table === 'facts' && x.row.id === r.id && x.row.profile === r.profile);
      return c ? { ...r, ...c.patch } : r;
    });
  }
  return out;
}

// Rejecting sets the claims rejected with the reason, and every proposed page whose proposals are all in the list.
export function rejectChanges(
  list: Fact[],
  pages: Page[],
  facts: Fact[],
  reason: string | null = null,
  at = Date.now(),
) {
  const keys = new Set(list.map(rowKey));
  const left = new Set(
    proposals(facts)
      .filter((f) => !keys.has(rowKey(f)))
      .map((f) => `${f.profile}:${f.page_id}`),
  );
  const hit = new Set(list.map((f) => `${f.profile}:${f.page_id}`));
  const gone = pages.filter((p) => !p.deleted && p.state === 'proposed' && hit.has(rowKey(p)) && !left.has(rowKey(p)));
  return [
    ...list.map((f) => ({ table: 'facts' as const, row: f, patch: decided('rejected', at, reason), undo: UNDECIDED })),
    ...gone.map((p) => ({
      table: 'pages' as const,
      row: p,
      patch: { state: 'rejected' },
      undo: { state: 'proposed' },
    })),
  ];
}

export type Decision = { meeting: Meeting; text: string; at: number };

const decisionLogs = new WeakMap<Meeting[], Decision[]>();

// Every decision line from the meetings, newest meeting first, computed once per meetings array.
export const decisionLog = (meetings: Meeting[]): Decision[] => {
  let log = decisionLogs.get(meetings);
  if (!log) {
    log = live(meetings)
      .flatMap((meeting) =>
        listOf(meeting.decisions)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((text) => ({ meeting, text, at: meeting.starts_at ?? meeting.updated_at })),
      )
      .sort((a, b) => b.at - a.at);
    decisionLogs.set(meetings, log);
  }
  return log;
};

// Current claims whose text names the person.
export const claimsMentioning = (facts: Fact[], person: string) => {
  const name = person.trim().toLowerCase();
  if (!name) return [];
  return live(facts)
    .filter((f) => !f.superseded_by && f.text?.toLowerCase().includes(name))
    .sort((a, b) => factTime(b) - factTime(a));
};
