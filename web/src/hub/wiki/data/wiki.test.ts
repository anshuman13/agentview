import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import type { ItemRow } from '../../data/sync';
import { dayLabel, dayStart } from '../../data/dates';
import { givenPreferences } from '../../../../../shared/workspace/preferences';
import { clock } from '../../../../../shared/util';
import {
  archivedPages,
  ungivenPreferences,
  decisionLog,
  approveAllChanges,
  approveChanges,
  similarLive,
  claimsMentioning,
  driftFacts,
  olderClaims,
  staleClaims,
  RETIRE_AFTER,
  pageClaims,
  pageStats,
  needsReview,
  newFact,
  proposedPageIds,
  reviewCount,
  searchWiki,
  staleFacts,
  wikiCardSearch,
  type Fact,
  type Meeting,
  type Page,
} from './wiki';
import {
  briefFor,
  decisionsWith,
  commitmentsOf,
  priorWith,
  seriesOf,
  seriesMeetings,
  seriesRepeats,
  seriesTitle,
  joinMinutes,
  meetingBadge,
  meetingMeta,
  openQuestions,
  searchMeetings,
  topicTimeline,
  trackedTopics,
} from '../../meetings/data/meetings';

const common = (id: string) => ({
  id,
  profile: 'work' as const,
  version: 0,
  updated_at: 0,
  deleted: 0,
  field_times: '{}',
  dirty: 0,
});
const page = (id: string, title: string): Page => ({
  ...common(id),
  title,
  section: 'Pages',
  summary: null,
  sort: 0,
  state: null,
});
const fact = (id: string, pageId: string, heading: string, text: string, extra: Partial<Fact> = {}): Fact => ({
  ...common(id),
  text,
  item_id: null,
  superseded_by: null,
  page_id: pageId,
  heading,
  sources: null,
  at: 0,
  contested: null,
  state: null,
  replaces: null,
  added_by: null,
  used_count: null,
  used_at: null,
  why: null,
  decided_at: null,
  reject_reason: null,
  ...extra,
});

const pages = [page('p1', 'First'), page('p2', 'Second')];
const facts = [
  fact('a', 'p1', 'One', 'Alpha claim'),
  fact('b', 'p1', 'Two', 'Beta claim', { sources: JSON.stringify([{ kind: 'linear', label: 'X-1' }]) }),
  fact('b0', 'p1', 'Two', 'Old beta claim', { superseded_by: 'b' }),
  fact('c', 'p1', 'One', 'Gamma claim', { contested: JSON.stringify({ by: 'you', at: 1, note: 'wrong' }) }),
  fact('d', 'p2', 'One', 'Delta claim', { sources: JSON.stringify([{ kind: 'linear', label: 'X-1' }]) }),
  fact('e', 'p1', 'One', 'Epsilon proposal', { state: 'proposed' }),
  fact('f', 'p1', 'One', 'Zeta rejected', { state: 'rejected' }),
];

