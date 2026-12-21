import { existsSync, mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GraphPage } from '../../../../shared/protocol.js';
import { parseCoAuthors } from './commit.js';
import { parseShortlog, parseTrack, parseWorktrees } from './refs.js';
import { post, remoteSetup, route, tempDir, tempRepo, write } from './testRepo.js';

const head = (sh: (a: string[]) => string) => sh(['rev-parse', 'HEAD']);

describe('fetch, pull, push and checkout', () => {
  it('force pushes a rewritten branch with a lease', async () => {
    const { me, other } = remoteSetup();
    write(me.dir, 'a.txt', 'mine\n');
    me.sh(['commit', '-q', '-am', 'mine']);
    me.sh(['push', '-q']);
    me.sh(['commit', '-q', '--amend', '-m', 'mine again']);
    await expect(post(me.dir, 'push', {})).rejects.toThrow(/rejected/);
    await post(me.dir, 'push-force', {});
    expect(other.sh(['ls-remote', 'origin', 'main']).split('\t')[0]).toBe(head(me.sh));

    other.sh(['pull', '-q']);
    write(other.dir, 'b.txt', 'theirs\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'theirs']);
    other.sh(['push', '-q']);
    me.sh(['commit', '-q', '--amend', '-m', 'mine a third time']);
    await expect(post(me.dir, 'push-force', {})).rejects.toThrow(/stale info/);
    expect(other.sh(['log', '-1', '--format=%s', 'origin/main'])).toBe('theirs');

    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git push --force*)'] } }));
    await expect(post(me.dir, 'push-force', {})).rejects.toThrow('Blocked by the deny rules: git push --force*');
    me.sh(['checkout', '-q', '-b', 'local-only']);
    await expect(post(me.dir, 'push-force', {})).rejects.toThrow('no upstream');
  });

  it('renames a branch and deletes a remote branch behind the deny guard', async () => {
    const { me } = remoteSetup();
    me.sh(['branch', 'side']);
    me.sh(['push', '-q', 'origin', 'side']);
    await post(me.dir, 'rename-branch', { from: 'main', name: 'trunk' });
    expect(me.sh(['branch', '--show-current']).trim()).toBe('trunk');
    await expect(post(me.dir, 'rename-branch', { from: 'trunk', name: 'side' })).rejects.toThrow('already exists');
    await expect(post(me.dir, 'rename-branch', { from: 'trunk', name: 'a..b' })).rejects.toThrow('Not a valid');
    await expect(post(me.dir, 'rename-branch', { from: 'nope', name: 'x' })).rejects.toThrow('No branch nope');
    await expect(post(me.dir, 'delete-remote-branch', { ref: 'origin/nope' })).rejects.toThrow('No remote branch');
    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git push*--delete*)'] } }));
    await expect(post(me.dir, 'delete-remote-branch', { ref: 'origin/side' })).rejects.toThrow(
      'Blocked by the deny rules: git push*--delete*',
    );
    write(me.dir, '.claude/settings.json', '{}');
    await post(me.dir, 'delete-remote-branch', { ref: 'origin/side' });
    expect(me.sh(['ls-remote', '--heads', 'origin'])).not.toContain('refs/heads/side');
    expect(me.sh(['branch', '-r'])).not.toContain('origin/side');
  });

  it('names the local changes that block a checkout and stashes nothing', async () => {
    const { me } = remoteSetup();
    me.sh(['checkout', '-q', '-b', 'other']);
    write(me.dir, 'a.txt', 'other\n');
    me.sh(['commit', '-q', '-am', 'other']);
    me.sh(['checkout', '-q', 'main']);
    const before = head(me.sh);
    write(me.dir, 'a.txt', 'dirty\n');
    await expect(post(me.dir, 'checkout', { ref: 'other' })).rejects.toThrow(
      'Local changes to 1 file block the checkout\na.txt',
    );
    expect(head(me.sh)).toBe(before);
    expect(readFileSync(path.join(me.dir, 'a.txt'), 'utf8')).toBe('dirty\n');
    expect(me.sh(['stash', 'list'])).toBe('');
  });
});

