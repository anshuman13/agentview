import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitCommitDetail, GitRefs } from '../../../../shared/protocol.js';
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

  it('names and restores the files of a stash from a subfolder', async () => {
    const r = tempRepo();
    const sub = path.join(r.dir, 'sub');
    mkdirSync(sub);
    write(r.dir, 'a.txt', 'root\n');
    write(sub, 'a.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, 'loose.txt', 'root\n');
    write(sub, 'a.txt', 'two\n');
    write(sub, 'new.txt', 'new\n');
    r.sh(['stash', 'push', '-q', '-u']);
    const { files } = await route<GitCommitDetail>(sub, 'details', { hash: r.sh(['rev-parse', 'stash@{0}']) });
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'M'],
      ['new.txt', '?'],
    ]);
    for (const f of files) await post(sub, 'stash-file', { ref: 'stash@{0}', path: f.path });
    expect(r.sh(['status', '--porcelain'])).toBe('M  sub/a.txt\nA  sub/new.txt');
    expect(readFileSync(path.join(sub, 'a.txt'), 'utf8')).toBe('two\n');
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

  // Three entries, `ours` in the middle, as when an agent in a worktree stashes after a pull.
  function kept() {
    const r = stashed();
    const [ours, oldest] = r.sh(['stash', 'list', '--format=%H']).split('\n');
    write(r.dir, 'a.txt', 'third\n');
    r.sh(['stash', 'push', '-q', '-m', 'third']);
    const newest = r.sh(['rev-parse', 'stash@{0}']);
    return { ...r, ours, oldest, newest, list: () => r.sh(['stash', 'list', '--format=%H']).split('\n') };
  }

  it('drops the entry with a hash while a newer one lies on top', async () => {
    const r = kept();
    await post(r.dir, 'stash-drop', { hash: r.ours });
    expect(r.list()).toEqual([r.newest, r.oldest]);
    // git reads the list as its own.
    expect(r.sh(['stash', 'list', '--format=%gs'])).toBe('On main: third\nOn main: first');
    expect(r.sh(['reflog', 'show', '--format=%H', 'refs/stash']).split('\n')).toEqual([r.newest, r.oldest]);
    r.sh(['stash', 'pop', '-q']);
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('third\n');
    await post(r.dir, 'stash-drop', { hash: r.oldest });
    expect(r.sh(['stash', 'list'])).toBe('');
  });

  it('drops the top entry by its hash, and the next one takes its place', async () => {
    const r = kept();
    r.sh(['pack-refs', '--all']);
    await post(r.dir, 'stash-drop', { hash: r.newest });
    expect(r.list()).toEqual([r.ours, r.oldest]);
    expect(r.sh(['rev-parse', 'refs/stash'])).toBe(r.ours);
  });

  it('refuses a hash that is gone, and drops nothing', async () => {
    const r = kept();
    r.sh(['stash', 'drop', '-q', 'stash@{1}']);
    await expect(post(r.dir, 'stash-drop', { hash: r.ours })).rejects.toThrow('no longer in the stash');
    expect(r.list()).toEqual([r.newest, r.oldest]);
    r.sh(['stash', 'clear']);
    await expect(post(r.dir, 'stash-drop', { hash: r.ours })).rejects.toThrow('no longer in the stash');
  });

  it('drops nothing by hash while another git holds the stash, or against a deny rule', async () => {
    const r = kept();
    write(r.dir, '.git/refs/stash.lock', '');
    await expect(post(r.dir, 'stash-drop', { hash: r.ours })).rejects.toThrow('Another git command');
    expect(existsSync(path.join(r.dir, '.git/refs/stash.lock'))).toBe(true);
    rmSync(path.join(r.dir, '.git/refs/stash.lock'));
    mkdirSync(path.join(r.dir, '.claude'));
    write(r.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git stash drop*)'] } }));
    await expect(post(r.dir, 'stash-drop', { hash: r.ours })).rejects.toThrow('Blocked by the deny rules');
    expect(r.list()).toEqual([r.newest, r.ours, r.oldest]);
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
