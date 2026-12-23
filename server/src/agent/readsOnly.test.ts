import { describe, expect, it } from 'bun:test';
import { readsOnly } from './readsOnly.js';

describe('readsOnly', () => {
  it('takes the commands an agent looks around with', () => {
    for (const c of [
      'cd src && ls; git status',
      'git -C /work/shop log --oneline -5 2>/dev/null | head -3',
      'git branch --show-current\ngit remote -v',
      'grep -rn "a" src 2>&1 | sort | uniq -c',
      'gh pr view 12 --json title',
      'echo done > /dev/null',
      'which bun',
    ])
      expect([c, readsOnly(c)]).toEqual([c, true]);
  });
  it('counts anything it does not know as a write', () => {
    for (const c of [
      'touch a',
      'ls; rm a',
      'echo a > b',
      'cat <<E > a\nx\nE',
      'python3 fix.py',
      'bun install',
      'sed -i "" s/a/b/ f',
      'git checkout main',
      'git branch new',
      'git branch -D old',
      'git stash',
      'git worktree add x',
      'git diff --output=a',
      'sort -o a a',
      'uniq a b',
      'gh pr checkout 1',
      'gh pr create',
      'find . -delete',
      'echo $(touch a)',
      '',
    ])
      expect([c, readsOnly(c)]).toEqual([c, false]);
  });
});
