import { describe, expect, it } from 'bun:test';
import { tagTasks } from './tagTasks';
import type { ItemRow } from '../../data/sync';

const row = (id: string, extra: Partial<ItemRow>) =>
  ({
    id,
    profile: 'work',
    status: 'open',
    deleted: 0,
    at: null,
    rank: null,
    tags: 'faq',
    ...extra,
  }) as unknown as ItemRow;
const ids = (rs: ItemRow[]) => rs.map((r) => r.id);

describe('tagTasks', () => {
  it('matches the whole tag, ignoring case, in both profiles', () => {
    const items = [
      row('a', { tags: 'FAQ' }),
      row('b', { profile: 'personal', tags: 'x faq' }),
      row('c', { tags: 'faq2' }),
      row('d', { tags: 'needs-faq' }),
    ];
    expect(ids(tagTasks(items, 'faq'))).toEqual(['a', 'b']);
    expect(ids(tagTasks(items, 'Faq'))).toEqual(['a', 'b']);
  });
});
