import { describe, expect, it } from 'bun:test';
import { autoMergeAsk, autoMergeMeta, autoMergeOn, initials, mergeWord, setupFor } from './githubLogic';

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
});
