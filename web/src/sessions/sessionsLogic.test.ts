import { expect, test } from 'bun:test';
import type { Worktree } from '../../../shared/protocol';
import type { ChatSession, Folder } from './pickers/folders';
import { filterFolders, removeTreeAsk } from './sessionsLogic';

const chat = (id: string, title: string): ChatSession => ({
  sessionId: id,
  title,
  cwd: '/w/shop',
  gitBranch: null,
  lastModified: 1,
});
const tree = (name: string, dirty = 0): Worktree => ({
  id: name,
  project: 'shop',
  repo: '/w/shop',
  name,
  cwd: `/p/${name}`,
  dirty,
  lastActive: 0,
  removable: true,
});
const shop: Folder = {
  cwd: '/w/shop',
  name: 'shop',
  trees: [tree('dev/fix-login')],
  chats: [chat('a', 'invoices'), chat('b', 'payroll')],
  last: 0,
};
const cafe: Folder = { cwd: '/w/cafe', name: 'cafe', trees: [], chats: [], last: 0 };

test('filterFolders keeps every folder without a search', () => {
  expect(filterFolders([shop, cafe], shop.chats, '')).toEqual([shop, cafe]);
});

test('filterFolders keeps a matching folder whole and narrows the others to their hits', () => {
  expect(filterFolders([shop, cafe], shop.chats, 'cafe')).toEqual([cafe]);
  expect(filterFolders([shop, cafe], shop.chats, 'payroll')).toEqual([
    { ...shop, chats: [shop.chats[1]], trees: [], hit: true },
  ]);
  expect(filterFolders([shop, cafe], shop.chats, 'login')).toEqual([
    { ...shop, chats: [], trees: shop.trees, hit: true },
  ]);
});

test('removeTreeAsk warns about uncommitted changes', () => {
  expect(removeTreeAsk(tree('t')).warning).toBe('The folder is deleted, the branch is kept.');
  expect(removeTreeAsk(tree('t', 1)).warning).toBe(
    '1 uncommitted change will be lost. The folder is deleted, the branch is kept.',
  );
  expect(removeTreeAsk(tree('t', 2)).title).toBe('Remove this shop worktree?');
});
