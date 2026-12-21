import { each } from '../testEach';
import { describe, expect, it } from 'bun:test';
import moves from '../fixtures/board-moves.json';
import tokens from '../fixtures/board-tokens.json';
import view from '../fixtures/board-view.json';
import {
  type BoardCard,
  type Column,
  type Order,
  dropOrder,
  formatTokens,
  lanes,
  linkBuildToCard,
  linkChat,
  unlinkChat,
  parseTokens,
  periodStart,
  readView,
  sortCards,
  tokenChip,
  viewCards,
  wip,
} from './board';

// Android runs the same fixtures in BoardCasesTest.kt.
const card = (o: Partial<BoardCard> & { id: string }): BoardCard => ({
  board: null,
  board_order: null,
  priority: null,
  repo: null,
  made: 0,
  entered: 0,
  updated: 0,
  ...o,
});

describe('board tokens', () => {
  each('parse ""', tokens.parse, (c) =>
    expect(parseTokens(c.text)).toBe(c.value === 'invalid' ? undefined : (c.value as number | null)),
  );
  each('format', tokens.format, (c) => expect(formatTokens(c.n)).toBe(c.text));
  each('chip', tokens.chip, (c) => expect(tokenChip(c.used, c.est)).toEqual(c.chip));
});

describe('board moves', () => {
  each('sort', moves.sort, (c) =>
    expect(sortCards(c.cards.map(card), c.order as Order).map((x) => x.id)).toEqual(c.expected),
  );
  each('drop', moves.drop, (c) =>
    expect(dropOrder(c.others.map(card), c.index, c.order as Order, card(c.moving), c.to as Column)).toBe(c.expected),
  );
});

describe('board view', () => {
  each('read', view.read, (c) => expect(readView(c.text)).toEqual(c.expected as never));
  each('cards', view.cards, (c) => {
    const r = viewCards(c.cards.map(card), { order: c.order as Order, repo: c.repo }, c.since);
    expect(Object.fromEntries(Object.entries(r.columns).map(([k, v]) => [k, v.map((x) => x.id)]))).toEqual(c.columns);
    expect(r.hidden).toBe(c.hidden);
  });
  each('lanes', view.lanes, (c) => expect(lanes(c.cards.map(card))).toEqual(c.expected));
  each('wip  of', view.wip, (c) => expect(wip(c.count, c.limit)).toEqual(c.expected));
});

describe('periodStart', () => {
  // Thursday 10 Dec 2026, 15:30 local.
  const now = new Date(2026, 11, 10, 15, 30).getTime();
  it('This week starts on Monday at midnight', () =>
    expect(periodStart('week', now)).toBe(new Date(2026, 11, 7).getTime()));
  it('This month starts on the 1st', () => expect(periodStart('month', now)).toBe(new Date(2026, 11, 1).getTime()));
  it('All starts at 0', () => expect(periodStart('all', now)).toBe(0));
  it('a Sunday belongs to the week before', () =>
    expect(periodStart('week', new Date(2026, 11, 13, 9).getTime())).toBe(new Date(2026, 11, 7).getTime()));
});

describe('linkBuildToCard', () => {
  const card = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    profile: 'work',
    status: 'card',
    deleted: false,
    spec: '.agentview/specs/offline.md',
    repo: '/code/app/',
    chats: 'a',
    ...extra,
  });
  const build = { chat: 'b', spec: './.agentview/specs/offline.md', repo: '/code/app' };

  it('adds the build chat to each card on its spec in its repo', () => {
    const out = linkBuildToCard([card('1'), card('2', { chats: null })], build);
    expect(out.map((o) => [o.card.id, o.chats])).toEqual([
      ['1', 'a b'],
      ['2', 'b'],
    ]);
  });

  it('leaves cards on another spec, another repo, deleted, not cards, or already linked', () => {
    const cards = [
      card('1', { spec: '.agentview/specs/other.md' }),
      card('2', { repo: '/code/site' }),
      card('3', { deleted: true }),
      card('4', { status: 'open' }),
      card('5', { chats: 'a b' }),
      card('6', { spec: null }),
    ];
    expect(linkBuildToCard(cards, build)).toEqual([]);
  });
});

describe('linkChat and unlinkChat', () => {
  it('adds a chat once and removes it', () => {
    expect(linkChat('a', 'b')).toBe('a b');
    expect(linkChat('a b', 'b')).toBeNull();
    expect(linkChat(null, 'a')).toBe('a');
    expect(unlinkChat('a b', 'a')).toBe('b');
    expect(unlinkChat('a', 'a')).toBeNull();
  });
});