describe('branch, tag, cherry-pick and revert', () => {
  function repo() {
    const r = tempRepo();
    write(r.dir, 'a.txt', '1\n2\n3\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const init = head(r.sh);
    r.sh(['checkout', '-q', '-b', 'side']);
    write(r.dir, 'a.txt', '1\n2\nside\n');
    r.sh(['commit', '-q', '-am', 'side change']);
    const side = head(r.sh);
    r.sh(['checkout', '-q', 'main']);
    return { ...r, init, side };
  }

  it('cherry-picks two commits oldest first in one go', async () => {
    const r = repo();
    r.sh(['checkout', '-q', 'side']);
    write(r.dir, 'b.txt', 'b\n');
    r.sh(['add', 'b.txt']);
    r.sh(['commit', '-q', '-m', 'side two']);
    const two = head(r.sh);
    r.sh(['checkout', '-q', 'main']);
    await post(r.dir, 'cherry-pick', { hashes: [two, r.side] });
    expect(r.sh(['log', '-2', '--format=%s'])).toBe('side two\nside change');
    await expect(post(r.dir, 'cherry-pick', { hashes: [two, r.init] })).rejects.toThrow(/already on the current/);
    await expect(post(r.dir, 'cherry-pick', { hashes: [two] })).rejects.toThrow(/two or more/);
    await expect(post(r.dir, 'cherry-pick', { hashes: ['--abort', two] })).rejects.toThrow(/two or more/);
  });

  it('reverts selected commits newest first and stops on a conflict', async () => {
    const r = repo();
    write(r.dir, 'b.txt', 'b\n');
    r.sh(['add', 'b.txt']);
    r.sh(['commit', '-q', '-m', 'add b']);
    const b = head(r.sh);
    write(r.dir, 'b.txt', 'b2\n');
    r.sh(['commit', '-q', '-am', 'change b']);
    const b2 = head(r.sh);
    await expect(post(r.dir, 'revert-commit', { hashes: [b, r.side] })).rejects.toThrow(/not on the current/);
    await expect(post(r.dir, 'revert-commit', { hashes: [b] })).rejects.toThrow(/two or more/);
    await post(r.dir, 'revert-commit', { hashes: [b, b2] });
    expect(r.sh(['log', '-2', '--format=%s'])).toBe('Revert "add b"\nRevert "change b"');
    expect(existsSync(path.join(r.dir, 'b.txt'))).toBe(false);

    write(r.dir, 'a.txt', '1\n2\nmain\n');
    r.sh(['commit', '-q', '-am', 'main change']);
    write(r.dir, 'a.txt', '1\n2\nmain again\n');
    r.sh(['commit', '-q', '-am', 'main again']);
    const top = head(r.sh);
    await expect(post(r.dir, 'revert-commit', { hashes: [b2, r.sh(['rev-parse', 'HEAD~1'])] })).rejects.toThrow(
      /could not revert/,
    );
    expect((await route<GraphPage>(r.dir, 'graph')).operation).toBe('revert');
    expect(head(r.sh)).toBe(top);
  });

  it('deletes a merged branch, refuses an unmerged one and deletes a tag', async () => {
    const r = repo();
    r.sh(['branch', 'done', r.init]);
    await post(r.dir, 'delete-branch', { name: 'done' });
    expect(r.sh(['branch', '--list', 'done'])).toBe('');
    await expect(post(r.dir, 'delete-branch', { name: 'side' })).rejects.toThrow(
      'Branch side is not fully merged: 1 commit is only on it',
    );
    expect(r.sh(['rev-parse', 'side'])).toBe(r.side);
    await post(r.dir, 'delete-branch', { name: 'side', force: true });
    expect(r.sh(['branch', '--list', 'side'])).toBe('');
    const current = r.sh(['branch', '--show-current']);
    await expect(post(r.dir, 'delete-branch', { name: current, force: true })).rejects.toThrow(/cannot delete branch/i);
    await expect(post(r.dir, 'delete-branch', { name: 'origin/side' })).rejects.toThrow('No branch');
    r.sh(['tag', 'v1', r.init]);
    await post(r.dir, 'delete-tag', { name: 'v1' });
    expect(r.sh(['tag', '--list'])).toBe('');
    await expect(post(r.dir, 'delete-tag', { name: 'v1' })).rejects.toThrow('No tag');
  });
});

describe('ignore', () => {
  it('writes the path from the top folder when the project is reached through a link', async () => {
    const { dir } = tempRepo();
    mkdirSync(path.join(dir, 'sub'));
    const link = path.join(tempDir(), 'link');
    symlinkSync(dir, link);
    await post(link, 'ignore', { paths: ['sub/notes.txt'] });
    await post(path.join(link, 'sub'), 'ignore', { paths: ['other.txt'] });
    expect(readFileSync(path.join(dir, '.gitignore'), 'utf8')).toBe('/sub/notes.txt\n/sub/other.txt\n');
  });
});

describe('undo commit', () => {
  it('refuses a pushed, root or merge commit, a moved HEAD and a denied reset', async () => {
    const { me } = remoteSetup();
    write(me.dir, 'a.txt', 'pushed\n');
    me.sh(['commit', '-q', '-am', 'pushed']);
    me.sh(['push', '-q']);
    await expect(post(me.dir, 'undo-commit', {})).rejects.toThrow('already pushed');
    const root = tempRepo();
    write(root.dir, 'a.txt', 'one\n');
    root.sh(['add', '.']);
    root.sh(['commit', '-q', '-m', 'init']);
    await expect(post(root.dir, 'undo-commit', {})).rejects.toThrow('first commit');

    me.sh(['checkout', '-q', '-b', 'side']);
    write(me.dir, 'b.txt', 'b\n');
    me.sh(['add', '.']);
    me.sh(['commit', '-q', '-m', 'side']);
    me.sh(['checkout', '-q', 'main']);
    write(me.dir, 'a.txt', 'two\n');
    me.sh(['commit', '-q', '-am', 'main']);
    me.sh(['merge', '-q', '--no-edit', 'side']);
    await expect(post(me.dir, 'undo-commit', {})).rejects.toThrow('merge commit');

    me.sh(['reset', '-q', '--hard', 'HEAD~1']);
    await expect(post(me.dir, 'undo-commit', { hash: 'abc123' })).rejects.toThrow('HEAD has moved');
    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git reset*)'] } }));
    await expect(post(me.dir, 'undo-commit', {})).rejects.toThrow('Blocked by the deny rules: git reset*');
    expect(me.sh(['log', '-1', '--format=%s'])).toBe('main');
  });
});

