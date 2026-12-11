import { describe, expect, it } from 'bun:test';
import { githubBranch, githubCommit, githubCompare, githubFile, githubRepo } from './github';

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
    expect(githubFile(o, 'abc', 'README.md')).toBe('https://github.com/o/r/blob/abc/README.md');
    expect(githubBranch(o, 'feature/x#2')).toBe('https://github.com/o/r/tree/feature/x%232');
    expect(githubCompare(o, 'main', 'feature/x')).toBe('https://github.com/o/r/compare/main...feature/x?expand=1');
    expect(githubCompare(o, undefined, 'fix')).toBe('https://github.com/o/r/compare/fix?expand=1');
    expect(githubFile('https://gitlab.com/o/r', 'abc', 'a')).toBeUndefined();
  });
});
