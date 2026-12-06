import { describe, expect, it } from 'bun:test';
import type { LiveChat } from '../../../../shared/protocol';
import { cardPrs } from './boardData';

const chat = (id: string, extra: Partial<LiveChat>): LiveChat =>
  ({
    id,
    sessionId: id,
    cwd: '/code/app',
    title: id,
    running: false,
    pending: 0,
    status: '',
    lastActive: 0,
    ...extra,
  }) as LiveChat;

describe('cardPrs', () => {
  it('reads the PRs of linked chats, their later sessions and the builds they started, once each', () => {
    const live = [
      chat('a', { pr: 6, prRepo: '/code/app' }),
      chat('b2', { firstSession: 'b', pr: 7, prRepo: '/code/app' }),
      chat('c', { spawnedBy: 'a', pr: 6, prRepo: '/code/app', cwd: '/code/app/.claude/worktrees/x' }),
      chat('d', { pr: 9 }),
      chat('e', {}),
    ];
    expect(cardPrs(['a', 'b', 'e'], live).map((p) => p.n)).toEqual([6, 7]);
    expect(cardPrs([], live)).toEqual([]);
  });
});
