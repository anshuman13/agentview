import { describe, expect, test } from 'bun:test';
import type { LiveChat } from '../../../shared/protocol';
import type { ChatSession, Folder, RepoGroup } from './pickers/folders';
import { listedDone, pinnedRows, sectionRows, unreadOrder } from './openChatsLogic';

const live = (id: string, o: Partial<LiveChat> = {}): LiveChat => ({
  id: `l-${id}`,
  sessionId: id,
  cwd: '/w/shop',
  title: `live ${id}`,
  running: false,
  pending: 0,
  status: '',
  lastActive: 100,
  ...o,
});
const saved = (id: string, o: Partial<ChatSession> = {}): ChatSession => ({
  sessionId: id,
  title: `saved ${id}`,
  cwd: '/w/cafe',
  gitBranch: null,
  lastModified: 50,
  ...o,
});
const folders: Folder[] = [
  { cwd: '/w/shop', name: 'shop', trees: [], chats: [], last: 0 },
  { cwd: '/w/cafe', name: 'cafe', trees: [], chats: [], last: 0 },
];
const root = (id: string | null | undefined) => id;
const ctx = (o: Partial<Parameters<typeof pinnedRows>[1]> = {}) => ({
  live: [],
  chats: [],
  folders,
  filter: '',
  root,
  ...o,
});

describe('pinnedRows', () => {
  test('prefers the open live chat, else the saved row, and skips unknown ids', () => {
    const rows = pinnedRows(['a', 'b', 'x'], ctx({ live: [live('a')], chats: [saved('a'), saved('b')] }));
    expect(rows.map((r) => [r.c?.id, r.s?.sessionId, r.title, r.repo])).toEqual([
      ['l-a', undefined, 'live a', 'shop'],
      [undefined, 'b', 'saved b', 'cafe'],
    ]);
  });
  test('the most urgent live chat wins and the search filters rows', () => {
    const rows = pinnedRows(
      ['a'],
      ctx({
        live: [live('a', { id: 'old' }), live('a', { id: 'asks', pending: 1, lastActive: 1 })],
        chats: [saved('a')],
      }),
    );
    expect(rows[0].c?.id).toBe('asks');
    expect(
      pinnedRows(['a', 'b'], ctx({ chats: [saved('a'), saved('b', { title: 'payroll' })], filter: 'payroll' })).map(
        (r) => r.s?.sessionId,
      ),
    ).toEqual(['b']);
  });
});

test('sectionRows keeps the whole count, filters rows and drops empty sections', () => {
  const chats = [saved('a', { title: 'invoices' }), saved('b')];
  const out = sectionRows(
    [
      { name: 'Work', chats },
      { name: 'Home', chats: [saved('c')] },
    ],
    ctx({ live: [live('a')], chats, filter: 'invoices' }),
  );
  expect(out).toEqual([{ name: 'Work', count: 2, rows: [{ c: live('a'), s: chats[0], repo: 'cafe' }] }]);
});

test('listedDone counts live rows by their live chat and saved rows when not open', () => {
  const seen = { a: 10, b: 10, g: 10 };
  const groups = [
    { key: '/w/shop', name: 'shop', open: [], recent: [saved('g')], last: 0, running: 0, waiting: 0 },
  ] as RepoGroup[];
  const pinned = [{ c: live('a'), title: '', repo: '' }];
  const sections = [{ name: 'S', count: 1, rows: [{ s: saved('b', { lastModified: 5 }), repo: '' }] }];
  expect(listedDone(groups, pinned, sections, seen, new Map())).toEqual(['a', 'g']);
});

test('unreadOrder keeps live chats that are Done or need the user, in order', () => {
  const l = [live('a', { pending: 1 }), live('b', { running: true }), live('c')];
  expect(unreadOrder(['l-c', 'l-b', 'l-a', 'gone'], l, new Map(), { c: 1 })).toEqual(['l-c', 'l-a']);
});
