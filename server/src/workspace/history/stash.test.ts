import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitRefs } from '../../../../shared/protocol.js';
import { post, route, tempRepo, write } from './testRepo.js';

describe('stashes and the deny guard', () => {
  function stashed() {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, 'a.txt', 'first\n');
    r.sh(['stash', 'push', '-q', '-m', 'first']);
    write(r.dir, 'a.txt', 'second\n');
    write(r.dir, 'new.txt', 'new\n');
    r.sh(['stash', 'push', '-q', '-u', '-m', 'second']);
    return r;
  }

  it('lists stashes with their files, applies, pops and drops', async () => {
    const r = stashed();
    const { stashes } = await route<GitRefs>(r.dir, 'refs');
    expect(stashes.map((s) => [s.ref, s.subject])).toEqual([
      ['stash@{0}', 'On main: second'],
      ['stash@{1}', 'On main: first'],
    ]);
    expect(stashes[0].files.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'M'],
      ['new.txt', '?'],
    ]);
    const [top] = stashes;
    const file = (rev: string, p: string) => route<{ content: string }>(r.dir, 'file', { rev, path: p });
    expect((await file(top.hash, 'a.txt')).content).toBe('second\n');
    expect((await file(`${top.hash}^1`, 'a.txt')).content).toBe('one\n');
    expect((await file(`${top.hash}^3`, 'new.txt')).content).toBe('new\n');
    expect(stashes[1].files.map((f) => f.status)).toEqual(['M']);
    await post(r.dir, 'stash-apply', { ref: 'stash@{1}' });
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('first\n');
    expect(r.sh(['stash', 'list']).split('\n')).toHaveLength(2);
    r.sh(['checkout', '-q', '--', 'a.txt']);
    await post(r.dir, 'stash-pop', { ref: 'stash@{0}' });
    expect(readFileSync(path.join(r.dir, 'new.txt'), 'utf8')).toBe('new\n');
    expect(r.sh(['stash', 'list']).split('\n')).toHaveLength(1);
    await post(r.dir, 'stash-drop', { ref: 'stash@{0}' });
    expect(r.sh(['stash', 'list'])).toBe('');
    await expect(post(r.dir, 'stash-drop', { ref: 'HEAD' })).rejects.toThrow('stash@');
  });

  it('keeps a stash whose pop conflicts and says so', async () => {
    const r = stashed();
    write(r.dir, 'a.txt', 'committed\n');
    r.sh(['commit', '-q', '-am', 'change a']);
    await expect(post(r.dir, 'stash-pop', { ref: 'stash@{1}' })).rejects.toThrow(
      'Applying stash@{1} stopped on conflicts; the stash is kept',
    );
    expect(r.sh(['stash', 'list']).split('\n')).toHaveLength(2);
    expect(r.sh(['diff', '--name-only', '--diff-filter=U'])).toBe('a.txt');
  });

  it('creates a branch from a stash at its base, restoring and dropping it', async () => {
    const r = stashed();
    const base = r.sh(['rev-parse', 'HEAD']);
    write(r.dir, 'a.txt', 'dirty\n');
    await expect(post(r.dir, 'stash-branch', { name: 'from-stash', ref: 'stash@{1}' })).rejects.toThrow(
      'Commit or stash',
    );
    expect(r.sh(['branch', '--list', 'from-stash'])).toBe('');
    r.sh(['checkout', '-q', '--', 'a.txt']);
    r.sh(['commit', '-q', '--allow-empty', '-m', 'later']);
    await expect(post(r.dir, 'stash-branch', { name: 'bad..name', ref: 'stash@{1}' })).rejects.toThrow(
      'Not a valid branch name',
    );
    await post(r.dir, 'stash-branch', { name: 'from-stash', ref: 'stash@{1}' });
    expect(r.sh(['branch', '--show-current'])).toBe('from-stash');
    expect(r.sh(['rev-parse', 'HEAD'])).toBe(base);
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('first\n');
    expect(r.sh(['stash', 'list', '--format=%s'])).toBe('On main: second');
  });

  it('renames a stash, listing it first with the same commit', async () => {
    const r = stashed();
    const sha = r.sh(['rev-parse', 'stash@{1}']);
    await expect(post(r.dir, 'stash-rename', { ref: 'stash@{1}', message: '  ' })).rejects.toThrow('message');
    await post(r.dir, 'stash-rename', { ref: 'stash@{1}', message: 'renamed' });
    const { stashes } = await route<GitRefs>(r.dir, 'refs');
    expect(stashes.map((s) => [s.ref, s.subject])).toEqual([
      ['stash@{0}', 'renamed'],
      ['stash@{1}', 'On main: second'],
    ]);
    expect(r.sh(['rev-parse', 'stash@{0}'])).toBe(sha);
  });

  it('restores one tracked or untracked file from a stash and keeps the stash', async () => {
    const r = stashed();
    const list = r.sh(['stash', 'list']);
    await post(r.dir, 'stash-file', { ref: 'stash@{1}', path: 'a.txt' });
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('first\n');
    await post(r.dir, 'stash-file', { ref: 'stash@{0}', path: 'new.txt' });
    expect(readFileSync(path.join(r.dir, 'new.txt'), 'utf8')).toBe('new\n');
    expect(r.sh(['status', '--porcelain'])).toBe('M  a.txt\nA  new.txt');
    await expect(post(r.dir, 'stash-file', { ref: 'stash@{1}', path: 'new.txt' })).rejects.toThrow(
      'new.txt is not in stash@{1}',
    );
    await expect(post(r.dir, 'stash-file', { ref: 'HEAD', path: 'a.txt' })).rejects.toThrow('stash@');
    expect(r.sh(['stash', 'list'])).toBe(list);
  });

  it('stashes all changes, with untracked files, or one path', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    write(r.dir, 'b.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const status = () => r.sh(['status', '--porcelain']);

    write(r.dir, 'a.txt', 'two\n');
    write(r.dir, 'new.txt', 'new\n');
    await post(r.dir, 'stash-push', { message: 'tracked only' });
    expect(status()).toBe('?? new.txt');
    expect(r.sh(['stash', 'list', '--format=%s'])).toBe('On main: tracked only');

    await post(r.dir, 'stash-push', { untracked: true });
    expect(status()).toBe('');
    expect(r.sh(['stash', 'show', '--include-untracked', '--name-only', 'stash@{0}'])).toBe('new.txt');

    write(r.dir, 'a.txt', 'three\n');
    write(r.dir, 'b.txt', 'three\n');
    await post(r.dir, 'stash-push', { message: 'just a', paths: ['a.txt'] });
    expect(status()).toBe('M b.txt');
    expect(r.sh(['stash', 'show', '--name-only', 'stash@{0}'])).toBe('a.txt');
    expect(r.sh(['stash', 'list']).split('\n')).toHaveLength(3);
  });

  it('stashes only the staged changes', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    write(r.dir, 'b.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, 'a.txt', 'two\n');
    write(r.dir, 'b.txt', 'two\n');
    r.sh(['add', 'a.txt']);
    await expect(post(r.dir, 'stash-push', { staged: true, untracked: true })).rejects.toThrow('together');
    await post(r.dir, 'stash-push', { staged: true, message: 'staged part' });
    expect(r.sh(['status', '--porcelain'])).toBe('M b.txt');
    expect(r.sh(['stash', 'show', '--name-only', 'stash@{0}'])).toBe('a.txt');
    expect(r.sh(['stash', 'list', '--format=%s'])).toBe('On main: staged part');
  });

  it('refuses a denied command and leaves the repo unchanged', async () => {
    const r = stashed();
    mkdirSync(path.join(r.dir, '.claude'));
    write(r.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git stash drop*)'] } }));
    await expect(post(r.dir, 'stash-drop', { ref: 'stash@{0}' })).rejects.toThrow(
      'Blocked by the deny rules: git stash drop*',
    );
    expect(r.sh(['stash', 'list']).split('\n')).toHaveLength(2);
  });
});
