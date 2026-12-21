import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import { givenPreferences } from '../../../../../shared/workspace/preferences';
import {
  approveAllChanges,
  approveChanges,
  similarLive,
  driftFacts,
  olderClaims,
  staleClaims,
  RETIRE_AFTER,
  pageClaims,
  pageStats,
  searchWiki,
  staleFacts,
  type Fact,
  type Meeting,
  type Page,
} from './wiki';
import { priorWith, seriesOf, seriesRepeats } from '../../meetings/data/meetings';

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

describe('wiki', () => {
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

  it('ignores a shared attendee in a meeting of more than eight people', () => {
    const crowd = Array.from({ length: 11 }, (_, i) => `Guest ${i}`).concat('Ola');
    const meetings = [
      mtg('big', 'All hands', 100, { people: JSON.stringify(crowd) }),
      mtg('same', 'Planning', 50, { people: JSON.stringify(crowd) }),
      next,
    ];
    expect(priorWith(next, meetings, []).map((p) => p.meeting.id)).toEqual(['same']);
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
});
