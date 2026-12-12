import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { gitEnv } from '../../../../testing.js';
import type {
  GitCommitDetail,
  GitRevFile,
  GitRevTree,
  GraphPage,
  GraphSearch,
  GraphStats,
} from '../../../../shared/protocol.js';
import { route, tempDir, tempRepo } from './testRepo.js';
import { parseRefs, parseSearch } from './graph.js';

// main: init, Fix bug (Alice), Merge feature; feature: Add feature. Tag v1 on init, origin/main on Fix bug.
const merge = tempRepo();
{
  const { dir, sh } = merge;
  writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  sh(['add', '.']);
  sh(['commit', '-q', '-m', 'init']);
  sh(['tag', 'v1']);
  sh(['checkout', '-q', '-b', 'feature']);
  writeFileSync(path.join(dir, 'b.txt'), 'b\nb\n');
  sh(['add', '.']);
  sh(['commit', '-q', '-m', 'Add feature']);
  sh(['checkout', '-q', 'main']);
  writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  sh(['commit', '-q', '-am', 'Fix bug'], 'Alice Smith <alice@x>');
  sh(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
  sh(['remote', 'add', 'origin', 'https://github.com/o/r.git']);
  sh(['config', 'branch.main.remote', 'origin']);
  sh(['config', 'branch.main.merge', 'refs/heads/main']);
  sh(['merge', '-q', '--no-ff', '-m', 'Merge feature', 'feature']);
  mkdirSrc(dir);
  sh(['add', '.']);
  sh(['commit', '-q', '-m', 'Move file']);
}

function mkdirSrc(dir: string) {
  mkdirSync(path.join(dir, 'src'));
  renameSync(path.join(dir, 'b.txt'), path.join(dir, 'src/Widget.ts'));
}

describe('graph', () => {
  it('lists every commit with parents, refs, upstream and ahead counts', async () => {
    const page = await route<GraphPage>(merge.dir, 'graph');
    const subjects = page.commits.map((c) => c.subject);
    expect(subjects).toEqual(['Move file', 'Merge feature', 'Fix bug', 'Add feature', 'init']);
    const [move, mergeC, fix, feat, init] = page.commits;
    expect(move.refs).toEqual([{ name: 'main', kind: 'head' }]);
    expect(mergeC.parents).toEqual([fix.hash, feat.hash]);
    expect(fix.refs).toEqual([{ name: 'origin/main', kind: 'remote' }]);
    expect(fix.author).toBe('Alice Smith');
    expect(fix.email).toBe('alice@x');
    expect(feat.refs).toEqual([{ name: 'feature', kind: 'branch' }]);
    expect(init.refs).toEqual([{ name: 'v1', kind: 'tag' }]);
    expect(init.parents).toEqual([]);
    expect(page).toMatchObject({ head: 'main', upstream: 'origin/main', ahead: 3, behind: 0, more: false });
    expect(page.origin).toBe('https://github.com/o/r.git');
    expect(page.lastFetch).toBeUndefined();
  });

  it('reads the last fetch time from FETCH_HEAD', async () => {
    writeFileSync(path.join(merge.dir, '.git/FETCH_HEAD'), '');
    const page = await route<GraphPage>(merge.dir, 'graph');
    expect(Math.abs((page.lastFetch ?? 0) - Date.now())).toBeLessThan(60_000);
    rmSync(path.join(merge.dir, '.git/FETCH_HEAD'));
  });
  it('puts each stash right above its first parent, on the page that holds it', async () => {
    const { dir, sh } = tempRepo();
    writeFileSync(path.join(dir, 'a.txt'), '1\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'one']);
    writeFileSync(path.join(dir, 'a.txt'), '2\n');
    sh(['stash', 'push', '-q', '-m', 'old work']);
    sh(['commit', '-q', '--allow-empty', '-m', 'two']);
    writeFileSync(path.join(dir, 'new.txt'), 'n\n');
    sh(['stash', 'push', '-q', '-u', '-m', 'new work']);
    const page = await route<GraphPage>(dir, 'graph');
    expect(page.commits.map((c) => c.refs.find((r) => r.kind === 'stash')?.name ?? c.subject)).toEqual([
      'stash@{0}',
      'two',
      'stash@{1}',
      'one',
    ]);
    expect(page.commits[0].parents).toEqual([page.commits[1].hash]);
    expect(page.commits[2].subject).toBe('On main: old work');
    const later = await route<GraphPage>(dir, 'graph', { skip: '1', limit: '1' });
    expect(later.commits.map((c) => c.subject)).toEqual(['On main: old work', 'one']);
    const withNew = await route<GitCommitDetail>(dir, 'details', { hash: page.commits[0].hash });
    expect(withNew.files).toEqual([{ status: '?', path: 'new.txt', add: 0, del: 0 }]);
    const old = await route<GitCommitDetail>(dir, 'details', { hash: page.commits[2].hash });
    expect(old.files).toEqual([{ status: 'M', path: 'a.txt', add: 1, del: 1 }]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('pages 450 commits as 200, 200 and 50 with no overlap', async () => {
    const { dir } = tempRepo();
    const stream = Array.from(
      { length: 450 },
      (_, i) => `commit refs/heads/main\ncommitter t <t@t> ${1_700_000_000 + i} +0000\ndata ${`c${i}`.length}\nc${i}\n`,
    ).join('');
    execFileSync('git', ['fast-import', '--quiet'], { cwd: dir, input: stream, env: gitEnv() });
    const pages = [];
    for (const skip of ['0', '200', '400']) pages.push(await route<GraphPage>(dir, 'graph', { skip, limit: '200' }));
    expect(pages.map((p) => p.commits.length)).toEqual([200, 200, 50]);
    expect(pages.map((p) => p.more)).toEqual([true, true, false]);
    expect(new Set(pages.flatMap((p) => p.commits.map((c) => c.hash))).size).toBe(450);
  });

  it('narrows the walk and labels to the current or local branches', async () => {
    const { dir, sh } = tempRepo();
    sh(['commit', '-q', '--allow-empty', '-m', 'init']);
    sh(['tag', 'v1']);
    sh(['checkout', '-q', '-b', 'side']);
    sh(['commit', '-q', '--allow-empty', '-m', 'side work']);
    sh(['checkout', '-q', '-b', 'theirs']);
    sh(['commit', '-q', '--allow-empty', '-m', 'their work']);
    sh(['update-ref', 'refs/remotes/origin/theirs', 'HEAD']);
    sh(['checkout', '-q', 'main']);
    sh(['branch', '-q', '-D', 'theirs']);
    sh(['commit', '-q', '--allow-empty', '-m', 'main work']);
    sh(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    sh(['remote', 'add', 'origin', 'https://github.com/o/r.git']);
    sh(['config', 'branch.main.remote', 'origin']);
    sh(['config', 'branch.main.merge', 'refs/heads/main']);
    const page = (scope: string, q: Record<string, string> = {}) => route<GraphPage>(dir, 'graph', { scope, ...q });
    const view = async (scope: string) =>
      (await page(scope)).commits.map((c) => [c.subject, ...c.refs.map((r) => r.name)].join(' '));
    expect(await view('all')).toEqual([
      'main work main origin/main',
      'their work origin/theirs',
      'side work side',
      'init v1',
    ]);
    expect(await view('current')).toEqual(['main work main origin/main', 'init']);
    expect(await view('local')).toEqual(['main work main', 'side work side', 'init']);
    const pages = await Promise.all(['0', '1', '2'].map((skip) => page('local', { skip, limit: '1' })));
    expect(pages.map((p) => p.commits.map((c) => c.subject))).toEqual([['main work'], ['side work'], ['init']]);
    expect(pages.map((p) => p.more)).toEqual([true, true, false]);
    const found = async (scope: string, q: string) =>
      (await route<GraphSearch>(dir, 'search', { scope, q })).commits.map((c) => c.subject);
    expect(await found('all', 'work')).toEqual(['main work', 'their work', 'side work']);
    expect(await found('current', 'work')).toEqual(['main work']);
    expect(await found('local', 'work')).toEqual(['main work', 'side work']);
    const hidden = (q: string[][]) =>
      route<GraphPage>(dir, 'graph', q).then((p) =>
        p.commits.map((c) => [c.subject, ...c.refs.map((r) => r.name)].join(' ')),
      );
    expect(
      await hidden([
        ['hide', 'refs/heads/side'],
        ['hide', 'refs/remotes/origin/theirs'],
        ['hide', 'refs/tags/v1'],
        ['hide', 'refs/heads/main'],
      ]),
    ).toEqual(['main work main origin/main', 'init']);
    expect(
      await hidden([
        ['scope', 'local'],
        ['hide', 'refs/heads/side'],
      ]),
    ).toEqual(['main work main', 'init']);
  });

  it('gives an empty page before the first commit', async () => {
    const page = await route<GraphPage>(tempRepo().dir, 'graph');
    expect(page.commits).toEqual([]);
    expect(page.more).toBe(false);
  });

  it('names the branches and commit of a stopped rebase, merge, cherry-pick and revert', async () => {
    const { dir, sh } = tempRepo();
    const commit = (text: string, msg: string) => {
      writeFileSync(path.join(dir, 'a.txt'), text);
      sh(['commit', '-q', '-am', msg]);
    };
    writeFileSync(path.join(dir, 'a.txt'), 'base\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'init']);
    sh(['checkout', '-q', '-b', 'fix-login']);
    commit('fix\n', 'Fix login');
    sh(['checkout', '-q', 'main']);
    commit('main\n', 'Main work');
    const stopped = async (args: string[]) => {
      expect(() => sh(args)).toThrow();
      return route<GraphPage>(dir, 'graph');
    };
    sh(['checkout', '-q', 'fix-login']);
    const rebase = await stopped(['rebase', 'main']);
    expect(rebase).toMatchObject({ operation: 'rebase', onto: 'main', branch: 'fix-login' });
    sh(['rebase', '--abort']);
    sh(['checkout', '-q', 'main']);
    const merge = await stopped(['merge', 'fix-login']);
    expect(merge).toMatchObject({ operation: 'merge', branch: 'fix-login' });
    expect(merge.onto).toBeUndefined();
    sh(['merge', '--abort']);
    expect((await route<GraphPage>(dir, 'graph')).branch).toBeUndefined();
    const fix = sh(['rev-parse', 'fix-login']).trim();
    const pick = await stopped(['cherry-pick', 'fix-login']);
    expect(pick).toMatchObject({ operation: 'cherry-pick', pick: { sha: fix.slice(0, 7), subject: 'Fix login' } });
    sh(['cherry-pick', '--abort']);
    commit('later\n', 'Later work');
    const main = sh(['rev-parse', 'HEAD~1']).trim();
    const revert = await stopped(['revert', '--no-edit', main]);
    expect(revert).toMatchObject({ operation: 'revert', pick: { sha: main.slice(0, 7), subject: 'Main work' } });
    sh(['revert', '--abort']);
    expect((await route<GraphPage>(dir, 'graph')).pick).toBeUndefined();
    rmSync(dir, { recursive: true, force: true });
  });

  it('parses detached HEAD and skips origin/HEAD', () => {
    expect(parseRefs('HEAD, refs/remotes/origin/HEAD, refs/heads/a/b')).toEqual([
      { name: 'HEAD', kind: 'head' },
      { name: 'a/b', kind: 'branch' },
    ]);
  });
});

describe('search', () => {
  const find = async (q: string) =>
    (await route<GraphSearch>(merge.dir, 'search', { q })).commits.map((c) => c.subject);

  it('reads the prefix', () => {
    expect(parseSearch('Author: bob')).toEqual({ authors: ['bob'], files: [], changes: [], message: '' });
    expect(parseSearch(' fix ')).toEqual({ authors: [], files: [], changes: [], message: 'fix' });
    expect(parseSearch('author:anna fix  the file:a.ts change:"x = 1" bug')).toEqual({
      authors: ['anna'],
      files: ['a.ts'],
      changes: ['x = 1'],
      message: 'fix the bug',
    });
    expect(parseSearch('sha:abc author:x').sha).toBe('abc');
  });

  it('finds by message and author ignoring case, by sha prefix and by file', async () => {
    expect(await find('FIX')).toEqual(['Fix bug']);
    expect(await find('author:alice')).toEqual(['Fix bug']);
    expect(await find('author:"ALICE smith"')).toEqual(['Fix bug']);
    const fix = (await route<GraphPage>(merge.dir, 'graph')).commits[2];
    expect(await find(`sha:${fix.hash.slice(0, 7)}`)).toEqual(['Fix bug']);
    expect(await find('sha:zz')).toEqual([]);
    expect(await find('file:widget')).toEqual(['Move file']);
    expect(await find('file:b.txt')).toEqual(['Move file', 'Add feature']);
  });

  it('combines author, message and file filters so all must hold', async () => {
    expect(await find('author:alice fix')).toEqual(['Fix bug']);
    expect(await find('author:alice feature')).toEqual([]);
    expect(await find('author:alice file:b.txt')).toEqual([]);
    expect(await find('file:b.txt feature')).toEqual(['Add feature']);
  });

  it('finds commits that add or remove a string with change:', async () => {
    const { dir, sh } = tempRepo();
    const commit = (text: string, msg: string) => {
      writeFileSync(path.join(dir, 'a.txt'), text);
      sh(['add', '.']);
      sh(['commit', '-q', '-m', msg]);
    };
    commit('start\n', 'start');
    commit('start\nneedle here\n', 'add needle');
    commit('start\nneedle there\n', 'touch needle line');
    commit('start\n', 'remove needle');
    const changed = async (q: string) => (await route<GraphSearch>(dir, 'search', { q })).commits.map((c) => c.subject);
    expect(await changed('change:needle')).toEqual(['remove needle', 'add needle']);
    expect(await changed('change:"needle here" add')).toEqual(['add needle']);
    await expect(changed('change:a change:b')).rejects.toThrow('one change');
  });

  it('filters by commit date with since: and before:', async () => {
    const dir = tempDir();
    const git = (args: string[], date = '') =>
      execFileSync('git', args, {
        cwd: dir,
        stdio: 'pipe',
        env: { ...gitEnv(), GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      });
    git(['init', '-q', '-b', 'main']);
    for (const [day, msg] of [
      ['2026-11-01', 'old fix'],
      ['2026-11-20', 'mid fix'],
      ['2026-12-05', 'new docs'],
    ]) {
      writeFileSync(path.join(dir, 'a.txt'), msg);
      git(['add', '.']);
      git(['commit', '-q', '-m', msg], `${day}T12:00:00Z`);
    }
    const dated = async (q: string) => (await route<GraphSearch>(dir, 'search', { q })).commits.map((c) => c.subject);
    expect(await dated('since:2026-11-10')).toEqual(['new docs', 'mid fix']);
    expect(await dated('before:2026-11-10')).toEqual(['old fix']);
    expect(await dated('since:2026-11-10 before:2026-12-01')).toEqual(['mid fix']);
    expect(await dated('since:2026-11-10 fix')).toEqual(['mid fix']);
    expect(await dated('since:520.weeks')).toHaveLength(3);
    await expect(dated('since:"last week"')).rejects.toThrow('since:last week');
    await expect(dated('before:$(date)')).rejects.toThrow('before:$(date)');
  });

  it('pages results', async () => {
    const one = await route<GraphSearch>(merge.dir, 'search', { q: 'file:txt', limit: '1' });
    expect(one.commits).toHaveLength(1);
    expect(one.more).toBe(true);
  });
});

describe('stats, file and compare', () => {
  const commits = async () => (await route<GraphPage>(merge.dir, 'graph')).commits;

  it('counts lines and files per commit, a merge against its first parent', async () => {
    const [, mergeC, fix, feat] = await commits();
    const stats = await route<GraphStats>(merge.dir, 'stats', { hashes: [mergeC.hash, fix.hash, feat.hash].join(',') });
    expect(stats[fix.hash]).toEqual({ add: 1, del: 1, files: 1 });
    expect(stats[feat.hash]).toEqual({ add: 2, del: 0, files: 1 });
    expect(stats[mergeC.hash]).toEqual({ add: 2, del: 0, files: 1 });
    await expect(route(merge.dir, 'stats', { hashes: '--all' })).rejects.toThrow('hashes');
  });

  it('reads a file at a revision and at its parent', async () => {
    const [, , fix] = await commits();
    expect(await route<GitRevFile>(merge.dir, 'file', { rev: fix.hash, path: 'a.txt' })).toEqual({
      exists: true,
      binary: false,
      content: 'two\n',
    });
    expect((await route<GitRevFile>(merge.dir, 'file', { rev: `${fix.hash}^`, path: 'a.txt' })).content).toBe('one\n');
    expect((await route<GitRevFile>(merge.dir, 'file', { rev: fix.hash, path: 'b.txt' })).exists).toBe(false);
    expect((await route<GitRevFile>(merge.dir, 'file', { rev: 'HEAD~4^', path: 'a.txt' })).exists).toBe(false);
    await expect(route(merge.dir, 'file', { rev: 'main', path: 'a.txt' })).rejects.toThrow('rev');
    await expect(route(merge.dir, 'file', { rev: 'HEAD', path: '../x' })).rejects.toThrow('outside');
  });

  it('serves an image blob at a revision and refuses text paths and bad revs', async () => {
    const { dir, sh } = tempRepo();
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 255]);
    writeFileSync(path.join(dir, 'a.png'), png);
    writeFileSync(path.join(dir, 'a.txt'), 'x\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'add']);
    expect(await route<GitRevFile>(dir, 'file', { rev: 'HEAD', path: 'a.png' })).toMatchObject({ image: true });
    const res = await route<Response>(dir, 'blob', { rev: 'HEAD', path: 'a.png' });
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(png);
    expect((await route<Response>(dir, 'blob', { rev: 'INDEX', path: 'a.png' })).status).toBe(200);
    await expect(route(dir, 'blob', { rev: 'HEAD', path: 'a.txt' })).rejects.toThrow('not an image');
    await expect(route(dir, 'blob', { rev: 'main', path: 'a.png' })).rejects.toThrow('rev');
    await expect(route(dir, 'blob', { rev: 'HEAD^', path: 'a.png' })).rejects.toThrow('no such file');
  });

  it('compares two-dot and three-dot', async () => {
    type Compare = { files: { path: string }[]; commits: { subject: string }[] };
    const two = await route<Compare>(merge.dir, 'compare', { a: 'feature', b: 'origin/main', mode: '2' });
    expect(two.files.map((f) => f.path).sort()).toEqual(['a.txt', 'b.txt']);
    expect(two.commits.map((c) => c.subject)).toEqual(['Fix bug']);
    const three = await route<Compare>(merge.dir, 'compare', { a: 'feature', b: 'origin/main', mode: '3' });
    expect(three.files.map((f) => f.path)).toEqual(['a.txt']);
    await expect(route(merge.dir, 'compare', { a: '--all', b: 'main' })).rejects.toThrow('Pick');
    await expect(route(merge.dir, 'compare', { a: 'nope', b: 'main' })).rejects.toThrow('Unknown ref');
  });

  it('compares a ref with the working tree', async () => {
    const { dir, sh } = tempRepo();
    writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    writeFileSync(path.join(dir, 'gone.txt'), 'x\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'init']);
    writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n');
    writeFileSync(path.join(dir, 'added.txt'), 'new\n');
    sh(['add', 'added.txt']);
    writeFileSync(path.join(dir, 'untracked.txt'), 'u\n');
    rmSync(path.join(dir, 'gone.txt'));
    type Compare = {
      files: { path: string; additions: number; deletions: number }[];
      commits: unknown[];
      from: string;
    };
    const work = await route<Compare>(dir, 'compare', { a: 'HEAD', b: 'WORKTREE', mode: '2' });
    expect(work.files.sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'a.txt', additions: 1, deletions: 0 },
      { path: 'added.txt', additions: 1, deletions: 0 },
      { path: 'gone.txt', additions: 0, deletions: 1 },
    ]);
    expect(work.commits).toEqual([]);
    expect(work.from).toBe(sh(['rev-parse', 'HEAD']));
    await expect(route(dir, 'compare', { a: 'WORKTREE', b: 'HEAD' })).rejects.toThrow('Unknown ref');
  });
});

describe('commit details', () => {
  const commits = async () => (await route<GraphPage>(merge.dir, 'graph')).commits;

  it('lists files with status and counts, a rename with its old path', async () => {
    const [move, mergeC, fix, , init] = await commits();
    const moved = await route<GitCommitDetail>(merge.dir, 'details', { hash: move.hash });
    expect(moved.message).toBe('Move file');
    expect(moved.parents).toEqual([mergeC.hash]);
    expect(moved.files).toEqual([{ status: 'R', from: 'b.txt', path: 'src/Widget.ts', add: 0, del: 0 }]);
    const fixed = await route<GitCommitDetail>(merge.dir, 'details', { hash: fix.hash });
    expect(fixed).toMatchObject({ author: 'Alice Smith', email: 'alice@x', at: fix.at });
    expect(fixed.files).toEqual([{ status: 'M', path: 'a.txt', add: 1, del: 1 }]);
    const merged = await route<GitCommitDetail>(merge.dir, 'details', { hash: mergeC.hash });
    expect(merged.files).toEqual([{ status: 'A', path: 'b.txt', add: 2, del: 0 }]);
    const root = await route<GitCommitDetail>(merge.dir, 'details', { hash: init.hash });
    expect(root.files).toEqual([{ status: 'A', path: 'a.txt', add: 1, del: 0 }]);
    await expect(route(merge.dir, 'details', { hash: '--all' })).rejects.toThrow('hash');
  });

  it('lists every file at a revision, a later moved file at its old path', async () => {
    const [move, mergeC] = await commits();
    const old = await route<GitRevTree>(merge.dir, 'tree', { rev: mergeC.hash });
    expect(old).toEqual({ paths: ['a.txt', 'b.txt'], truncated: false });
    const now = await route<GitRevTree>(merge.dir, 'tree', { rev: move.hash.slice(0, 7) });
    expect(now.paths).toEqual(['a.txt', 'src/Widget.ts']);
    await expect(route(merge.dir, 'tree', { rev: '--all' })).rejects.toThrow('rev');
  });
});