describe('wiki', () => {
  it('lists retired pages that are not deleted, newest first', () => {
    const p = (id: string, extra: Partial<Page>): Page => ({ ...page(id, id), ...extra });
    const rows = [
      p('a', { state: 'retired', updated_at: 1 }),
      p('b', { state: 'retired', updated_at: 3 }),
      p('c', { state: 'retired', deleted: 1 }),
      p('d', {}),
      p('e', { state: 'proposed' }),
    ];
    expect(archivedPages(rows).map((r) => r.id)).toEqual(['b', 'a']);
  });

  it('flags a page that has a proposed claim or is itself proposed', () => {
    const proposed = proposedPageIds([...facts, fact('g', 'p2', 'One', 'Gone', { state: 'proposed', deleted: 1 })]);
    expect(needsReview(pages[0], proposed)).toBe(true);
    expect(needsReview(pages[1], proposed)).toBe(false);
    expect(needsReview({ ...pages[1], state: 'proposed' }, proposed)).toBe(true);
  });

  it('proposes a claim on the page in the given profile, or on Memory with no page', () => {
    const f = newFact('Beta ships Friday', 'p1', 'personal', 5);
    expect(f).toMatchObject({
      text: 'Beta ships Friday',
      page_id: 'p1',
      profile: 'personal',
      state: 'proposed',
      added_by: 'you',
      at: 5,
      sources: null,
      dirty: 1,
    });
    expect(newFact('Loose', null, 'work', 5).page_id).toBeNull();
    expect(pageClaims([f], 'p1')[0].claims[0].fact.state).toBe('proposed');
  });

  it('groups current claims by heading and keeps the ones they replaced', () => {
    const groups = pageClaims(facts, 'p1');
    expect(groups.map((g) => g.heading)).toEqual(['One', 'Two']);
    expect(groups[1].claims[0].old.map((f) => f.id)).toEqual(['b0']);
    expect(groups.flatMap((g) => g.claims).some((c) => c.fact.superseded_by)).toBe(false);
  });

  it('collects a whole superseded chain and keeps claims whose replacement is not live', () => {
    const chain = [
      fact('n', 'p1', 'One', 'Newest'),
      fact('m', 'p1', 'One', 'Middle', { superseded_by: 'n', at: 2 }),
      fact('o', 'p1', 'One', 'Oldest', { superseded_by: 'm', at: 1 }),
      fact('k', 'p1', 'One', 'Kept', { superseded_by: 'r' }),
      fact('r', 'p1', 'One', 'Rejected', { state: 'rejected' }),
    ];
    const claims = pageClaims(chain, 'p1')[0].claims;
    expect(claims.map((c) => [c.fact.id, c.old.map((f) => f.id)])).toEqual([
      ['n', ['m', 'o']],
      ['k', []],
    ]);
    expect(pageStats(chain, 'p1').claims).toBe(2);
    const proposed = fact('x', 'p1', 'One', 'New', { state: 'proposed', replaces: 'k' });
    expect(approveChanges(proposed, [], chain).map((c) => c.row.id)).toEqual(['x', 'k']);
  });

  it('approving two proposals that replace one claim chains them, one at a time or together', () => {
    const x = fact('x', 'p1', 'One', 'Old');
    const a = fact('a', 'p1', 'One', 'First', { state: 'proposed', replaces: 'x' });
    const b = fact('b', 'p1', 'One', 'Second', { state: 'proposed', replaces: 'x' });
    const supersedes = (changes: ReturnType<typeof approveChanges>) =>
      changes
        .filter((c) => 'superseded_by' in c.patch)
        .map((c) => [c.row.id, (c.patch as { superseded_by?: string }).superseded_by]);
    expect(supersedes(approveAllChanges([a, b], [], [x, a, b]))).toEqual([
      ['x', 'a'],
      ['a', 'b'],
    ]);
    const afterA = [{ ...x, superseded_by: 'a' }, { ...a, state: 'live' }, b];
    expect(supersedes(approveChanges(b, [], afterA))).toEqual([['a', 'b']]);
  });

  it('picks the current live claim a proposal repeats, in its own profile', () => {
    const base = [
      fact('l1', 'p1', 'One', 'Deploys go out on Tuesday mornings'),
      fact('l2', 'p1', 'One', 'Deploys go out on Tuesday mornings', { profile: 'personal' }),
      fact('l3', 'p1', 'One', 'Deploys go out on Tuesday mornings', { superseded_by: 'l4' }),
      fact('l4', 'p1', 'One', 'Standups happen daily'),
    ];
    const near = fact('n1', 'p1', 'One', 'Deploys go out on Tuesday mornings now', { state: 'proposed' });
    const all = [...base, near];
    expect([...similarLive([near], all)].map(([k, v]) => [k, v.id])).toEqual([['work:n1', 'l1']]);
    expect(similarLive([{ ...near, replaces: 'l1' }], all).size).toBe(0);
    expect(similarLive([fact('n2', 'p1', 'One', 'Unrelated lunch order', { state: 'proposed' })], all).size).toBe(0);
  });

  it('marks the Memory claims chats do not get', () => {
    const now = 1_000_000_000_000;
    const memory = (id: string, extra: Partial<Fact> = {}) =>
      fact(id, null as never, '', id, { state: 'live', at: now - Number(id.slice(1)) * 1000, ...extra });
    const list = [
      ...Array.from({ length: 16 }, (_, i) => memory(`m${i}`)),
      memory('m17', { profile: 'personal' }),
      memory('m18', { contested: JSON.stringify({ by: 'you', at: 1, note: 'no' }) }),
      memory('m19', { at: now - 100 * 86_400_000 }),
      memory('m20', { superseded_by: 'm0' }),
      fact('pg', 'p1', 'One', 'On a page'),
    ];
    expect([...ungivenPreferences(list, now)]).toEqual(['work:m15']);
  });

  it('gives the shared preference cases', () => {
    const cases = JSON.parse(
      readFileSync(new URL('../../../../../shared/fixtures/preferences.json', import.meta.url), 'utf8'),
    ) as { name: string; profile: string; now: number; facts: Fact[]; expected: string[] }[];
    for (const c of cases)
      expect(
        givenPreferences(c.facts, c.profile, c.now).map((f) => f.id),
        c.name,
      ).toEqual(c.expected);
  });

  it('shows proposed claims on their page, and leaves rejected ones and search out', () => {
    expect(
      pageClaims(facts, 'p1')
        .flatMap((g) => g.claims.map((c) => c.fact.id))
        .sort(),
    ).toEqual(['a', 'b', 'c', 'e']);
    expect(pageStats(facts, 'p1').claims).toBe(3);
    expect(searchWiki(pages, facts, 'epsilon').claims).toEqual([]);
    expect(searchWiki(pages, facts, 'zeta').claims).toEqual([]);
  });

  it('returns every live claim, retired ones too, and needs every word', () => {
    const many = Array.from({ length: 60 }, (_, i) => fact(`m${i}`, 'p1', 'One', `alpha ${i}`));
    expect(searchWiki(pages, many, 'alpha').claims).toHaveLength(60);
    const mixed = [
      fact('r1', 'p1', 'One', 'Omega retired', { state: 'retired' }),
      fact('s0', 'p1', 'One', 'Omega old', { superseded_by: 's1' }),
      fact('s1', 'p1', 'One', 'Omega new'),
    ];
    expect(
      searchWiki(pages, mixed, 'omega')
        .claims.map((f) => f.id)
        .sort(),
    ).toEqual(['r1', 's1']);
    expect(searchWiki(pages, mixed, 'omega retired').claims.map((f) => f.id)).toEqual(['r1']);
  });

  it('ranks title hits above newer summary-only hits and marks the plain words', () => {
    const rows = [
      { ...page('s', 'Payments'), summary: 'The rollout plan for cards', updated_at: 9 },
      { ...page('t', 'Rollout'), summary: 'Steps', updated_at: 1 },
    ];
    const claims = [
      fact('n', 'p1', 'One', 'Cards ship', { sources: JSON.stringify([{ kind: 'linear', label: 'rollout' }]), at: 9 }),
      fact('o', 'p1', 'One', 'The rollout is done', { at: 1 }),
    ];
    const r = searchWiki(rows, claims, 'rollout');
    expect(r.pages.map((p) => p.id)).toEqual(['t', 's']);
    expect(r.claims.map((f) => f.id)).toEqual(['o', 'n']);
    expect(wikiCardSearch(rows[1], 'rollout')).toEqual({
      titleHits: [0, 1, 2, 3, 4, 5, 6],
      summary: 'Steps',
      summaryHits: [],
    });
    const s = wikiCardSearch(rows[0], 'rollout');
    expect(s.titleHits).toEqual([]);
    expect([...s.summary].filter((_, i) => s.summaryHits.includes(i)).join('')).toBe('rollout');
  });

  it('counts every proposed claim', () => {
    const more = [
      ...facts,
      fact('g', 'p1', 'Two', 'Eta proposal', { state: 'proposed' }),
      fact('h', null as unknown as string, 'One', 'Memory proposal', { state: 'proposed' }),
    ];
    expect(reviewCount(pages, more)).toBe(3);
    expect(reviewCount(pages, [...more, fact('i', 'p1', 'One', 'Update', { state: 'proposed', replaces: 'a' })])).toBe(
      4,
    );
  });

  it('sorts claims newest first and moves retired and aged ones to Older', () => {
    const now = 10 * RETIRE_AFTER;
    const dated = [
      fact('x1', 'p1', 'One', 'Early', { at: now - 1000 }),
      fact('x2', 'p1', 'One', 'Late', { at: now - 10 }),
      fact('x3', 'p1', 'Two', 'Latest', { at: now - 1 }),
      fact('x4', 'p1', 'One', 'Ancient', { at: now - RETIRE_AFTER - 1 }),
      fact('x5', 'p1', 'One', 'Retired by hand', { at: now - 5, state: 'retired' }),
    ];
    const groups = pageClaims(dated, 'p1', now);
    expect(groups.map((g) => g.claims.map((c) => c.fact.id))).toEqual([['x3'], ['x2', 'x1']]);
    expect(olderClaims(dated, 'p1', now).map((f) => f.id)).toEqual(['x5', 'x4']);
  });

  it('lists only live aged claims to confirm, and a confirmed one leaves Older', () => {
    const now = 10 * RETIRE_AFTER;
    const old = now - RETIRE_AFTER - 1;
    const dated = [
      fact('s1', 'p1', 'One', 'Aged', { at: old }),
      fact('s2', 'p1', 'One', 'Retired', { at: old, state: 'retired' }),
      fact('s3', 'p1', 'One', 'Proposed', { at: old, state: 'proposed' }),
      fact('s4', 'p1', 'One', 'No date', { at: 0 }),
      fact('s5', 'p1', 'One', 'Recent', { at: now - 10 }),
      fact('s6', 'p1', 'One', 'No date', { at: null as unknown as number }),
      fact('s7', 'p1', 'One', 'Replaced', { at: old, superseded_by: 's1' }),
    ];
    expect(staleClaims(dated, 'p1', now).map((f) => f.id)).toEqual(['s1']);
    const confirmed = dated.map((f) => (f.id === 's1' ? { ...f, at: now } : f));
    expect(staleClaims(confirmed, 'p1', now)).toEqual([]);
    expect(olderClaims(confirmed, 'p1', now).map((f) => f.id)).toEqual(['s2']);
    const stale = (rows: Fact[]) => staleFacts(rows, pages, [], now).map((f) => f.id);
    expect(stale(dated)).toContain('s1');
    expect(stale(confirmed)).not.toContain('s1');
  });

  it('matches every word in pages and current claims', () => {
    expect(searchWiki(pages, facts, 'beta claim').claims.map((f) => f.id)).toEqual(['b']);
    expect(searchWiki(pages, facts, 'second').pages.map((p) => p.id)).toEqual(['p2']);
    expect(searchWiki(pages, facts, 'x-1').claims).toHaveLength(2);
    expect(searchWiki(pages, facts, '  ')).toEqual({ pages: [], claims: [] });
  });
});

