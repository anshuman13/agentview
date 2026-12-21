import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { GROUP_CAP, relatedToTask, searchAll } from './search';
import type { ItemRow } from '../../data/sync';
import type { Fact, Job, Meeting, Page } from '../../wiki/data/wiki';

const common = (id: string) => ({
  id,
  profile: 'work' as const,
  version: 0,
  updated_at: 0,
  deleted: 0,
  field_times: '{}',
  dirty: 0,
});
const item = (id: string, title: string, extra: Partial<ItemRow> = {}): ItemRow => ({
  ...common(id),
  title,
  text: null,
  source: null,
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
const meeting = (id: string, title: string, extra: Partial<Meeting> = {}): Meeting => ({
  ...common(id),
  title,
  starts_at: 1,
  ends_at: 2,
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
const page = (id: string, title: string): Page => ({
  ...common(id),
  title,
  section: 'Pages',
  summary: null,
  sort: 0,
  state: null,
});
const fact = (id: string, pageId: string | null, text: string, extra: Partial<Fact> = {}): Fact => ({
  ...common(id),
  text,
  item_id: null,
  superseded_by: null,
  page_id: pageId,
  heading: 'One',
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
const job = (id: string, name: string, prompt: string): Job => ({
  ...common(id),
  name,
  schedule: 'hourly',
  prompt,
  enabled: 1,
  next_run_at: null,
  tools: null,
  repo: null,
  quiet: null,
  account: null,
  provider: null,
});

const data = {
  items: [
    item('i1', 'Send budget'),
    item('i2', 'Budget gone', { status: 'dismissed' }),
    item('i4', 'Budget point', { status: 'point' }),
    item('i3', 'Other'),
  ],
  meetings: [meeting('m1', 'Planning', { summary: 'We agreed the budget is fixed' })],
  facts: [fact('f1', 'p1', 'Budget owner is Sam'), fact('f2', 'p1', 'Budget old', { superseded_by: 'f1' })],
  pages: [page('p1', 'Budget page')],
  jobs: [job('j1', 'Digest', 'Summarise the budget')],
};

describe('search', () => {
  it('groups hits and skips dismissed, points, superseded and empty queries', () => {
    const r = searchAll(data, 'budget');
    expect(r.tasks.hits.map((h) => h.id)).toEqual(['i1']);
    expect(r.meetings.hits.map((h) => h.id)).toEqual(['m1']);
    expect(r.wiki.hits.map((h) => h.id)).toEqual(['p1', 'f1']);
    expect(r.jobs.hits.map((h) => h.id)).toEqual(['j1']);
    expect(r.total).toBe(5);
    expect(searchAll(data, '  ').total).toBe(0);
  });

  it('lists only wiki and job hits naming every @person', () => {
    const facts = [fact('k', 'p1', 'Kari ships quokka'), fact('q', 'p1', 'Quokka is late')];
    const pages = [page('p1', 'Quokka plan'), page('p2', 'Kari notes')];
    const jobs = [job('jk', 'Quokka digest', 'Send to Kari'), job('jq', 'Quokka sync', 'Ping Ola')];
    const r = searchAll({ ...data, facts, pages, jobs }, '@kari quokka');
    expect(r.wiki.hits.map((h) => h.id)).toEqual(['k']);
    expect(r.jobs.hits.map((h) => h.id)).toEqual(['jk']);
    const alone = searchAll({ ...data, facts, pages, jobs }, '@Kari');
    expect(alone.wiki.hits.map((h) => h.id)).toEqual(['p2', 'k']);
    expect(alone.jobs.hits.map((h) => h.id)).toEqual(['jk']);
  });

  it('caps a group and reports its total', () => {
    const items = Array.from({ length: 12 }, (_, i) => item(`n${i}`, 'Budget note'));
    const r = searchAll({ ...data, items }, 'budget');
    expect(GROUP_CAP).toBe(5);
    expect(r.tasks.hits).toHaveLength(5);
    expect(r.tasks.total).toBe(12);
  });

  it('caps wiki claims at 30 and returns them all when expanded', () => {
    const facts = Array.from({ length: 60 }, (_, i) => fact(`w${i}`, 'p1', `Budget claim ${i}`));
    const d = { ...data, facts, pages: [] };
    const r = searchAll(d, 'budget');
    expect(r.wiki.total).toBe(30);
    expect(r.wiki.hits).toHaveLength(GROUP_CAP);
    expect(searchAll(d, 'budget', { wiki: 50 }).wiki.hits).toHaveLength(30);
  });

  it('matches shared/fixtures/related-to-task.json', () => {
    type Case = {
      name: string;
      now: number;
      task: Pick<ItemRow, 'id' | 'profile' | 'title' | 'text' | 'people'>;
      meetings: (Partial<Meeting> & { id: string; title: string })[];
      items: (Partial<ItemRow> & { id: string; title: string })[];
      expected: string[];
    };
    for (const c of JSON.parse(
      readFileSync(new URL('../../../../../shared/fixtures/related-to-task.json', import.meta.url), 'utf8'),
    ) as Case[]) {
      const data = {
        meetings: c.meetings.map((m) => meeting(m.id, m.title, m)),
        items: c.items.map((r) => item(r.id, r.title, r)),
      };
      expect(
        relatedToTask(data, c.task, c.now).map((h) => h.id),
        c.name,
      ).toEqual(c.expected);
    }
  });
  it('filter tokens narrow tasks and the other groups match plain words only', () => {
    const items = [
      { ...data.items[0], id: 'x', title: 'Budget', status: 'done' },
      { ...data.items[0], id: 'y', title: 'Budget', status: 'open' },
    ];
    const r = searchAll({ ...data, items }, 'is:done budget');
    expect(r.tasks.hits.map((h) => h.id)).toEqual(['x']);
    expect(r.total).toBe(r.tasks.total + r.meetings.total + r.wiki.total + r.jobs.total);
    const only = searchAll({ ...data, items }, 'is:open');
    expect(only.tasks.hits.map((h) => h.id)).toEqual(['y']);
    expect(only.meetings.total + only.wiki.total + only.jobs.total).toBe(0);
  });
});
