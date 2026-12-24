import { each } from '../testEach';
import { describe, expect, it } from 'bun:test';
import moves from '../fixtures/board-moves.json';
import sketches from '../fixtures/board-sketch.json';
import tokens from '../fixtures/board-tokens.json';
import view from '../fixtures/board-view.json';
import {
  type BoardCard,
  type ProjectRow,
  columnOf,
  dropOrder,
  formatTokens,
  linkBuildToCard,
  linkChat,
  parseTokens,
  percentOf,
  projectList,
  projects,
  readView,
  sortCards,
  tokenChip,
  viewCards,
} from './board';
import { imageLine, readParts, sketchLine, writeParts } from './sketch';

// Android runs the same fixtures in BoardCasesTest.kt, the desktop app in hub/board/tests.rs.
const card = (o: Partial<BoardCard> & { id: string }): BoardCard => ({
  board: null,
  board_order: null,
  group_name: null,
  made: 0,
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
  each('sort', moves.sort, (c) => expect(sortCards(c.cards.map(card)).map((x) => x.id)).toEqual(c.expected));
  each('drop', moves.drop, (c) => expect(dropOrder(c.others.map(card), c.index)).toBe(c.expected));
});

describe('board view', () => {
  each('column', view.columns, (c) => expect(columnOf(c.board)).toBe(c.column as never));
  each('read', view.read, (c) => expect(readView(c.text)).toEqual(c.expected));
  each('projects', view.projects, (c) => expect(projects(c.cards, c.rows)).toEqual(c.expected));
  each('overview', view.overview, (c) => {
    const rows = (c.rows as Omit<ProjectRow, 'made'>[]).map((r) => ({ made: 0, ...r }));
    const got = projectList(rows, c.cards.map(card));
    expect(got.map(({ progress, ...p }) => ({ ...p, ...progress, percent: percentOf(progress) }))).toEqual(
      c.expected as never,
    );
  });
  each('cards', view.cards, (c) => {
    const columns = Object.entries(viewCards(c.cards.map(card), { project: c.project }, c.rows));
    expect(Object.fromEntries(columns.map(([k, v]) => [k, v.map((x) => x.id)]))).toEqual(c.columns);
  });
});

describe('sketches in a card', () => {
  each('read', sketches.read, (c) => {
    const parts = readParts(c.text, sketches.screens);
    expect(parts).toEqual(c.parts as never);
    expect(writeParts(parts)).toBe(c.text);
  });
  each('sketch line', sketches.sketchLines, (c) => {
    expect(sketchLine(c.name, c.slug, c.screen)).toBe(c.line);
    expect(readParts(c.line, [])[0].kind).toBe('sketch');
  });
  each('image line', sketches.imageLines, (c) => {
    expect(imageLine(c.name, c.path)).toBe(c.line);
    expect(readParts(c.line, [])[0].kind).toBe('image');
  });
});

describe('linkBuildToCard', () => {
  const card = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    profile: 'work',
    status: 'card',
    deleted: false,
    spec: '.mekk/specs/offline.md',
    repo: '/code/app/',
    chats: 'a',
    ...extra,
  });
  const build = { chat: 'b', spec: './.mekk/specs/offline.md', repo: '/code/app' };

  it('adds the build chat to each card on its spec in its repo', () => {
    const out = linkBuildToCard([card('1'), card('2', { chats: null })], build);
    expect(out.map((o) => [o.card.id, o.chats])).toEqual([
      ['1', 'a b'],
      ['2', 'b'],
    ]);
  });

  it('leaves cards on another spec, another repo, deleted, not cards, or already linked', () => {
    const cards = [
      card('1', { spec: '.mekk/specs/other.md' }),
      card('2', { repo: '/code/site' }),
      card('3', { deleted: true }),
      card('4', { status: 'open' }),
      card('5', { chats: 'a b' }),
      card('6', { spec: null }),
    ];
    expect(linkBuildToCard(cards, build)).toEqual([]);
  });
});

describe('linkChat', () => {
  it('adds a chat once', () => {
    expect(linkChat('a', 'b')).toBe('a b');
    expect(linkChat('a b', 'b')).toBeNull();
    expect(linkChat(null, 'a')).toBe('a');
  });
});
