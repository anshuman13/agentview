import { describe, expect, test } from 'bun:test';
import type { LiveChat } from '../../../shared/protocol';
import type { ChatSession, Folder } from './pickers/folders';
import { pinnedRows, unreadOrder } from './openChatsLogic';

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

test('unreadOrder keeps live chats that are Done or need the user, in order', () => {
  const l = [live('a', { pending: 1 }), live('b', { running: true }), live('c')];
  expect(unreadOrder(['l-c', 'l-b', 'l-a', 'gone'], l, new Map(), { c: 1 })).toEqual(['l-c', 'l-a']);
});
