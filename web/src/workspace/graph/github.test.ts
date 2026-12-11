import { describe, expect, it } from 'bun:test';
import { githubCommit, githubRepo } from './github';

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
});