describe('meetings', () => {
  const now = new Date(2026, 9, 25, 12).getTime();
  const at = (days: number, hour: number) => new Date(2026, 9, 25 + days, hour).getTime();
  const meeting = (id: string, starts_at: number): Meeting => ({
    ...common(id),
    title: id,
    starts_at,
    ends_at: null,
    people: null,
    calendar_url: null,
    recorded_ms: null,
    notes: null,
    summary: null,
    decisions: null,
    transcript: null,
    tries: null,
    room: null,
    room_me: null,
    organizer_me: null,
    others: null,
    links: null,
  });

  it('searches decisions and transcript hits as well as titles', () => {
    const a = { ...meeting('Planning', at(0, 9)), decisions: 'Ship the Pricing page' };
    const b = { ...meeting('Sync', at(0, 10)), transcript: 'done' };
    const c = meeting('Other', at(0, 11));
    const said = new Map([['work:Sync', '...pricing and budget...']]);
    expect(searchMeetings([a, b, c], 'pricing', said).map((m) => m.id)).toEqual(['Planning', 'Sync']);
    expect(searchMeetings([a, b, c], 'pricing').map((m) => m.id)).toEqual(['Planning']);
    expect(searchMeetings([a, b, c], 'done')).toEqual([]);
    expect(searchMeetings([a, b, c], '  ', said)).toHaveLength(3);
  });

  it('honours @person in the Meetings page search', () => {
    const a = { ...meeting('Budget review', at(-1, 9)), people: 'Mira Holm, Ola' };
    const b = { ...meeting('Mira 1:1', at(-2, 9)), people: 'Ola' };
    const c = { ...meeting('Sync', at(-3, 9)), people: 'Ola' };
    const d = { ...meeting('Standup', at(-4, 9)), people: 'Mira Holm' };
    const said = new Map([
      ['work:Sync', '...budget...'],
      ['work:Standup', '...budget...'],
    ]);
    expect(searchMeetings([a, b, c, d], '@mira', said, now).map((m) => m.id)).toEqual(['Budget review', 'Standup']);
    expect(searchMeetings([a, b, c, d], '@mira budget', said, now).map((m) => m.id)).toEqual([
      'Budget review',
      'Standup',
    ]);
    expect(searchMeetings([a, b, c, d], 'budget', said, now).map((m) => m.id)).toEqual([
      'Budget review',
      'Sync',
      'Standup',
    ]);
  });

  it('lists the tracked topics a meeting mentions', () => {
    const m = {
      ...meeting('Sync', at(0, 10)),
      summary: 'Agreed the Q4 Budget',
      notes: 'hiring plan',
      transcript: 'done',
    };
    expect(trackedTopics(m, ['budget', 'hiring', 'launch', 'q4 budget', 'done', ' '])).toEqual([
      'budget',
      'hiring',
      'q4 budget',
    ]);
    expect(trackedTopics(m, [])).toEqual([]);
  });

  it('counts whole minutes in the 10 minute join window', () => {
    const t = at(0, 9);
    const left = (ms: number) => joinMinutes(meeting('cal:x', t), t - ms);
    expect(left(600000)).toBe(10);
    expect(left(600001)).toBeNull();
    expect(left(540001)).toBe(10);
    expect(left(540000)).toBe(9);
    expect(left(1)).toBe(1);
    expect(left(0)).toBeNull();
    expect(left(-60000)).toBeNull();
  });

  it('builds the row meta line and state badge', () => {
    const m = (patch: Partial<Meeting>) => ({ ...meeting('cal:x', at(0, 9)), ends_at: at(0, 10), ...patch });
    const time = `${clock(at(0, 9))} - ${clock(at(0, 10))}`;
    expect(meetingMeta(m({}), now)).toBe(time);
    expect(meetingMeta(m({ room: 'Room 4', people: 'Ada, Bo' }), now)).toBe(`${time} · Room 4 · 2 people`);
    expect(meetingMeta(m({ people: 'Ada' }), now)).toBe(`${time} · 1 person`);
    const next = m({ starts_at: at(1, 9), ends_at: at(1, 10) });
    expect(meetingMeta(next, now)).toContain(dayLabel(at(1, 9), true));
    expect(meetingMeta(next, now, true)).toBe(time);
    const past = m({ starts_at: at(-1, 9), ends_at: at(-1, 10) });
    expect(meetingMeta(past, now)).toBe(`${dayLabel(at(-1, 9), true)}, ${time}`);
    expect(meetingMeta(past, now, true)).toBe(time);
    expect(meetingMeta(m({ starts_at: dayStart(now), ends_at: at(0, 10) }), now)).toBe(
      `${clock(dayStart(now))} - ${clock(at(0, 10))}`,
    );
    expect(meetingBadge(m({ ends_at: at(0, 13) }), now)).toBe('Live');
    expect(meetingBadge(m({ recorded_ms: 60000 }), now)).toBeNull();
    expect(meetingBadge(m({}), now)).toBeNull();
    expect(meetingBadge(m({ starts_at: at(0, 13), ends_at: at(0, 14), recorded_ms: 1 }), now)).toBeNull();
  });
});

