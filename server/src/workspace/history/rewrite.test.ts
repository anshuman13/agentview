import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitReflog, GraphPage } from '../../../../shared/protocol.js';
import { post, remoteSetup, route, write } from './testRepo.js';

describe('rewrite', () => {
  // On top of pushed `init`: three local commits one, two, three.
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

  it('squashes a commit into its parent', async () => {
    const { me, hash } = local();
    expect((await route<GraphPage>(me.dir, 'graph')).local).toEqual(['three', 'two', 'one'].map(hash));
    await post(me.dir, 'rewrite', { op: 'squash', hash: hash('two') });
    expect(me.sh(['log', '--format=%B---'])).toBe('three\n---\none\n\ntwo\n---\ninit\n---');
    expect(me.sh(['show', '--name-only', '--format=', 'HEAD~1'])).toBe('one.txt\ntwo.txt');
  });

  it('fixes up a commit into its parent, keeping the parent message', async () => {
    const { me, hash } = local();
    const tree = me.sh(['rev-parse', 'HEAD^{tree}']);
    await post(me.dir, 'rewrite', { op: 'fixup', hash: hash('two') });
    expect(me.sh(['log', '--format=%B---'])).toBe('three\n---\none\n---\ninit\n---');
    expect(me.sh(['rev-parse', 'HEAD^{tree}'])).toBe(tree);
    await expect(post(me.dir, 'rewrite', { op: 'fixup', hash: hash('one') })).rejects.toThrow('already pushed');
  });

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

  it('rewords a commit with the given message', async () => {
    const { me, hash } = local();
    await post(me.dir, 'rewrite', { op: 'reword', hash: hash('one'), message: 'first\n\nwith $body `x`' });
    expect(me.sh(['log', '--format=%B---'])).toBe('three\n---\ntwo\n---\nfirst\n\nwith $body `x`\n---\ninit\n---');
    expect(me.sh(['status', '--porcelain'])).toBe('');
  });

  it('stops at a commit to edit, amends it and replays the rest', async () => {
    const { me, hash } = local();
    await expect(post(me.dir, 'rewrite', { op: 'edit', hash: hash('init') })).rejects.toThrow('already pushed');
    await post(me.dir, 'rewrite', { op: 'edit', hash: hash('two') });
    const page = await route<GraphPage>(me.dir, 'graph');
    expect(page.operation).toBe('rebase');
    expect(page.editing).toEqual({ sha: hash('two').slice(0, 7), subject: 'two' });
    expect(me.sh(['status', '--porcelain'])).toBe('');
    write(me.dir, 'two.txt', 'two\nedited\n');
    me.sh(['add', '.']);
    await post(me.dir, 'commit', { message: 'two edited', amend: true });
    await post(me.dir, 'rebase-continue', {});
    expect((await route<GraphPage>(me.dir, 'graph')).operation).toBeUndefined();
    expect(me.sh(['log', '--format=%s'])).toBe('three\ntwo edited\none\ninit');
    expect(me.sh(['show', 'HEAD~1:two.txt'])).toBe('two\nedited');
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

  it('finds a dropped commit in the reflog and recovers it on a branch', async () => {
    const { me, hash } = local();
    const two = hash('two');
    await post(me.dir, 'rewrite', { op: 'drop', hash: two });
    const page = await route<GitReflog>(me.dir, 'reflog');
    expect(page.entries[0]).toMatchObject({ selector: 'HEAD@{0}', action: expect.stringContaining('rebase') });
    expect(page.entries.map((e) => e.hash)).toContain(two);
    const at = page.entries.find((e) => e.hash === two)?.hash ?? '';
    await post(me.dir, 'create-branch', { name: 'found', at });
    expect(me.sh(['log', '--format=%s', 'found'])).toBe('two\none\ninit');
    const paged = await route<GitReflog>(me.dir, 'reflog', { skip: '1', limit: '2' });
    expect(paged.entries.map((e) => e.selector)).toEqual(['HEAD@{1}', 'HEAD@{2}']);
    expect(paged.more).toBe(true);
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
