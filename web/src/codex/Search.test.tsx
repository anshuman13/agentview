import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Hits } from './Search';
import { searchAll } from './data/ask/search';
import type { ItemRow } from './data/sync';

const row = (id: string, status: string, at: number | null, updated_at = 1) => ({ id, profile: 'work', title: `Ship ${id}`, text: '', status, at, updated_at, deleted: 0 }) as unknown as ItemRow;
const data = (items: ItemRow[]) => ({ items, meetings: [], facts: [], pages: [], jobs: [] });

describe('Search hits', () => {
  it('give task hits their state and mark done ones', () => {
    const hits = searchAll(data([row('a', 'open', 500), row('b', 'open', 2000), row('c', 'done', null, 900), row('d', 'note', null)]), 'ship', [], 1000, String).tasks.hits;
    expect(hits.map((h) => [h.id, h.state, h.done])).toEqual([['a', 'Overdue', false], ['b', 'Due 2000', false], ['d', 'Note', false], ['c', expect.stringMatching(/^Done /), true]]);
  });

  it('show Done in the meta and no profile under Show Work', () => {
    const group = { hits: [{ id: 'c', profile: 'work', title: 'Ship c', snippet: '', state: 'Done 1 Dec', done: true }], total: 1 };
    const html = renderToStaticMarkup(<Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} all={false} />);
    expect(html).toContain('Done 1 Dec');
    expect(html).not.toContain('Work');
    expect(html).toContain('past');
    expect(renderToStaticMarkup(<Hits label="Tasks and notes" group={group} open={() => {}} onAll={() => {}} />)).toContain('Work');
  });
});
