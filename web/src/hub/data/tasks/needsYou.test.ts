import { describe, expect, it } from 'bun:test';
import { collapse, endedMeetings, groupNeeds, rankNeeds, untracked } from './needsYou';

describe('rankNeeds', () => {
  it('keeps group order and shows an item once, from its earliest group', () => {
    const n = (id: string, ...keys: string[]) => ({ id, keys });
    const out = rankNeeds([
      [n('a', 'task:1')],
      [n('b', 'task:1'), n('c', 'task:2', 'url:x')],
      [n('d', 'url:x'), n('e', 'chat:1')],
      [n('f', 'chat:1')],
    ]);
    expect(out.map((x) => x.id)).toEqual(['a', 'c', 'e']);
    const asks = rankNeeds([
      [
        { id: 'a', keys: ['task:1'], marks: ['url:x'] },
        { id: 'b', keys: ['task:2'], marks: ['url:x'] },
      ],
      [{ id: 'c', keys: ['url:x'] }],
    ]);
    expect(asks.map((x) => x.id)).toEqual(['a', 'b']);
  });
});

describe('rankNeeds count rows', () => {
  it('puts just-ended actions, stale asks and wiki claims last, once each, and skips empty groups', () => {
    const n = (id: string, ...keys: string[]) => ({ id, keys });
    const out = rankNeeds([
      [n('overdue', 'task:1')],
      [n('dm', 'chat:1')],
      [n('ended1', 'task:1'), n('ended2', 'task:2')],
      [n('stale', 'stale-asks')],
      [n('wiki', 'wiki-claims')],
    ]);
    expect(out.map((x) => x.id)).toEqual(['overdue', 'dm', 'ended2', 'stale', 'wiki']);
    expect(rankNeeds([[n('dm', 'chat:1')], [], []]).map((x) => x.id)).toEqual(['dm']);
  });
});

describe('collapse', () => {
  it('merges the picked entries into one at the first place from min up', () => {
    const one = (xs: string[]) => xs.join('+');
    const pick = (x: string) => x.startsWith('o');
    expect(collapse(['a', 'o1', 'b', 'o2', 'o3'], pick, 3, one)).toEqual(['a', 'o1+o2+o3', 'b']);
    expect(collapse(['a', 'o1', 'o2'], pick, 3, one)).toEqual(['a', 'o1', 'o2']);
  });
});

describe('groupNeeds', () => {
  const kinds = ['dm', 'staleAsks', 'justEnded', 'slack', 'failedJob', 'wiki'];
  const rows = kinds.map((kind, i) => ({ kind, i }));

  it('puts Asks before Meetings, just-ended meetings in Meetings, keeping rank order', () => {
    const groups = groupNeeds(rows);
    expect(groups.map((g) => g.label)).toEqual(['Asks', 'Meetings']);
    expect(groups[0].rows.map((x) => x.kind)).toEqual(['dm', 'staleAsks', 'slack', 'failedJob', 'wiki']);
    expect(groups[1].rows.map((x) => x.kind)).toEqual(['justEnded']);
  });

  it('omits empty groups', () => {
    expect(groupNeeds([])).toEqual([]);
    expect(groupNeeds([{ kind: 'dm' }]).map((g) => g.key)).toEqual(['asks']);
    expect(groupNeeds([{ kind: 'justEnded' }]).map((g) => g.key)).toEqual(['meetings']);
  });
});

describe('endedMeetings', () => {
  it('gives one entry per meeting with open actions and leaves out a meeting with none', () => {
    const open: Record<string, string[]> = { m: ['a', 'b', 'c'], n: [] };
    const out = endedMeetings(['m', 'n'], (id) => open[id]);
    expect(out).toEqual([{ meeting: 'm', actions: ['a', 'b', 'c'] }]);
    expect(groupNeeds(out.map(() => ({ kind: 'justEnded' })))[0].rows).toHaveLength(1);
  });
});

describe('untracked', () => {
  const b = (url: string | null) => ({ title: 't', url, why: '' });
  it('drops a bullet whose link is a live task of that profile, in any status', () => {
    const items = [
      { profile: 'work', source_url: 'https://s/1', status: 'dismissed', deleted: 0 },
      { profile: 'personal', source_url: 'https://s/2', deleted: 0 },
      { profile: 'work', source_url: 'https://s/3', deleted: 1 },
    ];
    expect(untracked([b('https://s/1')], items, 'work')).toEqual([]);
    expect(untracked([b('https://s/2'), b('https://s/3'), b(null)], items, 'work').map((x) => x.url)).toEqual([
      'https://s/2',
      'https://s/3',
      null,
    ]);
  });
});
