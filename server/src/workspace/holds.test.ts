import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { changedSettings, holdsOf, holdsText, mergedPr } from './holds.js';
import { sh, withoutPaseo } from './testRepo.js';
import { removeHelperWorktree, removeMergedHelper, removeTaskTree } from './worktrees.js';

let merged: { number: number; headRefOid: string; commits: { oid: string }[] }[] = [];
withoutPaseo(() => JSON.stringify(merged));
afterEach(() => {
  merged = [];
});

function setup(at = '../wt') {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'holds-')));
  const repo = path.join(root, 'shop');
  sh(root, 'init', '-q', '-b', 'main', repo);
  writeFileSync(path.join(repo, '.gitignore'), '.env\n.claude/\n');
  sh(repo, 'add', '.');
  sh(repo, 'commit', '-qm', 'Start');
  writeFileSync(path.join(repo, '.env'), 'KEY=1');
  const dir = path.join(repo, at);
  sh(repo, 'worktree', 'add', '-q', '-b', 'fix', dir);
  writeFileSync(path.join(dir, '.env'), 'KEY=1');
  const commit = (subject: string) => {
    sh(dir, 'commit', '-q', '--allow-empty', '-m', subject);
    return sh(dir, 'rev-parse', 'HEAD').trim();
  };
  return { repo, dir, commit };
}

describe('holdsOf', () => {
  it('holds nothing when all of it is on the default branch', async () => {
    const { repo, dir, commit } = setup();
    commit('One');
    sh(repo, 'merge', '-q', '--ff-only', 'fix');
    expect(await holdsOf(repo, dir, false, 0)).toEqual({});
  });

  it('names an open worktree and files not committed', async () => {
    const { repo, dir } = setup();
    expect(await holdsOf(repo, dir, true, 0)).toEqual({ inUse: true });
    const holds = await holdsOf(repo, dir, false, 2);
    expect(holds).toEqual({ files: 2 });
    expect(holdsText(holds)).toBe('This worktree still holds 2 files not committed');
  });

  it('counts commits only on this Mac, and not those that are pushed', async () => {
    const { repo, dir, commit } = setup();
    commit('Pushed');
    sh(dir, 'update-ref', 'refs/remotes/origin/fix', 'HEAD');
    expect(await holdsOf(repo, dir, false, 0)).toEqual({});
    commit('Here');
    expect(await holdsOf(repo, dir, false, 0)).toEqual({ commits: 1 });
  });

  it('counts commits on no branch apart from those on one', async () => {
    const { repo, dir, commit } = setup();
    commit('On fix');
    sh(dir, 'checkout', '-q', '--detach');
    commit('On nothing');
    expect(await holdsOf(repo, dir, false, 0)).toEqual({ commits: 1, noBranch: 1 });
  });

  it('names a changed .env, and one that is only there', async () => {
    const { repo, dir } = setup();
    writeFileSync(path.join(dir, '.env'), 'KEY=2');
    const holds = await holdsOf(repo, dir, false, 0);
    expect(holds).toEqual({ settings: ['.env'] });
    expect(holdsText(holds)).toBe('This worktree still holds a changed .env');
  });

  it('takes a merged pull request for its own commits and not for a new branch with its name', async () => {
    const { repo, dir, commit } = setup();
    const oid = commit('Squashed on GitHub');
    merged = [{ number: 7, headRefOid: oid, commits: [{ oid }] }];
    expect(await holdsOf(repo, dir, false, 0)).toEqual({});
    expect(await mergedPr(dir)).toBe(7);
    sh(dir, 'reset', '-q', '--hard', 'main');
    commit('New work');
    expect(await holdsOf(repo, dir, false, 0)).toEqual({ commits: 1 });
    expect(await mergedPr(dir)).toBeUndefined();
  });
});

describe('a changed .env', () => {
  it('keeps the worktree of a build task and of a helper', async () => {
    const task = setup();
    const tree = { dir: task.dir, branch: 'fix', cwd: task.dir };
    writeFileSync(path.join(task.dir, '.env'), 'KEY=2');
    expect(await removeTaskTree(task.repo, tree)).toBe(false);
    writeFileSync(path.join(task.dir, '.env'), 'KEY=1');
    expect(await removeTaskTree(task.repo, tree)).toBe(true);

    const helper = setup('.claude/worktrees/one');
    const w = { path: helper.dir, branch: 'fix' };
    writeFileSync(path.join(helper.dir, '.env'), 'KEY=2');
    expect(await changedSettings(helper.repo, helper.dir)).toEqual(['.env']);
    expect(await removeMergedHelper(helper.repo, w)).toBe(false);
    await removeHelperWorktree(w);
    expect(existsSync(helper.dir)).toBe(true);
  });
});
