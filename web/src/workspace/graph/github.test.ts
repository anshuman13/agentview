import { describe, expect, it } from 'bun:test';
import { autolinks, githubBranch, githubCommit, githubCompare, githubFile, githubPull, githubRepo } from './github';

describe('githubRepo', () => {
  it('reads https, ssh and scp-like GitHub remotes', () => {
    expect(githubRepo('https://github.com/o/r.git')).toBe('https://github.com/o/r');
    expect(githubRepo('https://token@github.com/o/r')).toBe('https://github.com/o/r');
    expect(githubRepo('git@github.com:o/my.repo.git')).toBe('https://github.com/o/my.repo');
    expect(githubRepo('ssh://git@github.com/o/r.git')).toBe('https://github.com/o/r');
  });

  it('gives nothing for other hosts and bad input', () => {
    expect(githubRepo('https://gitlab.com/o/r.git')).toBeUndefined();
    expect(githubRepo('git@github.example.com:o/r.git')).toBeUndefined();
    expect(githubRepo('/srv/repos/r.git')).toBeUndefined();
    expect(githubRepo(undefined)).toBeUndefined();
  });

  it('links a commit', () => {
    expect(githubCommit('git@github.com:o/r.git', 'abc123')).toBe('https://github.com/o/r/commit/abc123');
    expect(githubCommit('https://gitlab.com/o/r', 'abc123')).toBeUndefined();
  });

  it('links a file, a branch and a pull request with each segment encoded', () => {
    const o = 'git@github.com:o/r.git';
    expect(githubFile(o, 'abc', 'src/a b/c#1.ts', 12)).toBe('https://github.com/o/r/blob/abc/src/a%20b/c%231.ts#L12');
    expect(githubFile(o, 'abc', 'a.ts', 3, 7)).toBe('https://github.com/o/r/blob/abc/a.ts#L3-L7');
    expect(githubFile(o, 'abc', 'a.ts', 3, 3)).toBe('https://github.com/o/r/blob/abc/a.ts#L3');
    expect(githubFile(o, 'abc', 'README.md')).toBe('https://github.com/o/r/blob/abc/README.md');
    expect(githubBranch(o, 'feature/x#2')).toBe('https://github.com/o/r/tree/feature/x%232');
    expect(githubCompare(o, 'main', 'feature/x')).toBe('https://github.com/o/r/compare/main...feature/x?expand=1');
    expect(githubCompare(o, undefined, 'fix')).toBe('https://github.com/o/r/compare/fix?expand=1');
    expect(githubFile('https://gitlab.com/o/r', 'abc', 'a')).toBeUndefined();
  });
});

describe('autolinks', () => {
  const o = 'git@github.com:o/r.git';
  it('links #n and GH-n to the issue', () => {
    expect(autolinks('Fix login (#12), see GH-7.', o)).toEqual([
      'Fix login (',
      { text: '#12', url: 'https://github.com/o/r/issues/12' },
      '), see ',
      { text: 'GH-7', url: 'https://github.com/o/r/issues/7' },
      '.',
    ]);
    expect(autolinks('#3', o)).toEqual([{ text: '#3', url: 'https://github.com/o/r/issues/3' }]);
  });

  it('leaves words, shas and other hosts alone', () => {
    expect(autolinks('abc#12 x#1 #12ab3f issue#4 &#123; GH-12a #', o)).toEqual([
      'abc#12 x#1 #12ab3f issue#4 &#123; GH-12a #',
    ]);
    expect(autolinks('Fix (#12)', 'https://gitlab.com/o/r')).toEqual(['Fix (#12)']);
    expect(autolinks('Fix (#12)', undefined)).toEqual(['Fix (#12)']);
  });

  it('finds the pull request of a merge or squash subject', () => {
    expect(githubPull(o, 'Merge pull request #12 from o/fix')).toBe('https://github.com/o/r/pull/12');
    expect(githubPull(o, 'Fix login (#34)')).toBe('https://github.com/o/r/pull/34');
    expect(githubPull(o, 'Fix #34 later')).toBeUndefined();
    expect(githubPull('https://gitlab.com/o/r', 'Fix (#34)')).toBeUndefined();
  });
});
