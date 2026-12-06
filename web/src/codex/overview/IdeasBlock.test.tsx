import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemRow } from '../data/sync';
import { IdeasBlock, ideasShown } from './IdeasBlock';

const task = (extra: Partial<ItemRow>) =>
  ({ id: 't1', profile: 'work', status: 'open', title: null, text: null, at: null, tags: '', ...extra }) as ItemRow;
const html = (r: ItemRow) => renderToStaticMarkup(<IdeasBlock tasks={[r]} now={Date.now()} onAsk={() => {}} />);

describe('Ideas title', () => {
  it('picks and titles a task by its shown title', () => {
    expect(html(task({ text: 'Draft the Q3 memo\nfor Kim' }))).toContain('I can help: draft the Q3 memo<');
    expect(html(task({ title: '  Review PR' }))).toContain('I can help: review PR<');
    expect(html(task({ text: 'Dentist' }))).toBe('');
  });
});

describe('ideasShown', () => {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  it('shows Ideas when today holds only undated tasks', () => {
    const r = task({ text: 'Draft the Q3 memo' });
    expect(ideasShown({ overdue: [], today: [r] })).toBe(true);
    expect(html(r)).toContain('I can help: draft the Q3 memo<');
    expect(html(r)).toContain('No due date');
  });
  it('hides Ideas when a task is dated today or overdue', () => {
    expect(ideasShown({ overdue: [], today: [task({ at: dayStart.getTime() + 60_000 })] })).toBe(false);
    expect(ideasShown({ overdue: [task({ at: dayStart.getTime() - 86_400_000 })], today: [] })).toBe(false);
  });
});
