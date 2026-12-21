import { describe, expect, it } from 'bun:test';
import { prChat } from './githubLogic';
import type { LiveChat } from '../../../shared/protocol';

describe('githubLogic', () => {
  // Two repos can have a PR with the same number: the chat must be in the PR list's repository. The server gives both
  // the repoKey of their folder; a linked worktree has its repo's key.
  describe('prChat', () => {
    const chat = (id: string, prRepo?: string, pr?: number) => ({ id, prRepo, pr }) as LiveChat;
    const pr = (number: number, repo?: string) => ({ number, repo });

    it('skips a chat with the same number in another repository', () => {
      const live = [chat('other', '/src/site', 12), chat('mine', '/src/app', 12)];
      expect(prChat(live, pr(12, '/src/app'))?.id).toBe('mine');
      expect(prChat(live, pr(12, '/src/site'))?.id).toBe('other');
    });
    it('finds a chat in a linked worktree of the repository', () => {
      // A chat in /trees/app-fix-login, a worktree of /src/app, has the repo's key.
      const live = [chat('other', '/src/site', 7), chat('tree', '/src/app', 7)];
      expect(prChat(live, pr(7, '/src/app'))?.id).toBe('tree');
    });
  });
});