describe('amend', () => {
  it('amends an unpushed commit, refuses a pushed one and obeys the deny rules', async () => {
    const { me } = remoteSetup();
    write(me.dir, 'a.txt', 'two\n');
    me.sh(['commit', '-q', '-am', 'local']);
    write(me.dir, 'b.txt', 'b\n');
    me.sh(['add', 'b.txt']);
    await post(me.dir, 'commit', { message: 'local amended', amend: true });
    expect(me.sh(['log', '--format=%s'])).toBe('local amended\ninit');
    expect(me.sh(['show', '--name-only', '--format=', 'HEAD'])).toBe('a.txt\nb.txt');
    await post(me.dir, 'commit', { message: 'reworded', amend: true });
    expect(me.sh(['log', '--format=%s'])).toBe('reworded\ninit');

    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git commit --amend*)'] } }));
    await expect(post(me.dir, 'commit', { message: 'x', amend: true })).rejects.toThrow(
      'Blocked by the deny rules: git commit --amend*',
    );
    me.sh(['push', '-q']);
    await expect(post(me.dir, 'commit', { message: 'x', amend: true })).rejects.toThrow('already pushed');
    expect(me.sh(['log', '-1', '--format=%s'])).toBe('reworded');
  });
});

describe('reset', () => {
  it('moves the branch soft or mixed, refuses hard and obeys the deny rules', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const base = head(r.sh);
    write(r.dir, 'a.txt', 'two\n');
    r.sh(['commit', '-q', '-am', 'two']);
    await post(r.dir, 'reset', { mode: 'soft', hash: base });
    expect(r.sh(['log', '-1', '--format=%s'])).toBe('init');
    expect(r.sh(['status', '--porcelain'])).toBe('M  a.txt');
    r.sh(['commit', '-q', '-m', 'two']);
    await post(r.dir, 'reset', { mode: 'mixed', hash: base });
    expect(r.sh(['log', '-1', '--format=%s'])).toBe('init');
    expect(r.sh(['status', '--porcelain'])).toBe('M a.txt');
    await expect(post(r.dir, 'reset', { mode: 'hard', hash: base })).rejects.toThrow('soft or mixed');
    await expect(post(r.dir, 'reset', { mode: 'soft', hash: '--hard' })).rejects.toThrow('Pick a commit');
    mkdirSync(path.join(r.dir, '.claude'));
    write(r.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git reset*)'] } }));
    await expect(post(r.dir, 'reset', { mode: 'soft', hash: base })).rejects.toThrow(
      'Blocked by the deny rules: git reset*',
    );
  });
});

