import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { post, remoteSetup, write } from './testRepo.js';

describe('rewrite', () => {
  function local() {
    const { me } = remoteSetup();
    for (const n of ['one', 'two', 'three']) {
      write(me.dir, `${n}.txt`, `${n}\n`);
      me.sh(['add', '.']);
      me.sh(['commit', '-q', '-m', n]);
    }
    const hash = (subject: string) => me.sh(['log', '--format=%H', `--grep=^${subject}$`]);
    return { me, hash };
  }

  it('squashes selected commits into the oldest, refusing a gap and a pushed commit', async () => {
    const { me, hash } = local();
    write(me.dir, 'four.txt', 'four\n');
    me.sh(['add', '.']);
    me.sh(['commit', '-q', '-m', 'four']);
    await expect(post(me.dir, 'rewrite', { op: 'squash', hashes: [hash('four'), hash('two')] })).rejects.toThrow(
      'next to each other',
    );
    await expect(post(me.dir, 'rewrite', { op: 'squash', hashes: [hash('one'), hash('init')] })).rejects.toThrow(
      'already pushed',
    );
    await post(me.dir, 'rewrite', { op: 'squash', hashes: [hash('two'), hash('four'), hash('three')] });
    expect(me.sh(['log', '--format=%B---'])).toBe('two\n\nthree\n\nfour\n---\none\n---\ninit\n---');
    expect(me.sh(['show', '--name-only', '--format=', 'HEAD'])).toBe('four.txt\nthree.txt\ntwo.txt');
    expect(me.sh(['status', '--porcelain'])).toBe('');
  });

  it('drops a commit, refuses a pushed one and stops on conflicts', async () => {
    const { me, hash } = local();
    await post(me.dir, 'rewrite', { op: 'drop', hash: hash('two') });
    expect(me.sh(['log', '--format=%s'])).toBe('three\none\ninit');
    expect(me.sh(['ls-files'])).toBe('a.txt\none.txt\nthree.txt');
    await expect(post(me.dir, 'rewrite', { op: 'drop', hash: hash('init') })).rejects.toThrow('already pushed');

    write(me.dir, 'one.txt', 'one\nmore\n');
    me.sh(['commit', '-q', '-am', 'four']);
    await expect(post(me.dir, 'rewrite', { op: 'drop', hash: hash('one') })).rejects.toThrow(
      'Rewriting stopped on conflicts',
    );
    me.sh(['rebase', '--abort']);
    expect(me.sh(['log', '--format=%s'])).toBe('four\nthree\none\ninit');

    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git rebase*)'] } }));
    await expect(post(me.dir, 'rewrite', { op: 'drop', hash: hash('three') })).rejects.toThrow(
      'Blocked by the deny rules: git rebase*',
    );
  });

  it('swaps a commit with its parent, refuses a pushed parent and stops on conflicts', async () => {
    const { me, hash } = local();
    await post(me.dir, 'rewrite', { op: 'swap', hash: hash('three') });
    expect(me.sh(['log', '--format=%s'])).toBe('two\nthree\none\ninit');
    expect(me.sh(['status', '--porcelain'])).toBe('');
    await expect(post(me.dir, 'rewrite', { op: 'swap', hash: hash('one') })).rejects.toThrow('already pushed');

    write(me.dir, 'two.txt', 'two\nmore\n');
    me.sh(['commit', '-q', '-am', 'four']);
    await expect(post(me.dir, 'rewrite', { op: 'swap', hash: hash('four') })).rejects.toThrow(
      'Rewriting stopped on conflicts',
    );
    expect(me.sh(['status'])).toContain('rebase');
  });

  it('refuses pushed commits, merges, a dirty tree and denied rebases', async () => {
    const { me, hash } = local();
    await expect(post(me.dir, 'rewrite', { op: 'reword', hash: hash('init'), message: 'x' })).rejects.toThrow(
      'already pushed',
    );
    await expect(post(me.dir, 'rewrite', { op: 'squash', hash: hash('one') })).rejects.toThrow('already pushed');
    write(me.dir, 'three.txt', 'dirty\n');
    await expect(post(me.dir, 'rewrite', { op: 'squash', hash: hash('three') })).rejects.toThrow('stash your changes');
    me.sh(['checkout', '-q', '--', '.']);

    me.sh(['checkout', '-q', '-b', 'side', 'HEAD~1']);
    write(me.dir, 'side.txt', 'side\n');
    me.sh(['add', '.']);
    me.sh(['commit', '-q', '-m', 'side']);
    me.sh(['checkout', '-q', 'main']);
    me.sh(['merge', '-q', '--no-edit', 'side']);
    await expect(post(me.dir, 'rewrite', { op: 'reword', hash: hash('two'), message: 'x' })).rejects.toThrow(
      'A merge between',
    );
    await expect(post(me.dir, 'rewrite', { op: 'reword', hash: 'HEAD', message: 'x' })).rejects.toThrow('merge commit');

    me.sh(['reset', '-q', '--hard', 'HEAD~1']);
    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git rebase*)'] } }));
    await expect(post(me.dir, 'rewrite', { op: 'squash', hash: hash('three') })).rejects.toThrow(
      'Blocked by the deny rules: git rebase*',
    );
    expect(me.sh(['log', '--format=%s'])).toBe('three\ntwo\none\ninit');
  });
});
