import { afterEach, describe, expect, it, vi } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemRow } from '../data/sync';
import * as actions from '../useActions';

vi.mock('../useActions', () => ({ ...actions, useActions: () => ({}) }));
const { setSystemTime } = await import('../../../../testing');
const { PlanDay } = await import('./PlanDay');

const task = (extra: Partial<ItemRow>) =>
  ({ id: 't1', profile: 'work', status: 'open', title: null, text: null, at: null, tags: '', ...extra }) as ItemRow;
const html = (r: ItemRow) =>
  renderToStaticMarkup(<PlanDay meetings={[]} tasks={[r]} now={Date.now()} onClose={vi.fn()} />);

describe('PlanDay', () => {
  afterEach(() => setSystemTime());
  it('reads the estimate from the shown title', () => {
    setSystemTime(new Date(2026, 11, 4, 9, 0));
    expect(html(task({ text: 'Draft the Q3 memo ~30m' }))).toContain('Plan your day');
    expect(html(task({ text: 'Dentist' }))).toBe('');
  });
});