describe('people', () => {
  const meeting = (id: string, startsAt: number, people: string, others: unknown[] = []): Meeting => ({
    ...common(id),
    title: id,
    starts_at: startsAt,
    ends_at: null,
    people,
    calendar_url: null,
    recorded_ms: null,
    notes: null,
    summary: null,
    decisions: null,
    transcript: null,
    tries: null,
    room: null,
    room_me: null,
    organizer_me: null,
    others: JSON.stringify(others),
    links: null,
  });
  const ms = [
    meeting('old', 1, 'Ada Lovelace, Bob Ray', [
      { who: 'Ada Lovelace', what: 'Send the draft' },
      { who: 'Bob Ray', what: 'Book a room' },
    ]),
    meeting('new', 5, JSON.stringify(['ada lovelace']), [{ who: 'ada lovelace', what: 'Review the plan' }]),
    meeting('none', 9, 'Bob Ray'),
  ];

  it('lists only that person commitments', () => {
    expect(commitmentsOf(ms, 'Ada Lovelace').map((c) => [c.meeting.id, c.what])).toEqual([
      ['new', 'Review the plan'],
      ['old', 'Send the draft'],
    ]);
  });

  it('logs decision lines newest first and filters by person', () => {
    const withDecisions = [
      { ...ms[0], decisions: JSON.stringify(['Ship on Friday', ' ']) },
      { ...ms[1], decisions: JSON.stringify(['Drop the beta']) },
      { ...ms[2], decisions: JSON.stringify(['Hire one more']), deleted: 1 },
      ms[2],
    ];
    const log = decisionLog(withDecisions);
    expect(log.map((d) => d.text)).toEqual(['Drop the beta', 'Ship on Friday']);
    expect(decisionsWith(log, 'Bob Ray').map((d) => d.text)).toEqual(['Ship on Friday']);
    expect(decisionsWith(log, '')).toHaveLength(2);
    expect(decisionLog([])).toEqual([]);
  });

  it('finds live claims that name the person', () => {
    const fs = [
      fact('x', 'p1', 'H', 'Ada Lovelace owns it'),
      fact('y', 'p1', 'H', 'Nobody'),
      fact('z', 'p1', 'H', 'ada lovelace old', { superseded_by: 'x' }),
    ];
    expect(claimsMentioning(fs, 'Ada Lovelace').map((f) => f.id)).toEqual(['x']);
  });
});

