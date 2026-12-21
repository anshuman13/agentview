import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Hits } from './Search';
import { searchAll } from './ask/data/search';
import { meetingWhen } from './tasks/week/time';
import type { ItemRow } from './data/sync';
const data = (items: ItemRow[]) => ({ items, meetings: [], facts: [], pages: [], jobs: [] });

describe('Search hits', () => {
  it('date meeting hits and rank them by title, then today, upcoming and past', () => {
    const now = new Date(2026, 11, 3, 10, 5).getTime();
    const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 15).getTime();
    const meeting = (id: string, title: string, starts_at: number, notes: string | null = null) => ({
      id,
      profile: 'work',
      title,
      notes,
      starts_at,
      deleted: 0,
    });
    const meetings = [
      meeting('past', 'Stand-up', at(1, 9)),
      meeting('notes', 'Planning', at(3, 11), 'move the stand-up'),
      meeting('next', 'Stand-up', at(4, 9)),
      meeting('today', 'Stand-up', at(3, 9)),
    ] as never[];
    const hits = searchAll({ ...data([]), meetings }, 'stand-up', {}, now, String, (t) => meetingWhen(t, now)).meetings
      .hits;
    expect(hits.map((h) => h.id)).toEqual(['today', 'next', 'past', 'notes']);
    expect(hits.map((h) => h.when)).toEqual(['09:15', 'Tomorrow 09:15', expect.stringMatching(/1.*09:15$/), '11:15']);
    const html = renderToStaticMarkup(
      <Hits label="Meetings" group={{ hits: hits.slice(0, 2), total: 2 }} open={() => {}} onAll={() => {}} />,
    );
    expect(html).toContain('Work · 09:15');
    expect(html).toContain('Work · Tomorrow 09:15');
  });
});