describe('restore file', () => {
  it('restores a file from a commit or its parent, staged, and obeys the deny rules', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    write(r.dir, 'b.txt', 'b\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const base = head(r.sh);
    write(r.dir, 'a.txt', 'two\n');
    r.sh(['rm', '-q', 'b.txt']);
    r.sh(['commit', '-q', '-am', 'two']);
    const gone = head(r.sh);
    await post(r.dir, 'restore-file', { hash: base, path: 'a.txt' });
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('one\n');
    await post(r.dir, 'restore-file', { hash: gone, path: 'b.txt' });
    expect(r.sh(['status', '--porcelain'])).toBe('M  a.txt\nA  b.txt');
    await expect(post(r.dir, 'restore-file', { hash: base, path: 'c.txt' })).rejects.toThrow('c.txt is not in');
    mkdirSync(path.join(r.dir, '.claude'));
    write(r.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git checkout*)'] } }));
    await expect(post(r.dir, 'restore-file', { hash: base, path: 'b.txt' })).rejects.toThrow(
      'Blocked by the deny rules: git checkout*',
    );
  });
});

describe('refs', () => {
  it('parses track, worktree and shortlog output', () => {
    expect(parseTrack('ahead 2, behind 3')).toEqual({ ahead: 2, behind: 3 });
    expect(parseTrack('gone')).toEqual({ ahead: 0, behind: 0, gone: true });
    expect(parseWorktrees('worktree /r\nHEAD abc\ndetached\n\n', '/r')).toEqual([
      { path: '/r', hash: 'abc', current: true },
    ]);
    expect(parseShortlog('    3\tA B <a@b>\n')).toEqual([{ name: 'A B', email: 'a@b', commits: 3 }]);
    expect(parseCoAuthors('A B <a@b>\nNo Mail\n')).toEqual([
      { name: 'A B', email: 'a@b' },
      { name: 'No Mail', email: '' },
    ]);
    expect(parseCoAuthors('')).toEqual([]);
  });
});

describe('stage hunk', () => {
  it('stages only the given text, and refuses untracked, conflicted and denied files', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'a\nb\nc\nd\ne\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, 'a.txt', 'a\nB\nc\nd\nE\n');
    await post(r.dir, 'stage-hunk', { path: 'a.txt', content: 'a\nB\nc\nd\ne\n' });
    expect(r.sh(['diff', '--cached', '-U0', '--', 'a.txt']).split('\n').slice(-2)).toEqual(['-b', '+B']);
    expect(r.sh(['diff', '-U0', '--', 'a.txt']).split('\n').slice(-2)).toEqual(['-e', '+E']);
    expect(await route(r.dir, 'file', { rev: 'INDEX', path: 'a.txt' })).toMatchObject({ content: 'a\nB\nc\nd\ne\n' });
    write(r.dir, 'new.txt', 'x\n');
    await expect(post(r.dir, 'stage-hunk', { path: 'new.txt', content: 'x\n' })).rejects.toThrow('not tracked');
    r.sh(['checkout', '-q', '-b', 'side']);
    r.sh(['commit', '-q', '-am', 'side']);
    r.sh(['checkout', '-q', 'main']);
    write(r.dir, 'a.txt', 'a\nb\nc\nd\nX\n');
    r.sh(['commit', '-q', '-am', 'main']);
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    await expect(post(r.dir, 'stage-hunk', { path: 'a.txt', content: 'a\n' })).rejects.toThrow('has conflicts');
    r.sh(['merge', '--abort']);
    write(r.dir, 'a.txt', 'a\nb\nc\nd\nY\n');
    mkdirSync(path.join(r.dir, '.claude'));
    write(r.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git update-index*)'] } }));
    await expect(post(r.dir, 'stage-hunk', { path: 'a.txt', content: 'a\n' })).rejects.toThrow(
      'Blocked by the deny rules: git update-index*',
    );
  });
});

describe('remotes', () => {
  it('deletes gone branches, keeping the current one and any held by a worktree', async () => {
    const { me, other } = remoteSetup();
    for (const b of ['cur', 'held', 'old', 'live']) {
      me.sh(['push', '-q', 'origin', `main:${b}`]);
      me.sh(['branch', '-q', '--track', b, `origin/${b}`]);
    }
    other.sh(['fetch', '-q']);
    other.sh(['push', '-q', 'origin', '--delete', 'cur', 'held', 'old']);
    me.sh(['fetch', '-q', '--prune']);
    me.sh(['checkout', '-q', 'cur']);
    me.sh(['worktree', 'add', '-q', path.join(tempDir(), 'held'), 'held']);
    const res = await post<{ ok: true; deleted: string[] }>(me.dir, 'delete-gone', {});
    expect(res.deleted).toEqual(['old']);
    expect(me.sh(['branch', '--format=%(refname:short)']).split('\n').sort()).toEqual(['cur', 'held', 'live', 'main']);
  });
});
