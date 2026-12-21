import { describe, expect, it } from 'bun:test';
import {
  buildFolders,
  chatFinder,
  chatMenuItems,
  chatState,
  doneChats,
  findHere,
  groupByRepo,
  groupChats,
  groupGlance,
  orderGroups,
} from './pickers/folders';
import type { LiveChat, Repo, SavedSession } from '../../../shared/protocol';

const repo = (name: string, lastCommit = 0): Repo => ({
  name,
  root: 'workspace',
  kind: 'other',
  cwd: `/w/${name}`,
  branch: 'main',
  dirty: 0,
  lastCommit,
  paseo: false,
});
const chat = (cwd: string, lastModified: number, id = cwd + lastModified): SavedSession => ({
  sessionId: id,
  title: id,
  cwd,
  gitBranch: null,
  lastModified,
});

describe('buildFolders', () => {
  it('groups chats under their repo, including subfolders', () => {
    const f = buildFolders([repo('shop'), repo('cafe')], [], [chat('/w/shop', 5), chat('/w/shop/web', 6)]);
    expect(f.find((x) => x.name === 'shop')?.chats).toHaveLength(2);
  });

  it('does not mix up repos that share a name prefix', () => {
    const f = buildFolders([repo('shop'), repo('shop-web')], [], [chat('/w/shop-web', 5)]);
    expect(f.find((x) => x.name === 'shop')?.chats).toHaveLength(0);
    expect(f.find((x) => x.name === 'shop-web')?.chats).toHaveLength(1);
  });
});

describe('findHere', () => {
  it('picks the deepest folder, so a chat in a parent folder does not take over its repos', () => {
    const f = buildFolders([repo('shop')], [], [chat('/w', 9)]);
    expect(f[0].cwd).toBe('/w');
    expect(findHere(f, '/w/shop/src').folder?.cwd).toBe('/w/shop');
  });
});

describe('orderGroups', () => {
  const g = (key: string, last: number, waiting = 0) => ({
    key,
    name: key,
    open: [],
    recent: [],
    last,
    running: 0,
    waiting,
  });
  const keys = (x: ReturnType<typeof orderGroups>) => x.map((y) => y.key);
  it('puts Needs you first, then newest activity within each part', () => {
    expect(keys(orderGroups([g('a', 9), g('b', 1, 1), g('c', 5), g('d', 2, 1)]))).toEqual(['d', 'b', 'a', 'c']);
  });
  it('keeps the frozen order against newer activity', () => {
    expect(keys(orderGroups([g('a', 1), g('b', 9), g('c', 5)], ['a', 'b', 'c']))).toEqual(['a', 'b', 'c']);
  });
  it('moves a frozen group that gains a Needs you chat to the top', () => {
    expect(keys(orderGroups([g('a', 1), g('b', 9), g('c', 5, 1)], ['a', 'b', 'c']))).toEqual(['c', 'a', 'b']);
  });
});

describe('doneChats', () => {
  const live = (id: string, o: Partial<LiveChat> = {}): LiveChat => ({
    id,
    sessionId: id,
    cwd: '/w/shop',
    title: id,
    running: false,
    pending: 0,
    status: '',
    lastActive: 100,
    ...o,
  });
  it('lists live and saved chats with activity after the seen time', () => {
    const seen = { a: 50, b: 50, c: 50, d: 50, e: 150, g: 50 };
    const lives = [live('a'), live('b', { running: true }), live('c', { pending: 1 }), live('d', { failed: true })];
    expect(
      doneChats(
        lives,
        [chat('/w/shop', 100, 'e'), chat('/w/shop', 100, 'f'), chat('/w/shop', 100, 'g')],
        seen,
        new Map(),
      ),
    ).toEqual(['a', 'g']);
  });
});

describe('sub-chats', () => {
  const live = (id: string, extra: Partial<LiveChat> = {}): LiveChat => ({
    id: `live-${id}`,
    sessionId: id,
    cwd: '/w/shop',
    title: 'Build',
    running: false,
    pending: 0,
    status: '',
    lastActive: 1,
    ...extra,
  });
  const saved = groupChats([
    chat('/w/shop', 10, 'r'),
    { ...chat('/w/shop', 20, 's1'), parentId: 'r', via: 'build', startedAt: 15 },
    { ...chat('/w/shop', 30, 's2'), parentId: 'r', via: 'build', startedAt: 25 },
    chat('/w/shop', 5, 'other'),
  ]);
  const f = buildFolders([repo('shop')], [], saved);
  it('counts an open chat on the latest sub-chat as its root row', () => {
    const g = groupByRepo([live('s2', { running: true })], saved, f);
    expect(g[0].open.map((c) => c.sessionId)).toEqual(['s2']);
    expect(g[0].recent.map((c) => c.sessionId)).toEqual(['other']);
    expect(groupByRepo([live('s2')], saved, f, '', new Set(['r']))[0].open).toEqual([]);
  });
});

