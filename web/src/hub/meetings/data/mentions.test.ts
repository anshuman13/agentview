import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mentionsOf } from './mentions';
import type { ItemRow } from '../../data/sync';
import type { Meeting } from '../../wiki/data/wiki';

const task = (id: string, extra: Partial<ItemRow>) =>
  ({
    id,
    profile: 'work',
    status: 'open',
    deleted: 0,
    at: null,
    rank: null,
    title: '',
    text: null,
    ...extra,
  }) as unknown as ItemRow;
const meeting = (id: string, extra: Partial<Meeting>) =>
  ({
    id,
    profile: 'work',
    deleted: 0,
    title: '',
    notes: null,
    summary: null,
    decisions: null,
    starts_at: 1,
    ...extra,
  }) as unknown as Meeting;
const ids = (m: ReturnType<typeof mentionsOf>) => [...m.shown, ...m.rest].map((x) => x.id);

describe('mentionsOf', () => {
  type Case = {
    name: string;
    title: string;
    claim: string;
    items: Partial<ItemRow>[];
    meetings: Partial<Meeting>[];
    expected: string[];
  };
  const cases = JSON.parse(
    readFileSync(new URL('../../../../../shared/fixtures/claim-mentions.json', import.meta.url), 'utf8'),
  ) as Case[];
  it('follows the shared cases', () => {
    for (const c of cases) {
      const out = mentionsOf(
        { items: c.items.map((r) => task(r.id!, r)), meetings: c.meetings.map((m) => meeting(m.id!, m)) },
        { text: c.claim, profile: 'work' },
        c.title,
      );
      expect([c.name, ids(out)]).toEqual([c.name, c.expected]);
    }
  });
});
