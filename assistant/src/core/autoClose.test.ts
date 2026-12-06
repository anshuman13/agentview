import { describe, expect, it } from 'bun:test';
import { closableRow, closeChange } from './autoClose.js';
import { openDb } from './db.js';
import { applyChanges, pullChanges, type Change } from './sync.js';

describe('closeChange', () => {
  it('keeps a text edit typed offline before the close but after the last text change', () => {
    const db = openDb(':memory:');
    const task: Change = {
      table: 'items',
      id: 't1',
      profile: 'work',
      updated_at: 1000,
      fields: { title: 'Reply', text: 'old', status: 'open' },
    };
    applyChanges(db, [task]);
    const row = closableRow(db)('work', 't1');
    if (!row) throw new Error('task not stored');
    applyChanges(db, [closeChange(row, 'answered', 'https://x', 3000)]);
    applyChanges(db, [{ ...task, updated_at: 2000, fields: { text: 'old plus my note' } }]);
    const pulled = pullChanges(db, 0).changes.find((c) => c.id === 't1');
    expect(pulled?.fields.text).toBe('old plus my note');
    expect(pulled?.fields.status).toBe('done');
  });
});
