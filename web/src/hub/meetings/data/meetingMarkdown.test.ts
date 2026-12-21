import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import { decisionsMarkdown, hasContent, toMarkdown } from './meetingMarkdown';
import { decisionsWith } from './meetings';
import type { ItemRow } from '../../data/sync';
import { decisionLog, type Meeting } from '../../wiki/data/wiki';

const meeting = (over: Partial<Meeting> = {}) =>
  ({
    id: 'm1',
    profile: 'work',
    title: 'Planning',
    starts_at: Date.UTC(2026, 9, 29, 10),
    people: JSON.stringify(['Ada Lovelace', 'Grace Hopper']),
    summary: 'We planned the quarter.',
    decisions: JSON.stringify(['Ship in November']),
    others: JSON.stringify([{ who: 'Grace Hopper', what: 'draft the spec' }]),
    ...over,
  }) as unknown as Meeting;
const action = (title: string, status: string) => ({ id: title, title, status }) as unknown as ItemRow;

describe('toMarkdown', () => {
  it('lists only open actions as unchecked boxes', () => {
    const md = toMarkdown(meeting(), [
      action('Send notes', 'open'),
      action('Book room', 'done'),
      action('Old idea', 'dismissed'),
      action('Maybe call', 'suggested'),
    ]);
    expect(md).toContain('- [ ] Send notes');
    for (const gone of ['Book room', 'Old idea', 'Maybe call', '[x]']) expect(md).not.toContain(gone);
  });
});

describe('hasContent', () => {
  it('needs a summary, a decision or an open action', () => {
    const bare = meeting({ summary: null, decisions: null });
    expect(hasContent(bare, [action('Book room', 'done')])).toBe(false);
    expect(hasContent(bare, [action('Send notes', 'open')])).toBe(true);
  });
});

describe('decisionsMarkdown', () => {
  const shared = JSON.parse(
    readFileSync(new URL('../../../../../shared/fixtures/decisions-markdown.json', import.meta.url), 'utf8'),
  ) as {
    meetings: (Partial<Meeting> & { decisions: string[] })[];
    cases: { name: string; person: string; markdown: string }[];
  };
  const log = decisionLog(shared.meetings.map((m) => meeting({ ...m, decisions: JSON.stringify(m.decisions) })));
  for (const c of shared.cases) {
    it(`filters by person and copies: ${c.name}`, () =>
      expect(decisionsMarkdown(decisionsWith(log, c.person))).toBe(c.markdown));
  }
});