describe('priorWith', () => {
  const mtg = (id: string, title: string, startsAt: number, extra: Partial<Meeting> = {}): Meeting => ({
    ...common(id),
    title,
    starts_at: startsAt,
    ends_at: null,
    people: null,
    calendar_url: null,
    recorded_ms: null,
    notes: null,
    summary: null,
    decisions: null,
    transcript: null,
    tries: null,
    room: null,
    room_me: null,
    organizer_me: null,
    others: null,
    links: null,
    ...extra,
  });
  const task = (id: string, meetingId: string, status: string): ItemRow => ({
    ...common(id),
    title: id,
    text: null,
    source: 'meeting',
    source_url: null,
    people: null,
    at: null,
    status,
    meeting_id: meetingId,
    rolls: null,
    rolled_from: null,
    rank: null,
  });
  const next = mtg('next', 'Planning', 1000, { people: JSON.stringify(['Ola', 'Kari']) });

  it('returns the last two earlier meetings sharing an attendee or title, newest first', () => {
    const meetings = [
      mtg('m1', 'Other', 100, { people: 'ola' }),
      mtg('m2', 'Planning', 200),
      mtg('m3', 'Sync', 300, { people: 'Kari, Per' }),
      mtg('m4', 'Unrelated', 400, { people: 'Per' }),
      mtg('later', 'Planning', 2000),
      next,
    ];
    expect(priorWith(next, meetings, []).map((p) => p.meeting.id)).toEqual(['m3', 'm2']);
  });

  it('skips deleted meetings and the meeting itself', () => {
    const meetings = [mtg('gone', 'Planning', 500, { deleted: 1 }), mtg('m1', 'Planning', 100), next];
    expect(priorWith(next, meetings, []).map((p) => p.meeting.id)).toEqual(['m1']);
  });

  it('ignores a shared attendee in a meeting of more than eight people', () => {
    const crowd = Array.from({ length: 11 }, (_, i) => `Guest ${i}`).concat('Ola');
    const meetings = [
      mtg('big', 'All hands', 100, { people: JSON.stringify(crowd) }),
      mtg('same', 'Planning', 50, { people: JSON.stringify(crowd) }),
      next,
    ];
    expect(priorWith(next, meetings, []).map((p) => p.meeting.id)).toEqual(['same']);
  });

  it('carries decisions and only open actions', () => {
    const m = mtg('m1', 'Planning', 100, { decisions: JSON.stringify(['Ship it', 'Cut scope']) });
    const items = [
      task('a', 'm1', 'open'),
      task('b', 'm1', 'done'),
      task('c', 'm1', 'suggested'),
      task('d', 'm1', 'open'),
      task('e', 'other', 'open'),
    ];
    const [p] = priorWith(next, [m, next], items);
    expect(p.decisions).toEqual(['Ship it', 'Cut scope']);
    expect(p.open.map((r) => r.id)).toEqual(['a', 'd']);
  });
});

