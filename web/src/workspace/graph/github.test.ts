import { describe, expect, it } from 'bun:test';
import { autolinks, githubBranch, githubCompare, githubFile, githubRepo } from './github';

describe('githubRepo', () => {
  it('reads https, ssh and scp-like GitHub remotes', () => {
    expect(githubRepo('https://github.com/o/r.git')).toBe('https://github.com/o/r');
    expect(githubRepo('https://token@github.com/o/r')).toBe('https://github.com/o/r');
    expect(githubRepo('git@github.com:o/my.repo.git')).toBe('https://github.com/o/my.repo');
    expect(githubRepo('ssh://git@github.com/o/r.git')).toBe('https://github.com/o/r');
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

  it('leaves words, shas and other hosts alone', () => {
    expect(autolinks('abc#12 x#1 #12ab3f issue#4 &#123; GH-12a #', o)).toEqual([
      'abc#12 x#1 #12ab3f issue#4 &#123; GH-12a #',
    ]);
    expect(autolinks('Fix (#12)', 'https://gitlab.com/o/r')).toEqual(['Fix (#12)']);
    expect(autolinks('Fix (#12)', undefined)).toEqual(['Fix (#12)']);
  });
});