describe('builds', () => {
  const live = (id: string, extra: Partial<LiveChat> = {}): LiveChat => ({
    id: `live-${id}`,
    sessionId: id,
    cwd: '/w/shop',
    title: id,
    running: false,
    pending: 0,
    status: '',
    lastActive: 1,
    ...extra,
  });
  const saved = groupChats([
    chat('/w/shop', 10, 'p'),
    { ...chat('/w/shop', 20, 'b'), spawnedBy: 'p', startedAt: 15 },
    { ...chat('/w/shop', 30, 'b1'), parentId: 'b', via: 'build', startedAt: 25 },
  ]);
  const f = buildFolders([repo('shop')], [], saved);
  it('folds an open build chat into its parent row with its running and Needs you state', () => {
    expect(saved.map((s) => [s.sessionId, s.subs, s.members, s.buildMembers])).toEqual([
      ['p', '1 build', ['p'], ['b', 'b1']],
    ]);
    const g = groupByRepo([live('b1', { pending: 1 })], saved, f);
    expect(g[0].open).toEqual([]);
    expect(g[0].recent.map((s) => s.sessionId)).toEqual(['p']);
    expect(g[0].waiting).toBe(1);
    const both = groupByRepo([live('p'), live('b1', { running: true })], saved, f);
    expect(both[0].open.map((c) => c.sessionId)).toEqual(['p']);
    expect(both[0].running).toBe(1);
  });
});

describe('chat search', () => {
  const live = (id: string, sessionId: string | null = null): LiveChat => ({
    id,
    sessionId,
    cwd: '/w/shop',
    title: id,
    running: false,
    pending: 0,
    status: '',
    lastActive: 1,
  });
  const saved: SavedSession[] = [
    { ...chat('/w/shop', 1, 's1'), title: 'Billing', firstPrompt: 'Fix the Invoice rounding' },
  ];
  const f = buildFolders([repo('shop')], [], []);
  const names = (q: string, l: LiveChat[] = [], c = saved) =>
    groupByRepo(l, c, f, q).flatMap((g) => [...g.open.map((x) => x.id), ...g.recent.map((x) => x.sessionId)]);
  it('finds a live chat through its saved copy only when it has a sessionId', () => {
    expect(names('invoice', [live('a', 's1')])).toEqual(['a']);
    expect(chatFinder('invoice', saved).match('b', null, 'shop')).toBe(false);
    expect(chatFinder('invoice', saved).match('b', 's1', 'shop')).toBe(true);
  });
});

describe('chatState', () => {
  const live = (o: Partial<LiveChat> = {}): LiveChat => ({
    id: 'c1',
    sessionId: 's1',
    cwd: '/w/shop',
    title: 't',
    running: false,
    pending: 0,
    status: '',
    lastActive: 100,
    ...o,
  });
  const seen = { s1: 50 };

  it('ranks needs you, failed, running in that order', () => {
    expect(chatState({ live: live({ pending: 1, failed: true, running: true }) }, seen)).toBe('needs');
    expect(chatState({ live: live({ failed: true, running: true }) }, seen)).toBe('failed');
    expect(chatState({ live: live({ running: true }) }, seen)).toBe('running');
  });

  it('shows nothing for a stalled running chat', () => {
    expect(chatState({ live: live({ running: true, stalled: true }) }, seen)).toBeNull();
  });

  it('is done only when activity is newer than the seen time', () => {
    expect(chatState({ live: live() }, seen)).toBe('done');
    expect(chatState({ live: live() }, { s1: 100 })).toBeNull();
    expect(chatState({ live: live() }, {})).toBeNull();
    expect(chatState({ live: live({ lastActive: 0 }) }, seen)).toBeNull();
  });
});

describe('groupGlance', () => {
  const live = (id: string, o: Partial<LiveChat> = {}): LiveChat => ({
    id,
    sessionId: id,
    cwd: '/w/shop',
    title: id,
    running: false,
    pending: 0,
    status: '',
    lastActive: 100,
    ...o,
  });
  const f = buildFolders([repo('shop')], [], []);
  const seen = { fin: 50, fs: 50, old: 500 };
  it('counts running, needs and unread; failed and stalled count in none', () => {
    const l = [
      live('r', { running: true }),
      live('st', { running: true, stalled: true }),
      live('p', { pending: 1 }),
      live('fa', { failed: true }),
      live('fin', { lastActive: 200 }),
      live('old'),
    ];
    const g = groupByRepo(l, [chat('/w/shop', 300, 'fs'), chat('/w/shop', 20, 'x')], f)[0];
    expect(groupGlance(g, seen)).toEqual({ running: 1, needs: 1, unread: 2, last: 300 });
  });
});

describe('chatMenuItems', () => {
  const items = (failed: boolean, stalled: boolean) =>
    chatMenuItems({ failed, stalled, canPin: true, beside: false, closable: false });

  it('gives a failed and stalled chat Retry only', () => {
    expect(items(true, true)[0]).toBe('retry');
    expect(items(true, true)).not.toContain('resume');
  });
});