describe('seriesOf', () => {
  const mtg = (id: string, title: string, startsAt: number, extra: Partial<Meeting> = {}): Meeting => ({
    ...common(id),
    title,
    starts_at: startsAt,
    ends_at: null,
    people: null,
    calendar_url: null,
    recorded_ms: null,
    notes: null,
    summary: null,
    decisions: null,
    transcript: null,
    tries: null,
    room: null,
    room_me: null,
    organizer_me: null,
    others: null,
    links: null,
    ...extra,
  });
  const ids = (m: Meeting, all: Meeting[]) => seriesOf([...all, m], m).map((x) => x.id);
  const four = 'Ola, Kari, Per, Eva';
  const cur = mtg('cur', 'Team stand-up #12', 1000, { people: four });

  it('matches titles with dates and numbers stripped, newest first, prior only', () => {
    const all = [
      mtg('a', 'Team Stand-up (Oct 22)', 100, { people: four }),
      mtg('b', 'team stand-up 2026-10-15', 300, { people: four }),
      mtg('c', 'Team stand-up Oct 8', 200, { people: four }),
      mtg('x', 'Retro', 400, { people: four }),
      mtg('later', 'Team stand-up #13', 2000, { people: four }),
      mtg('gone', 'Team stand-up', 500, { people: four, deleted: 1 }),
    ];
    expect(ids(cur, all)).toEqual(['b', 'c', 'a']);
  });

  it('needs half of the smaller guest list in common', () => {
    const all = [
      mtg('half', 'Team stand-up', 100, { people: 'ola, Kari' }),
      mtg('few', 'Team stand-up', 200, { people: 'Ola, Zed, Max' }),
      mtg('none', 'Team stand-up', 300),
    ];
    expect(ids(cur, all)).toEqual(['half']);
    expect(
      ids(mtg('bare', 'Weekly', 1000), [mtg('p', 'Weekly #3', 100), mtg('q', 'Weekly', 200, { people: 'Ola' })]),
    ).toEqual(['p']);
  });

  it('excludes the other profile', () => {
    expect(ids(cur, [mtg('w', 'Team stand-up', 100, { people: four, profile: 'personal' })])).toEqual([]);
  });

  it('lists live past members of one profile and title, newest first, merging disjoint guests', () => {
    const all = [
      mtg('a', '1:1 Oct 1', 100, { people: 'Ola' }),
      mtg('b', '1:1 Oct 8', 300, { people: 'Kari' }),
      mtg('c', '1:1', 200, { people: 'Ola' }),
      mtg('d', '1:1', 50, { people: 'Kari' }),
      mtg('future', '1:1', 900, { people: 'Ola' }),
      mtg('gone', '1:1', 250, { people: 'Ola', deleted: 1 }),
      mtg('p', '1:1', 150, { people: 'Ola', profile: 'personal' }),
      mtg('lone', 'Retro', 100, { people: 'Ola' }),
      mtg('other', '1:1 sync', 120, { people: 'Ola' }),
    ];
    expect(seriesMeetings(all, 'work', seriesTitle('1:1'), 500).map((x) => x.id)).toEqual(['b', 'c', 'a', 'd']);
  });
});

