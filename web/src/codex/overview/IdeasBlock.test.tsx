import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemRow } from '../data/sync';
import { IdeasBlock } from './IdeasBlock';

const task = (extra: Partial<ItemRow>) => ({ id: 't1', profile: 'work', status: 'open', title: null, text: null, at: null, tags: '', ...extra }) as ItemRow;
const html = (r: ItemRow) => renderToStaticMarkup(<IdeasBlock tasks={[r]} now={Date.now()} onAsk={() => {}} />);

describe('Ideas title', () => {
  it('picks and titles a task by its shown title', () => {
    expect(html(task({ text: 'Draft the Q3 memo\nfor Kim' }))).toContain('I can help: draft the Q3 memo<');
    expect(html(task({ title: '  Review PR' }))).toContain('I can help: review PR<');
    expect(html(task({ text: 'Dentist' }))).toBe('');
  });
});
