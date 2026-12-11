import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { gitEnv } from '../../../../testing.js';
import { denied, denyPatterns, guardedGit, matches } from './guard.js';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'agentview-guard-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const settings = (dir: string, deny: unknown) => {
  mkdirSync(path.join(dir, '.claude'), { recursive: true });
  writeFileSync(path.join(dir, '.claude/settings.json'), JSON.stringify({ permissions: { deny } }));
};

describe('matches', () => {
  it('treats * as anything and :* as a prefix', () => {
    expect(matches('git reset --hard*', 'git reset --hard')).toBe(true);
    expect(matches('git reset --hard*', 'git reset --hard HEAD~1')).toBe(true);
    expect(matches('git reset --hard*', 'git reset --soft HEAD~1')).toBe(false);
    expect(matches('git push:*', 'git push origin main')).toBe(true);
    expect(matches('git push -f*', 'git push origin main')).toBe(false);
    expect(matches('git log (x)', 'git log (x)')).toBe(true);
    expect(matches('git log', 'git log -p')).toBe(false);
  });
});

describe('denyPatterns', () => {
  it('reads git patterns from the repo and the user settings', () => {
    const repo = path.join(root, 'both');
    const home = path.join(root, 'home');
    settings(repo, ['Bash(git reset --hard*)', 'Bash(curl *)', 'Read(x)']);
    settings(home, ['Bash(git push --force*)']);
    expect(denyPatterns(repo, home)).toEqual(['git reset --hard*', 'git push --force*']);
    expect(denied(repo, ['push', '--force', 'origin'], home)).toBe('git push --force*');
    expect(denied(repo, ['push', 'origin'], home)).toBeUndefined();
  });

  it('gives none without settings files or with a broken one', () => {
    const repo = path.join(root, 'none');
    mkdirSync(path.join(repo, '.claude'), { recursive: true });
    writeFileSync(path.join(repo, '.claude/settings.json'), '{');
    expect(denyPatterns(repo, path.join(root, 'nohome'))).toEqual([]);
  });
});

describe('guardedGit', () => {
  it('refuses a denied command and leaves the repo unchanged', async () => {
    const repo = path.join(root, 'repo');
    const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: gitEnv() }).toString().trim();
    mkdirSync(repo);
    sh('init', '-q', '-b', 'main');
    sh('config', 'user.name', 't');
    sh('config', 'user.email', 't@t');
    sh('commit', '-q', '--allow-empty', '-m', 'one');
    sh('commit', '-q', '--allow-empty', '-m', 'two');
    settings(repo, ['Bash(git reset --hard*)']);
    const head = sh('rev-parse', 'HEAD');
    const home = path.join(root, 'nohome');
    await expect(guardedGit(repo, ['reset', '--hard', 'HEAD~1'], home)).rejects.toThrow(
      'Blocked by the deny rules: git reset --hard*',
    );
    expect(sh('rev-parse', 'HEAD')).toBe(head);
    await guardedGit(repo, ['tag', 'ok'], home);
    expect(sh('tag')).toBe('ok');
  });
});