describe('briefFor', () => {
  const mtg = (people: string | null, title = 'Planning'): Meeting => ({
    ...common('next'),
    title,
    starts_at: 1000,
    ends_at: null,
    people,
    calendar_url: null,
    recorded_ms: null,
    notes: null,
    summary: null,
    decisions: null,
    transcript: null,
    tries: null,
    room: null,
    room_me: null,
    organizer_me: null,
    others: null,
    links: null,
  });
  const task = (id: string, title: string, extra: Partial<ItemRow> = {}): ItemRow => ({
    ...common(id),
    title,
    text: null,
    source: 'manual',
    source_url: null,
    people: null,
    at: null,
    status: 'open',
    meeting_id: null,
    rolls: null,
    rolled_from: null,
    rank: null,
    ...extra,
  });

  it('lists open tasks that mention an attendee', () => {
    const items = [
      task('a', 'Send Ola the budget'),
      task('b', 'Other', { people: 'Kari' }),
      task('c', 'Ask Ola', { status: 'done' }),
      task('d', 'Ola call', { deleted: 1 }),
      task('e', 'Nothing'),
    ];
    const { tasks } = briefFor(mtg('Ola, Kari'), items, []);
    expect(tasks.map((t) => [t.person, t.items.map((r) => r.id)])).toEqual([
      ['Ola', ['a']],
      ['Kari', ['b']],
    ]);
  });

  it('returns up to three current claims naming an attendee or matching the title', () => {
    const fs = [
      fact('1', 'p1', 'H', 'Ola owns billing', { at: 1 }),
      fact('2', 'p1', 'H', 'Planning happens monthly', { at: 2 }),
      fact('3', 'p1', 'H', 'Ola likes tea', { at: 3 }),
      fact('4', 'p1', 'H', 'Ola old', { at: 4, superseded_by: '3' }),
      fact('5', 'p1', 'H', 'Ola proposed', { state: 'proposed' }),
      fact('6', 'p1', 'H', 'Ola again', { at: 5 }),
      fact('7', 'p1', 'H', 'Unrelated'),
    ];
    expect(briefFor(mtg('Ola'), [], fs).claims.map((f) => f.id)).toEqual(['6', '3', '2']);
  });

  it('lists past topic matches newest first across kinds and counts those newer than since', () => {
    const m = {
      ...common('m'),
      title: 'Billing sync',
      starts_at: 20,
      summary: null,
      decisions: '["Drop billing retries"]',
    } as unknown as Meeting;
    const f = fact('f', 'p1', 'H', 'Billing runs monthly', { at: 30 });
    const next = { ...m, id: 'n', starts_at: 90 } as Meeting;
    const out = topicTimeline('billing', [m, next], [f, fact('g', 'p1', 'H', 'Other', { at: 40 })], 25, 20, 50);
    expect(out.entries.map((e) => e.kind)).toEqual(['claim', 'meeting', 'decision']);
    expect(out.fresh).toBe(1);
  });

  it('names a blank-titled meeting Untitled in the topic timeline', () => {
    const m = {
      ...common('m'),
      title: '  ',
      starts_at: 20,
      summary: 'Billing review',
      decisions: null,
    } as unknown as Meeting;
    expect(topicTimeline('billing', [m], [], 0, 20, 50).entries.map((e) => e.text)).toEqual(['Untitled']);
  });
});

describe('seriesRepeats', () => {
  it('lists decisions made again and questions asked again since the previous meeting', () => {
    const base = {
      title: 'Planning',
      ends_at: null,
      people: null,
      calendar_url: null,
      recorded_ms: null,
      transcript: null,
      tries: null,
      room: null,
      room_me: null,
      organizer_me: null,
      others: null,
      links: null,
      notes: null,
    };
    const prev: Meeting = {
      ...common('p'),
      ...base,
      starts_at: 10,
      decisions: '["Ship Friday","Hire one"]',
      summary: 'Who owns QA? Budget is fine.',
    };
    const m: Meeting = {
      ...common('m'),
      ...base,
      starts_at: 20,
      decisions: '["ship friday ","Cut scope"]',
      summary: 'Still: who owns QA? What about docs?',
    };
    expect(seriesRepeats(m, prev)).toEqual({ decisions: ['ship friday '], questions: ['Still: who owns QA?'] });
  });
});

