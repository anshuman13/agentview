import { describe, expect, it } from 'bun:test';
import { historyOf } from './history';
import type { ItemRow } from './sync';

const row = (field_times: unknown, extra: Partial<ItemRow> = {}) =>
  ({ id: 'a', status: 'open', at: null, assignee: null, field_times, ...extra }) as unknown as ItemRow;

describe('historyOf', () => {
  it('shows nothing for empty, malformed or non-object times', () => {
    for (const v of ['{}', 'nope', '', '[]', 'null']) expect(historyOf(row(v))).toEqual([]);
  });
});
