import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import type { GitCommitDetail, GitReflog, GitRefs, GraphPage } from '../../../../shared/protocol.js';
import { gitStatus } from '../git.js';
import { parseCoAuthors } from './commit.js';
import { parseShortlog, parseTrack, parseWorktrees } from './refs.js';
import { post, route, tempDir, tempRepo } from './testRepo.js';

// A bare origin with main (init, two); a clone `me` tracking it, and a second clone `other` that pushes ahead.
function remoteSetup() {
  const bare = tempRepo(tempDir(), ['init', '-q', '--bare', '-b', 'main']);
  const me = tempRepo(tempDir(), ['clone', '-q', bare.dir, '.']);
  writeFileSync(path.join(me.dir, 'a.txt'), 'one\n');
  me.sh(['add', '.']);
  me.sh(['commit', '-q', '-m', 'init']);
  me.sh(['push', '-q', '-u', 'origin', 'main']);
  const other = tempRepo(tempDir(), ['clone', '-q', bare.dir, '.']);
  return { bare, me, other };
}

const write = (dir: string, file: string, text: string) => writeFileSync(path.join(dir, file), text);
const head = (sh: (a: string[]) => string) => sh(['rev-parse', 'HEAD']);

describe('fetch, pull, push and checkout', () => {
  it('fetches, pulls fast-forward only and pushes', async () => {
    const { me, other } = remoteSetup();
    write(other.dir, 'b.txt', 'b\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'from other']);
    other.sh(['push', '-q']);

    expect((await route<GraphPage>(me.dir, 'graph')).lastFetch).toBeUndefined();
    await post(me.dir, 'fetch', {});
    const fetched = await route<GraphPage>(me.dir, 'graph');
    expect(fetched.behind).toBe(1);
    expect(Math.abs((fetched.lastFetch ?? 0) - Date.now())).toBeLessThan(60_000);

    await post(me.dir, 'pull', {});
    expect(me.sh(['log', '-1', '--format=%s'])).toBe('from other');

    write(me.dir, 'a.txt', 'mine\n');
    me.sh(['commit', '-q', '-am', 'mine']);
    write(other.dir, 'b.txt', 'theirs\n');
    other.sh(['commit', '-q', '-am', 'theirs']);
    other.sh(['push', '-q']);
    await post(me.dir, 'fetch', { remote: 'origin' });
    await expect(post(me.dir, 'pull', {})).rejects.toThrow(/fast-forward/i);
    expect(me.sh(['log', '-1', '--format=%s'])).toBe('mine');
    await expect(post(me.dir, 'push', {})).rejects.toThrow(/rejected/);

    me.sh(['rebase', '-q', 'origin/main']);
    await post(me.dir, 'push', {});
    expect(other.sh(['ls-remote', 'origin', 'main']).split('\t')[0]).toBe(head(me.sh));
  });

  it('compares HEAD with its upstream for incoming and outgoing commits', async () => {
    const { me, other } = remoteSetup();
    for (const s of ['theirs 1', 'theirs 2']) other.sh(['commit', '-q', '--allow-empty', '-m', s]);
    other.sh(['push', '-q']);
    me.sh(['commit', '-q', '--allow-empty', '-m', 'mine']);
    await post(me.dir, 'fetch', {});
    const up = (await route<GraphPage>(me.dir, 'graph')).upstream ?? '';
    expect(up).toBe('origin/main');
    type Compare = { commits: { subject: string }[] };
    const incoming = await route<Compare>(me.dir, 'compare', { a: 'HEAD', b: up, mode: '2' });
    expect(incoming.commits.map((c) => c.subject)).toEqual(['theirs 2', 'theirs 1']);
    const outgoing = await route<Compare>(me.dir, 'compare', { a: up, b: 'HEAD', mode: '2' });
    expect(outgoing.commits.map((c) => c.subject)).toEqual(['mine']);
  });

  it('pulls a diverged branch with rebase', async () => {
    const { me, other } = remoteSetup();
    write(me.dir, 'a.txt', 'mine\n');
    me.sh(['commit', '-q', '-am', 'mine']);
    write(other.dir, 'b.txt', 'theirs\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'theirs']);
    other.sh(['push', '-q']);
    await expect(post(me.dir, 'pull', {})).rejects.toThrow(/fast-forward/i);
    await post(me.dir, 'pull-rebase', {});
    expect(me.sh(['log', '--format=%s']).split('\n')).toEqual(['mine', 'theirs', 'init']);
    expect((await route<GraphPage>(me.dir, 'graph')).operation).toBeUndefined();
  });

  it('pulls a diverged branch with merge; a conflict leaves the merge', async () => {
    const { me, other } = remoteSetup();
    write(me.dir, 'a.txt', 'mine\n');
    me.sh(['commit', '-q', '-am', 'mine']);
    write(other.dir, 'b.txt', 'theirs\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'theirs']);
    other.sh(['push', '-q']);
    await post(me.dir, 'pull-merge', {});
    expect(me.sh(['rev-list', '--parents', '-n', '1', 'HEAD']).split(' ')).toHaveLength(3);
    expect(me.sh(['show', 'HEAD:b.txt'])).toBe('theirs');

    write(me.dir, 'a.txt', 'mine again\n');
    me.sh(['commit', '-q', '-am', 'mine again']);
    other.sh(['pull', '-q', '--no-rebase']);
    write(other.dir, 'a.txt', 'theirs again\n');
    other.sh(['commit', '-q', '-am', 'theirs again']);
    other.sh(['push', '-q']);
    await expect(post(me.dir, 'pull-merge', {})).rejects.toThrow('Pull with merge stopped on conflicts');
    expect((await route<GraphPage>(me.dir, 'graph')).operation).toBe('merge');
  });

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

  it('pushes the upstream up to a commit and keeps newer commits local', async () => {
    const { me, other } = remoteSetup();
    for (const s of ['one', 'two', 'three']) me.sh(['commit', '-q', '--allow-empty', '-m', s]);
    const two = me.sh(['rev-parse', 'HEAD~1']);
    await post(me.dir, 'push-to', { hash: two });
    expect(other.sh(['ls-remote', 'origin', 'main']).split('\t')[0]).toBe(two);
    expect(me.sh(['rev-list', '--count', '@{u}..HEAD'])).toBe('1');
    await expect(post(me.dir, 'push-to', { hash: me.sh(['rev-parse', 'HEAD~2']) })).rejects.toThrow('already pushed');
    me.sh(['branch', 'side', 'HEAD~1']);
    me.sh(['checkout', '-q', 'side']);
    me.sh(['commit', '-q', '--allow-empty', '-m', 'side']);
    const side = head(me.sh);
    me.sh(['checkout', '-q', 'main']);
    await expect(post(me.dir, 'push-to', { hash: side })).rejects.toThrow('not on the current branch');
    me.sh(['checkout', '-q', '-b', 'local-only']);
    await expect(post(me.dir, 'push-to', { hash: head(me.sh) })).rejects.toThrow('Push the branch first');
    expect(other.sh(['ls-remote', 'origin', 'main']).split('\t')[0]).toBe(two);
  });

  it('pushes a new branch with its upstream set', async () => {
    const { me } = remoteSetup();
    me.sh(['checkout', '-q', '-b', 'topic']);
    await post(me.dir, 'push', {});
    expect(me.sh(['rev-parse', '--abbrev-ref', '@{u}'])).toBe('origin/topic');
  });

  it('pushes, fast-forwards and tracks a branch that is not checked out', async () => {
    const { me, other } = remoteSetup();
    me.sh(['checkout', '-q', '-b', 'topic']);
    me.sh(['commit', '-q', '--allow-empty', '-m', 'topic']);
    me.sh(['checkout', '-q', 'main']);
    await post(me.dir, 'push-branch', { name: 'topic' });
    expect(me.sh(['rev-parse', '--abbrev-ref', 'topic@{u}'])).toBe('origin/topic');
    me.sh(['checkout', '-q', 'topic']);
    me.sh(['commit', '-q', '--allow-empty', '-m', 'more']);
    me.sh(['checkout', '-q', 'main']);
    await post(me.dir, 'push-branch', { name: 'topic' });
    expect(other.sh(['ls-remote', 'origin', 'topic']).split('\t')[0]).toBe(me.sh(['rev-parse', 'topic']));
    await expect(post(me.dir, 'push-branch', { name: 'nope' })).rejects.toThrow('No branch nope');

    other.sh(['commit', '-q', '--allow-empty', '-m', 'theirs']);
    other.sh(['push', '-q', 'origin', 'main']);
    me.sh(['checkout', '-q', 'topic']);
    me.sh(['fetch', '-q']);
    await expect(post(me.dir, 'ff-branch', { name: 'topic' })).rejects.toThrow('checked out');
    await post(me.dir, 'ff-branch', { name: 'main' });
    expect(me.sh(['rev-parse', 'main'])).toBe(me.sh(['rev-parse', 'origin/main']));
    me.sh(['branch', '-f', 'main', 'main~1']);
    me.sh(['checkout', '-q', 'main']);
    me.sh(['commit', '-q', '--allow-empty', '-m', 'mine']);
    const mine = head(me.sh);
    me.sh(['checkout', '-q', 'topic']);
    await expect(post(me.dir, 'ff-branch', { name: 'main' })).rejects.toThrow('non-fast-forward');
    expect(me.sh(['rev-parse', 'main'])).toBe(mine);

    await post(me.dir, 'set-upstream', { name: 'main', upstream: '' });
    expect(() => me.sh(['config', '--get', 'branch.main.merge'])).toThrow();
    await expect(post(me.dir, 'ff-branch', { name: 'main' })).rejects.toThrow('no upstream');
    await post(me.dir, 'set-upstream', { name: 'main', upstream: 'origin/topic' });
    expect(me.sh(['rev-parse', '--abbrev-ref', 'main@{u}'])).toBe('origin/topic');
    await expect(post(me.dir, 'set-upstream', { name: 'main', upstream: 'origin/nope' })).rejects.toThrow(
      'No remote branch origin/nope',
    );
  });

  it('checks out a local branch, a tracking branch for a remote one, a tag detached', async () => {
    const { me, other } = remoteSetup();
    other.sh(['checkout', '-q', '-b', 'feature']);
    write(other.dir, 'f.txt', 'f\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'feature work']);
    other.sh(['push', '-q', 'origin', 'feature']);
    me.sh(['tag', 'v1']);
    await post(me.dir, 'fetch', {});

    await post(me.dir, 'checkout', { ref: 'origin/feature' });
    expect(me.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('feature');
    expect(me.sh(['rev-parse', '--abbrev-ref', '@{u}'])).toBe('origin/feature');
    await post(me.dir, 'checkout', { ref: 'main' });
    expect(me.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('main');
    await post(me.dir, 'checkout', { ref: 'origin/feature' });
    expect(me.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('feature');
    await post(me.dir, 'checkout', { ref: 'v1' });
    expect((await route<GraphPage>(me.dir, 'graph')).head).toBe(me.sh(['rev-parse', '--short', 'HEAD']));
    await expect(post(me.dir, 'checkout', { ref: '--orphan' })).rejects.toThrow('Pick');
  });

  it('pushes a tag to origin and marks tags origin lacks', async () => {
    const { me } = remoteSetup();
    me.sh(['tag', 'v1']);
    me.sh(['tag', '-a', '-m', 'two', 'v2']);
    const before = await route<GitRefs>(me.dir, 'refs');
    expect(before.tags.map((t) => [t.name, t.unpushed])).toEqual([
      ['v2', true],
      ['v1', true],
    ]);
    await post(me.dir, 'push-tag', { name: 'v2' });
    expect(me.sh(['ls-remote', '--tags', 'origin'])).toContain('refs/tags/v2');
    await post(me.dir, 'push-tag', { name: 'v2' });
    const after = await route<GitRefs>(me.dir, 'refs');
    expect(after.tags.map((t) => [t.name, t.unpushed])).toEqual([
      ['v2', undefined],
      ['v1', true],
    ]);
    await expect(post(me.dir, 'push-tag', { name: 'nope' })).rejects.toThrow('No tag nope');
    await expect(post(me.dir, 'push-tag', { name: '--force' })).rejects.toThrow('Pick');
  });

  it('keeps the origin tag set until a fetch', async () => {
    const { me } = remoteSetup();
    me.sh(['tag', 'v1']);
    const unpushed = async () => (await route<GitRefs>(me.dir, 'refs')).tags[0].unpushed;
    expect(await unpushed()).toBe(true);
    me.sh(['push', '-q', 'origin', 'v1']);
    expect(await unpushed()).toBe(true);
    await post(me.dir, 'fetch', {});
    expect(await unpushed()).toBeUndefined();
  });

  it('deletes a tag on origin and refuses a tag origin lacks', async () => {
    const { me } = remoteSetup();
    me.sh(['tag', 'v1']);
    me.sh(['tag', 'v2']);
    me.sh(['push', '-q', 'origin', 'v1']);
    await expect(post(me.dir, 'delete-remote-tag', { name: 'v2' })).rejects.toThrow('No tag v2 on origin');
    await expect(post(me.dir, 'delete-remote-tag', { name: 'v*' })).rejects.toThrow('on origin');
    await post(me.dir, 'delete-remote-tag', { name: 'v1' });
    expect(me.sh(['ls-remote', '--tags', 'origin'])).not.toContain('refs/tags/v1');
    expect(me.sh(['tag', '--list'])).toBe('v1\nv2');
  });

  it('marks no tag as unpushed and refuses a tag push without a remote', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'one\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    r.sh(['tag', 'v1']);
    const refs = await route<GitRefs>(r.dir, 'refs');
    expect(refs.tags[0].unpushed).toBeUndefined();
    await expect(post(r.dir, 'push-tag', { name: 'v1' })).rejects.toThrow(/origin/);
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

  it('checks out a commit detached and refuses over a conflicting change', async () => {
    const { me } = remoteSetup();
    const first = head(me.sh);
    write(me.dir, 'a.txt', 'two\n');
    me.sh(['commit', '-q', '-am', 'two']);
    await post(me.dir, 'checkout', { ref: first });
    expect(head(me.sh)).toBe(first);
    expect(() => me.sh(['symbolic-ref', '-q', 'HEAD'])).toThrow();
    me.sh(['checkout', '-q', 'main']);
    write(me.dir, 'a.txt', 'dirty\n');
    await expect(post(me.dir, 'checkout', { ref: first })).rejects.toThrow('block the checkout');
    expect(me.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('main');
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

  it('names untracked files that block a checkout and leaves them', async () => {
    const { me } = remoteSetup();
    me.sh(['checkout', '-q', '-b', 'other']);
    write(me.dir, 'new.txt', 'theirs\n');
    me.sh(['add', 'new.txt']);
    me.sh(['commit', '-q', '-m', 'add new']);
    me.sh(['checkout', '-q', 'main']);
    const before = head(me.sh);
    write(me.dir, 'new.txt', 'mine\n');
    await expect(post(me.dir, 'checkout', { ref: 'other' })).rejects.toThrow(
      'Untracked files (1 file) block the checkout\nnew.txt',
    );
    expect(head(me.sh)).toBe(before);
    expect(readFileSync(path.join(me.dir, 'new.txt'), 'utf8')).toBe('mine\n');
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

  it('creates a branch and a tag at a commit', async () => {
    const r = repo();
    await post(r.dir, 'create-branch', { name: 'at-init', at: r.init });
    expect(r.sh(['rev-parse', 'at-init'])).toBe(r.init);
    expect(r.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('main');
    await post(r.dir, 'create-branch', { name: 'work', at: r.side, checkout: true });
    expect(r.sh(['symbolic-ref', '--short', 'HEAD'])).toBe('work');
    await post(r.dir, 'create-tag', { name: 'v1', at: r.init });
    await post(r.dir, 'create-tag', { name: 'v2', at: r.side, message: 'Second' });
    const refs = await route<GitRefs>(r.dir, 'refs');
    expect(refs.tags).toContainEqual({ name: 'v1', hash: r.init });
    const v2 = refs.tags.find((t) => t.name === 'v2');
    expect(v2).toMatchObject({ hash: r.side, message: 'Second', tagger: expect.any(String) });
    expect(v2?.at).toBeGreaterThan(0);
    const tagRefs = (await route<GraphPage>(r.dir, 'graph')).commits.flatMap((c) => c.refs);
    expect(tagRefs).toContainEqual({ name: 'v1', kind: 'tag' });
    expect(tagRefs).toContainEqual({ name: 'v2', kind: 'tag', message: 'Second' });
    await expect(post(r.dir, 'create-branch', { name: 'bad..name', at: r.init })).rejects.toThrow('Not a valid');
  });

  it('cherry-picks and reverts', async () => {
    const r = repo();
    await post(r.dir, 'cherry-pick', { hash: r.side });
    expect(r.sh(['log', '-1', '--format=%s'])).toBe('side change');
    await post(r.dir, 'revert-commit', { hash: head(r.sh) });
    expect(r.sh(['log', '-1', '--format=%s'])).toBe('Revert "side change"');
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('1\n2\n3\n');
  });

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

  it('leaves a conflicting cherry-pick in git state with the error', async () => {
    const r = repo();
    write(r.dir, 'a.txt', '1\n2\nmain\n');
    r.sh(['commit', '-q', '-am', 'main change']);
    await expect(post(r.dir, 'cherry-pick', { hash: r.side })).rejects.toThrow(/could not apply/);
    expect(r.sh(['status', '--porcelain'])).toBe('UU a.txt');
  });

  function conflicted() {
    const r = repo();
    write(r.dir, 'a.txt', '1\n2\nmain\n');
    r.sh(['commit', '-q', '-am', 'main change']);
    return r;
  }
  const op = async (dir: string) => (await route<GraphPage>(dir, 'graph')).operation;

  it('continues a conflicting cherry-pick once the files are staged', async () => {
    const r = conflicted();
    await expect(post(r.dir, 'cherry-pick', { hash: r.side })).rejects.toThrow(/could not apply/);
    expect(await op(r.dir)).toBe('cherry-pick');
    await expect(post(r.dir, 'cherry-pick-continue', {})).rejects.toThrow(/resolve|unmerged|conflict/i);
    write(r.dir, 'a.txt', '1\n2\nboth\n');
    r.sh(['add', 'a.txt']);
    await post(r.dir, 'cherry-pick-continue', {});
    expect(await op(r.dir)).toBeUndefined();
    expect(r.sh(['log', '-1', '--format=%s'])).toBe('side change');
    expect(r.sh(['status', '--porcelain'])).toBe('');
  });

  it('aborts a conflicting revert and a stopped merge', async () => {
    const r = conflicted();
    r.sh(['checkout', '-q', 'side']);
    write(r.dir, 'a.txt', '1\n2\nside again\n');
    r.sh(['commit', '-q', '-am', 'side again']);
    const before = head(r.sh);
    await expect(post(r.dir, 'revert-commit', { hash: r.side })).rejects.toThrow(/could not revert/);
    expect(await op(r.dir)).toBe('revert');
    await post(r.dir, 'revert-abort', {});
    expect(await op(r.dir)).toBeUndefined();
    expect(head(r.sh)).toBe(before);
    expect(r.sh(['status', '--porcelain'])).toBe('');

    expect(() => r.sh(['merge', '-q', 'main'])).toThrow();
    expect(await op(r.dir)).toBe('merge');
    await post(r.dir, 'merge-abort', {});
    expect(await op(r.dir)).toBeUndefined();
    expect(head(r.sh)).toBe(before);
  });

  it('rebases onto a branch, and continues, skips or aborts a conflicting rebase', async () => {
    const r = repo();
    write(r.dir, 'b.txt', 'b\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'main file']);
    await post(r.dir, 'rebase', { ref: 'side' });
    expect(r.sh(['log', '--format=%s']).split('\n')).toEqual(['main file', 'side change', 'init']);
    await expect(post(r.dir, 'rebase', { ref: '--abort' })).rejects.toThrow('Pick a branch');

    const c = conflicted();
    const before = head(c.sh);
    await expect(post(c.dir, 'rebase', { ref: 'side' })).rejects.toThrow('Rebasing onto side stopped on conflicts');
    expect(await op(c.dir)).toBe('rebase');
    await post(c.dir, 'rebase-abort', {});
    expect(await op(c.dir)).toBeUndefined();
    expect(head(c.sh)).toBe(before);

    await expect(post(c.dir, 'rebase', { ref: 'side' })).rejects.toThrow(/conflicts/);
    await expect(post(c.dir, 'rebase-continue', {})).rejects.toThrow(/resolve|unmerged|conflict/i);
    write(c.dir, 'a.txt', '1\n2\nboth\n');
    c.sh(['add', 'a.txt']);
    await post(c.dir, 'rebase-continue', {});
    expect(await op(c.dir)).toBeUndefined();
    expect(c.sh(['log', '--format=%s']).split('\n')).toEqual(['main change', 'side change', 'init']);

    const s = conflicted();
    await expect(post(s.dir, 'rebase', { ref: 'side' })).rejects.toThrow(/conflicts/);
    await post(s.dir, 'rebase-skip', {});
    expect(await op(s.dir)).toBeUndefined();
    expect(head(s.sh)).toBe(s.side);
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

  it('merges cleanly and leaves a conflicting merge for the banner', async () => {
    const r = repo();
    write(r.dir, 'b.txt', 'b\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'main file']);
    await post(r.dir, 'merge', { ref: 'side' });
    expect(r.sh(['log', '-1', '--format=%P']).split(' ')).toHaveLength(2);
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('1\n2\nside\n');

    const c = conflicted();
    await expect(post(c.dir, 'merge', { ref: 'side' })).rejects.toThrow(/conflict/i);
    expect(await op(c.dir)).toBe('merge');
    await expect(post(c.dir, 'merge', { ref: '--abort' })).rejects.toThrow('Pick a branch');
  });

  it('merges by mode: fast-forward only, merge commit or squash', async () => {
    const r = repo();
    await expect(post(r.dir, 'merge', { ref: 'side', mode: 'octopus' })).rejects.toThrow('mode must be');
    await expect(post(r.dir, 'merge', { ref: 'side', mode: 'constructor' })).rejects.toThrow('mode must be');
    await post(r.dir, 'merge', { ref: 'side', mode: 'no-ff' });
    expect(r.sh(['log', '-1', '--format=%P']).split(' ')).toEqual([r.init, r.side]);

    const d = repo();
    write(d.dir, 'b.txt', 'b\n');
    d.sh(['add', '.']);
    d.sh(['commit', '-q', '-m', 'main file']);
    const before = head(d.sh);
    await expect(post(d.dir, 'merge', { ref: 'side', mode: 'ff' })).rejects.toThrow();
    expect(head(d.sh)).toBe(before);

    await post(d.dir, 'merge', { ref: 'side', mode: 'squash' });
    expect(head(d.sh)).toBe(before);
    expect(d.sh(['diff', '--cached', '--name-only'])).toBe('a.txt');
    expect(await op(d.dir)).toBeUndefined();
    expect((await gitStatus(d.dir)).prepared).toStartWith('Squashed commit of the following');

    const f = repo();
    await post(f.dir, 'merge', { ref: 'side', mode: 'ff' });
    expect(head(f.sh)).toBe(f.side);
  });
});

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

describe('undo commit', () => {
  it('undoes an unpushed commit with its changes staged', async () => {
    const { me } = remoteSetup();
    write(me.dir, 'a.txt', 'two\n');
    me.sh(['commit', '-q', '-am', 'local', '-m', 'second line']);
    expect(await post(me.dir, 'undo-commit', { hash: head(me.sh) })).toMatchObject({
      message: 'local\n\nsecond line',
    });
    expect(me.sh(['log', '-1', '--format=%s'])).toBe('init');
    expect(me.sh(['status', '--porcelain'])).toBe('M  a.txt');
  });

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
  it('lists branches with upstream counts, remotes, worktrees and contributors', async () => {
    const { me, other } = remoteSetup();
    write(other.dir, 'b.txt', 'b\n');
    other.sh(['add', '.']);
    other.sh(['commit', '-q', '-m', 'ahead'], 'Bob <bob@x>');
    other.sh(['push', '-q']);
    write(me.dir, 'a.txt', 'two\n');
    me.sh(['commit', '-q', '-am', 'local', '-m', 'Co-authored-by: Cara <cara@x>\nCo-authored-by: Dan <dan@x>']);
    me.sh(['fetch', '-q']);
    me.sh(['branch', 'idle']);
    const wt = path.join(tempDir(), 'wt');
    me.sh(['worktree', 'add', '-q', '-b', 'wt-branch', wt]);

    const refs = await route<GitRefs>(me.dir, 'refs');
    expect(refs.branches.find((b) => b.name === 'main')).toMatchObject({
      current: true,
      upstream: 'origin/main',
      ahead: 1,
      behind: 1,
    });
    expect(refs.branches.find((b) => b.name === 'idle')).toMatchObject({ current: false, ahead: 0, behind: 0 });
    expect(refs.remotes).toEqual([
      {
        name: 'origin',
        url: expect.any(String),
        head: 'main',
        branches: [{ name: 'origin/main', hash: expect.any(String) }],
      },
    ]);
    expect(refs.worktrees.map((w) => [w.branch, w.current])).toEqual([
      ['main', true],
      ['wt-branch', false],
    ]);
    expect(refs.contributors).toEqual([
      { name: 't', email: 't@t', commits: 2 },
      { name: 'Bob', email: 'bob@x', commits: 1 },
      { name: 'Cara', email: 'cara@x', commits: 1 },
      { name: 'Dan', email: 'dan@x', commits: 1 },
    ]);
    const local = await route<GitCommitDetail>(me.dir, 'details', { hash: me.sh(['rev-parse', 'HEAD']).trim() });
    expect(local.coAuthors).toEqual([
      { name: 'Cara', email: 'cara@x' },
      { name: 'Dan', email: 'dan@x' },
    ]);
    expect(local.message).toStartWith('local');
  });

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

describe('worktrees', () => {
  it('adds worktrees for a branch and a new branch, and removes them', async () => {
    const dir = path.join(tempDir(), 'repo');
    mkdirSync(dir);
    const r = tempRepo(dir);
    write(r.dir, 'a.txt', '1\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    const init = head(r.sh);
    r.sh(['branch', 'side']);

    await post(r.dir, 'worktree-add', { branch: 'side' });
    const side = path.join(path.dirname(r.dir), 'repo.worktrees', 'side');
    expect(readFileSync(path.join(side, 'a.txt'), 'utf8')).toBe('1\n');
    await expect(post(r.dir, 'worktree-add', { branch: 'side' })).rejects.toThrow('already exists');
    await expect(post(r.dir, 'worktree-add', { branch: 'nope' })).rejects.toThrow('No branch nope');

    const fresh = path.join(tempDir(), 'fresh');
    await post(r.dir, 'worktree-add', {
      name: 'new-one',
      at: init,
      path: fresh,
    });
    const refs = await route<GitRefs>(r.dir, 'refs');
    expect(refs.worktrees.map((w) => w.branch).sort()).toEqual(['main', 'new-one', 'side']);

    write(fresh, 'a.txt', 'dirty\n');
    await expect(post(r.dir, 'worktree-remove', { path: fresh })).rejects.toThrow();
    await expect(post(r.dir, 'worktree-remove', { path: r.dir })).rejects.toThrow('main worktree');
    await expect(post(side, 'worktree-remove', { path: side })).rejects.toThrow('current worktree');
    await post(r.dir, 'worktree-remove', { path: side });
    expect((await route<GitRefs>(r.dir, 'refs')).worktrees.map((w) => w.branch)).toEqual(['main', 'new-one']);
  });
});

describe('resolve file', () => {
  // main and side both change a.txt; side deletes b.txt that main changes.
  function both() {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'base\n');
    write(r.dir, 'b.txt', 'base\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    r.sh(['checkout', '-q', '-b', 'side']);
    write(r.dir, 'a.txt', 'side\n');
    r.sh(['rm', '-q', 'b.txt']);
    r.sh(['commit', '-q', '-am', 'side']);
    r.sh(['checkout', '-q', 'main']);
    write(r.dir, 'a.txt', 'main\n');
    write(r.dir, 'b.txt', 'main\n');
    write(r.dir, 'c.txt', 'c\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'main']);
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    return r;
  }

  it('takes a text conflict from either side and stages it', async () => {
    const r = both();
    await post(r.dir, 'resolve-file', { path: 'a.txt', side: 'theirs' });
    expect(readFileSync(path.join(r.dir, 'a.txt'), 'utf8')).toBe('side\n');
    expect(r.sh(['status', '--porcelain', '--', 'a.txt'])).toBe('M  a.txt');
    const s = both();
    await post(s.dir, 'resolve-file', { path: 'a.txt', side: 'ours' });
    expect(readFileSync(path.join(s.dir, 'a.txt'), 'utf8')).toBe('main\n');
    expect(s.sh(['status', '--porcelain', '--', 'a.txt'])).toBe('');
    const e = both();
    const marked = readFileSync(path.join(e.dir, 'a.txt'), 'utf8');
    write(e.dir, 'a.txt', `${marked}extra\n`);
    await expect(post(e.dir, 'resolve-file', { path: 'a.txt', side: 'ours' })).rejects.toThrow(
      'a.txt has edits beyond the conflict markers',
    );
    await post(e.dir, 'resolve-file', { path: 'a.txt', side: 'ours', force: true });
    expect(readFileSync(path.join(e.dir, 'a.txt'), 'utf8')).toBe('main\n');
  });

  it('keeps or removes a modify/delete file, and refuses a file without conflicts', async () => {
    const r = both();
    await post(r.dir, 'resolve-file', { path: 'b.txt', side: 'theirs' });
    expect(r.sh(['status', '--porcelain', '--', 'b.txt'])).toBe('D  b.txt');
    const s = both();
    await post(s.dir, 'resolve-file', { path: 'b.txt', side: 'ours' });
    expect(readFileSync(path.join(s.dir, 'b.txt'), 'utf8')).toBe('main\n');
    expect(s.sh(['ls-files', '-u', '--', 'b.txt'])).toBe('');
    await expect(post(s.dir, 'resolve-file', { path: 'c.txt', side: 'ours' })).rejects.toThrow('has no conflicts');
    await expect(post(s.dir, 'resolve-file', { path: 'a.txt', side: 'mine' })).rejects.toThrow('side must be');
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

describe('unstage hunk', () => {
  it('puts one staged block back to HEAD, and refuses files not in HEAD and conflicted files', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'a\nb\nc\nd\ne\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, 'a.txt', 'a\nB\nc\nd\nE\n');
    r.sh(['add', 'a.txt']);
    await post(r.dir, 'unstage-hunk', { path: 'a.txt', content: 'a\nb\nc\nd\nE\n' });
    expect(r.sh(['diff', '--cached', '-U0', '--', 'a.txt']).split('\n').slice(-2)).toEqual(['-e', '+E']);
    expect(r.sh(['diff', '-U0', '--', 'a.txt']).split('\n').slice(-2)).toEqual(['-b', '+B']);
    write(r.dir, 'new.txt', 'x\n');
    r.sh(['add', 'new.txt']);
    await expect(post(r.dir, 'unstage-hunk', { path: 'new.txt', content: '' })).rejects.toThrow('not in HEAD');
    r.sh(['reset', '-q']);
    r.sh(['checkout', '-q', '--', 'a.txt']);
    r.sh(['checkout', '-q', '-b', 'side']);
    write(r.dir, 'a.txt', 'a\nb\nc\nd\nS\n');
    r.sh(['commit', '-q', '-am', 'side']);
    r.sh(['checkout', '-q', 'main']);
    write(r.dir, 'a.txt', 'a\nb\nc\nd\nX\n');
    r.sh(['commit', '-q', '-am', 'main']);
    expect(() => r.sh(['merge', '-q', 'side'])).toThrow();
    await expect(post(r.dir, 'unstage-hunk', { path: 'a.txt', content: 'a\n' })).rejects.toThrow('has conflicts');
  });
});

describe('remotes', () => {
  it('adds and fetches a remote, removes it, refuses the upstream remote and obeys the deny rules', async () => {
    const { bare, me } = remoteSetup();
    await post(me.dir, 'remote-add', { name: 'mirror', url: bare.dir });
    expect(me.sh(['remote']).split('\n')).toContain('mirror');
    expect(me.sh(['branch', '-r'])).toContain('mirror/main');
    await expect(post(me.dir, 'remote-add', { name: 'mirror', url: bare.dir })).rejects.toThrow('already exists');
    await expect(post(me.dir, 'remote-add', { name: 'a..b', url: bare.dir })).rejects.toThrow('Not a valid');
    await expect(post(me.dir, 'remote-add', { name: 'x', url: '' })).rejects.toThrow('Pick a remote URL');
    await expect(post(me.dir, 'remote-remove', { name: 'origin' })).rejects.toThrow('origin is the upstream of main');
    await expect(post(me.dir, 'remote-remove', { name: 'nope' })).rejects.toThrow('No remote nope');
    mkdirSync(path.join(me.dir, '.claude'));
    write(me.dir, '.claude/settings.json', JSON.stringify({ permissions: { deny: ['Bash(git remote remove*)'] } }));
    await expect(post(me.dir, 'remote-remove', { name: 'mirror' })).rejects.toThrow(
      'Blocked by the deny rules: git remote remove*',
    );
    write(me.dir, '.claude/settings.json', '{}');
    await post(me.dir, 'remote-remove', { name: 'mirror' });
    expect(me.sh(['remote'])).toBe('origin');
    expect(me.sh(['branch', '-r'])).not.toContain('mirror/');
  });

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

describe('patches', () => {
  it('copies a commit or the working tree as a patch and applies it in a clone', async () => {
    const { me, other } = remoteSetup();
    write(me.dir, 'a.txt', 'one\ntwo\n');
    me.sh(['commit', '-q', '-am', 'two']);
    const { patch } = await route<{ patch: string }>(me.dir, 'patch', { rev: head(me.sh) });
    expect(patch).toContain('Subject: [PATCH] two');
    await post(other.dir, 'apply-patch', { patch });
    expect(readFileSync(path.join(other.dir, 'a.txt'), 'utf8')).toBe('one\ntwo\n');

    write(me.dir, 'a.txt', 'one\ntwo\nthree\n');
    const work = await route<{ patch: string }>(me.dir, 'patch', { rev: 'work' });
    expect(work.patch).toContain('+three');
    expect((await route<{ patch: string }>(me.dir, 'patch', { rev: 'INDEX' })).patch).toBe('');
    await expect(post(other.dir, 'apply-patch', { patch: '  ' })).rejects.toThrow('The patch is empty');
    await expect(route(me.dir, 'patch', { rev: '--output=x' })).rejects.toThrow('rev must be');
  });

  it('leaves a conflicting patch in git state', async () => {
    const { me, other } = remoteSetup();
    write(me.dir, 'a.txt', 'mine\n');
    const { patch } = await route<{ patch: string }>(me.dir, 'patch', { rev: 'work' });
    write(other.dir, 'a.txt', 'theirs\n');
    other.sh(['commit', '-q', '-am', 'theirs']);
    await expect(post(other.dir, 'apply-patch', { patch })).rejects.toThrow('with conflicts');
    expect(readFileSync(path.join(other.dir, 'a.txt'), 'utf8')).toContain('<<<<<<<');
    expect(other.sh(['status', '--porcelain'])).toBe('UU a.txt');
  });
});

describe('ignore', () => {
  it('appends untracked paths to the root .gitignore once and refuses tracked ones', async () => {
    const r = tempRepo();
    write(r.dir, 'a.txt', 'a\n');
    r.sh(['add', '.']);
    r.sh(['commit', '-q', '-m', 'init']);
    write(r.dir, '.gitignore', 'node_modules');
    mkdirSync(path.join(r.dir, 'out'));
    write(r.dir, 'out/x.log', 'x\n');
    write(r.dir, 'scratch.txt', 's\n');
    await post(r.dir, 'ignore', { paths: ['scratch.txt', 'out/'] });
    await post(r.dir, 'ignore', { paths: ['scratch.txt'] });
    expect(readFileSync(path.join(r.dir, '.gitignore'), 'utf8')).toBe('node_modules\n/scratch.txt\n/out/\n');
    expect(r.sh(['status', '--porcelain', '-uall'])).toBe('?? .gitignore');
    await expect(post(r.dir, 'ignore', { paths: ['a.txt'] })).rejects.toThrow('a.txt is tracked; untrack it first');
  });
});