describe('openQuestions', () => {
  it('pulls questions from sentences and from a Questions list, skipping other lines', () => {
    const m: Meeting = {
      ...common('q1'),
      title: 'Planning',
      starts_at: 10,
      ends_at: null,
      people: null,
      calendar_url: null,
      recorded_ms: null,
      decisions: null,
      transcript: null,
      tries: null,
      room: null,
      room_me: null,
      organizer_me: null,
      others: null,
      links: null,
      summary: 'Talked pricing. Who owns the rollout?\nAll agreed.',
      notes: '## Questions\n- Budget for Q3\n\n## Next\n- Ship it\nWhen is the review?',
    };
    expect(openQuestions([m], 50).map((q) => q.text)).toEqual([
      'Who owns the rollout?',
      'Budget for Q3',
      'When is the review?',
    ]);
  });

  it('keeps a Questions list to its own text and sentences whole', () => {
    const m = {
      ...common('q2'),
      title: 'x',
      starts_at: 10,
      summary: 'Did v1.2 ship?\n## Open questions\n- Ask Sam',
      notes: '- call Bob',
    } as unknown as Meeting;
    expect(openQuestions([m], 50).map((q) => q.text)).toEqual(['Did v1.2 ship?', 'Ask Sam']);
  });
});

describe('driftFacts', () => {
  it('flags a claim when a later decision names its page and shares key words', () => {
    const day = 86_400_000;
    const ps = [page('p1', 'Pricing'), page('p2', 'Hiring')];
    const fs = [
      fact('price', 'p1', 'One', 'Basic plan costs 10 euros monthly', { at: day }),
      fact('later', 'p1', 'Two', 'Annual plan costs 100 euros', { at: 50 * day }),
      fact('hire', 'p2', 'One', 'Hiring two engineers this quarter', { at: day }),
    ];
    const meeting = {
      ...common('m'),
      title: 'Pricing review',
      starts_at: 40 * day,
      summary: null,
      decisions: '["Basic plan now costs 12 euros","Hire engineers in Q3"]',
    } as unknown as Meeting;
    expect(driftFacts(fs, ps, [meeting], 60 * day).map((d) => [d.fact.id, d.decision.text])).toEqual([
      ['price', 'Basic plan now costs 12 euros'],
    ]);
    const proposed = fact('new', 'p1', 'One', 'Basic plan costs 12 euros monthly', {
      at: 40 * day,
      state: 'proposed',
      replaces: 'price',
    });
    expect(driftFacts([...fs, proposed], ps, [meeting], 60 * day)).toEqual([]);
  });

  it('runs the shared drift cases', () => {
    type Row = Record<string, unknown> & { agoDays: number };
    const c = JSON.parse(
      readFileSync(new URL('../../../../../shared/fixtures/drift-claims.json', import.meta.url), 'utf8'),
    ) as { now: number; pages: Row[]; meetings: (Row & { decisions: string[] })[]; facts: Row[]; expected: string[][] };
    const at = (r: Row) => c.now - r.agoDays * 86_400_000;
    const ps = c.pages.map((p) => page(p.id as string, p.title as string));
    const ms = c.meetings.map(
      (m) =>
        ({
          ...common(m.id as string),
          title: m.title,
          starts_at: at(m),
          summary: null,
          decisions: JSON.stringify(m.decisions),
        }) as unknown as Meeting,
    );
    const fs = c.facts.map(({ id, page_id, text, agoDays, ...extra }) =>
      fact(id as string, page_id as string, 'One', text as string, { ...extra, at: at({ agoDays }) }),
    );
    expect(driftFacts(fs, ps, ms, c.now).map((d) => [d.fact.id, d.decision.text])).toEqual(c.expected);
  });
});

describe('staleFacts', () => {
  it('lists old claims unless they are newer or a recent meeting mentions the page', () => {
    const day = 86_400_000;
    const now = 200 * day;
    const ps = [page('p1', 'Pricing'), page('p2', 'Hiring')];
    const fs = [
      fact('old', 'p1', 'One', 'Old', { at: day }),
      fact('new', 'p1', 'One', 'New', { at: 150 * day }),
      fact('hire', 'p2', 'One', 'Hire', { at: 2 * day }),
    ];
    const meeting = {
      ...common('m'),
      title: 'Hiring sync',
      starts_at: 190 * day,
      summary: null,
      decisions: null,
    } as unknown as Meeting;
    expect(staleFacts(fs, ps, [], now).map((f) => f.id)).toEqual(['old', 'hire']);
    expect(staleFacts(fs, ps, [meeting], now).map((f) => f.id)).toEqual(['old']);
  });

  it('judges age by `at` alone, as Older does', () => {
    const now = 200 * RETIRE_AFTER;
    const ps = [page('p1', 'Pricing')];
    const edited = { ...fact('edited', 'p1', 'One', 'Edited', { at: now - RETIRE_AFTER - 1 }), updated_at: now };
    expect(staleFacts([edited], ps, [], now).map((f) => f.id)).toEqual(['edited']);
    expect(olderClaims([edited], 'p1', now).map((f) => f.id)).toEqual(['edited']);
  });
});
