import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'bun:test';
import { gitEnv } from '../../../../testing.js';
import type { GitCommitDetail, GitRevFile, GraphPage, GraphSearch } from '../../../../shared/protocol.js';
import { route, tempRepo } from './testRepo.js';
import { parseRefs } from './graph.js';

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

describe('stats, file and compare', () => {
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

  it('compares a first commit with nothing', async () => {
    const { dir, sh } = tempRepo();
    writeFileSync(path.join(dir, 'a.txt'), 'x\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'add']);
    const first = sh(['rev-list', '--max-parents=0', 'HEAD']).trim();
    const a = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    const r = await route<{ commits: unknown[]; from: string }>(dir, 'compare', { a, b: first });
    expect(r).toMatchObject({ from: a, commits: [{}] });
  });

  it('names the commit a merge base compare starts from', async () => {
    const { dir, sh } = tempRepo();
    writeFileSync(path.join(dir, 'a.txt'), 'x\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'add']);
    const base = sh(['rev-parse', 'HEAD']).trim();
    sh(['branch', 'side']);
    sh(['commit', '-q', '--allow-empty', '-m', 'main']);
    sh(['checkout', '-q', 'side']);
    sh(['commit', '-q', '--allow-empty', '-m', 'side']);
    expect(await route<{ from: string }>(dir, 'compare', { a: 'main', b: 'side', mode: '3' })).toMatchObject({
      from: base,
    });
  });

  it('has the files that are new since, also those never committed, but none kept out of git', async () => {
    type Compared = { files: { path: string; additions: number; deletions: number; new?: true }[]; to?: string };
    const { dir, sh } = tempRepo();
    writeFileSync(path.join(dir, 'a.txt'), 'x\n');
    writeFileSync(path.join(dir, '.gitignore'), '*.log\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'add']);
    sh(['checkout', '-q', '-b', 'side']);
    writeFileSync(path.join(dir, 'added.txt'), 'one\ntwo\n');
    sh(['add', '.']);
    sh(['commit', '-q', '-m', 'side']);
    const added = { path: 'added.txt', additions: 2, deletions: 0, new: true as const };
    const commits = await route<Compared>(dir, 'compare', { a: 'main', b: 'side' });
    expect(commits).toMatchObject({ files: [added], to: sh(['rev-parse', 'side']) });

    writeFileSync(path.join(dir, 'a.txt'), 'x\ny\n');
    writeFileSync(path.join(dir, 'kept-out.log'), 'no\n');
    mkdirSync(path.join(dir, 'made'));
    // More than a review takes: here none is left out without a word.
    for (let i = 0; i < 210; i++) writeFileSync(path.join(dir, `made/[${i}].txt`), 'x\n');
    const before = sh(['status', '--porcelain', '-uall']);
    const { files } = await route<Compared>(dir, 'compare', { a: 'main', b: 'WORKTREE' });
    expect(files).toHaveLength(212);
    expect(files.slice(0, 2)).toEqual([{ path: 'a.txt', additions: 1, deletions: 0 }, added]);
    expect(files.slice(2).every((f) => f.new && f.path.startsWith('made/') && f.additions === 1)).toBe(true);
    expect(sh(['status', '--porcelain', '-uall'])).toBe(before);
  });
});
