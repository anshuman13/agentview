import { describe, expect, it } from 'bun:test';
import { autoMergeAsk, autoMergeMeta, autoMergeOn, initials, mergeWord, prChat, setupFor } from './githubLogic';
import type { LiveChat } from '../../../shared/protocol';

describe('githubLogic', () => {
  it('takes up to two initials and drops the app/ prefix of bots', () => {
    expect(initials('anna-berg')).toBe('AB');
    expect(initials('app/dependabot')).toBe('D');
    expect(initials('---')).toBe('?');
  });

  it('finds the setup step for gh errors and none for other errors', () => {
    expect(setupFor('gh: not logged in')?.cmd).toBe('gh auth login');
    expect(setupFor('no GitHub remote here')?.icon).toBe('github');
    expect(setupFor('timeout')).toBeUndefined();
  });

  it('describes the auto-merge state', () => {
    expect(autoMergeMeta(undefined)).toBe('Off');
    expect(autoMergeMeta({ note: 'Squash when checks pass', error: 'conflict' })).toBe('Merge failed · conflict');
    expect(autoMergeMeta({ note: 'Squash when checks pass' })).toBe('Squash when checks pass');
    expect([autoMergeOn(undefined), autoMergeOn({ note: '', error: 'x' }), autoMergeOn({ note: '' })]).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('names the merge method in the auto-merge question', () => {
    expect(mergeWord('merge')).toBe('merge commit');
    expect(autoMergeAsk({ number: 7, title: 'T', branch: 'b' }, 'merge').warning).toBe(
      'Merges b (merge commit) once every check on the latest commit passes.',
    );
  });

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
    it('finds none when no chat in the repository made the PR', () => {
      expect(prChat([chat('other', '/src/site', 3)], pr(3, '/src/app'))).toBeUndefined();
      expect(prChat([chat('mine', '/src/app', 4)], pr(3, '/src/app'))).toBeUndefined();
      expect(prChat([chat('mine', '/src/app', 3)], pr(3))).toBeUndefined();
      expect(prChat([chat('old', undefined, 3)], pr(3, '/src/app'))).toBeUndefined();
    });
  });
});
