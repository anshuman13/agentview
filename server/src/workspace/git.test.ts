import { gitEnv } from '../../../testing.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';
import { jobRepo, sh as repoSh } from './testRepo.js';
import { gitRoute, gitStatus, parseStatus, parseLog, parseNumstat } from './git.js';

const repo = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-'));
const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, env: gitEnv() });
sh('init', '-q', '-b', 'main');
sh('config', 'user.email', 't@t');
sh('config', 'user.name', 't');
writeFileSync(path.join(repo, 'a.txt'), 'a\n');
writeFileSync(path.join(repo, 'gone.txt'), 'g\n');
sh('add', '.');
sh('commit', '-q', '-m', 'init');
afterAll(() => rmSync(repo, { recursive: true, force: true }));

const route = (r: string, body: Record<string, unknown> | null = null, q = '') =>
  gitRoute(repo, r, new URLSearchParams(q), body);
const status = () => route('status') as unknown as Promise<ReturnType<typeof parseStatus>>;

describe('parseStatus', () => {
  it('reads branch, ahead/behind, renames and both index and worktree changes', () => {
    const out = [
      '# branch.oid abc',
      '# branch.head main',
      '# branch.ab +2 -1',
      '1 MM N... 100644 100644 100644 a b src/x y.ts',
      '2 R. N... 100644 100644 100644 a b R100 new.ts',
      'old.ts',
      '? src/new.ts',
      'u UU N... 100644 100644 100644 100644 a b c src/both.ts',
      '',
    ].join('\0');
    expect(parseStatus(out, 'src/')).toEqual({
      branch: 'main',
      head: 'abc',
      ahead: 2,
      behind: 1,
      files: [
        { path: 'x y.ts', status: 'M', staged: true },
        { path: 'x y.ts', status: 'M', staged: false },
        { path: 'new.ts', status: '?', staged: false },
        { path: 'both.ts', status: 'M', staged: false, conflict: true },
      ],
      hashes: { 's:x y.ts': 'b' },
    });
  });
});

describe('gitRoute', () => {
  it('stages, unstages, diffs, discards and commits', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'b\n');
    rmSync(path.join(repo, 'gone.txt'));
    mkdirSync(path.join(repo, 'd'));
    writeFileSync(path.join(repo, 'd/new.txt'), 'n\n');
    expect((await status()).files).toEqual([
      { path: 'a.txt', status: 'M', staged: false },
      { path: 'gone.txt', status: 'D', staged: false },
      { path: 'd/new.txt', status: '?', staged: false },
    ]);
    const hashes = (await status()).hashes ?? {};
    expect(Object.keys(hashes).sort()).toEqual(['w:a.txt', 'w:d/new.txt']);
    writeFileSync(path.join(repo, 'a.txt'), 'c\n');
    expect((await status()).hashes?.['w:a.txt']).not.toBe(hashes['w:a.txt']);
    writeFileSync(path.join(repo, 'a.txt'), 'b\n');
    expect(((await route('diff', null, 'path=d/new.txt')) as { diff: string }).diff).toContain('+n');
    await route('stage', { paths: ['a.txt', 'gone.txt'] });
    expect(((await route('diff', null, 'path=a.txt&staged=true')) as { diff: string }).diff).toContain('+b');
    await route('unstage', { paths: ['gone.txt'] });
    expect((await status()).files.filter((f) => f.staged)).toEqual([{ path: 'a.txt', status: 'M', staged: true }]);
    await route('discard', { paths: ['gone.txt', 'd/new.txt'] });
    expect(existsSync(path.join(repo, 'd/new.txt'))).toBe(false);
    expect(readFileSync(path.join(repo, 'gone.txt'), 'utf8')).toBe('g\n');
    await route('commit', { message: 'change a' });
    expect((await status()).files).toEqual([]);
  });

  it('reverts staged, modified, added and untracked files to HEAD', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
    await route('stage', { paths: ['a.txt'] });
    writeFileSync(path.join(repo, 'a.txt'), 'changed again\n');
    writeFileSync(path.join(repo, 'added.txt'), 'x\n');
    await route('stage', { paths: ['added.txt'] });
    writeFileSync(path.join(repo, 'loose.txt'), 'y\n');
    await route('revert', { paths: ['a.txt', 'added.txt', 'loose.txt'] });
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('b\n');
    expect(existsSync(path.join(repo, 'added.txt'))).toBe(false);
    expect(existsSync(path.join(repo, 'loose.txt'))).toBe(false);
    expect((await status()).files).toEqual([]);
  });

  it('reverts a staged rename to the old path', async () => {
    sh('mv', 'gone.txt', 'moved.txt');
    await route('revert', { paths: ['moved.txt'] });
    expect(existsSync(path.join(repo, 'moved.txt'))).toBe(false);
    expect(readFileSync(path.join(repo, 'gone.txt'), 'utf8')).toBe('g\n');
    expect((await status()).files).toEqual([]);
  });

  it('rejects paths outside the folder and mutations without a body', async () => {
    await expect(route('stage', { paths: ['../x'] })).rejects.toThrow('outside');
    await expect(route('revert', { paths: ['../x'] })).rejects.toThrow('outside');
    await expect(route('revert', { paths: [] })).rejects.toThrow('No paths');
    await expect(route('stage')).rejects.toThrow('POST');
    await expect(route('commit', { message: ' ' })).rejects.toThrow('empty');
  });

  it('changes head after a commit made outside, on a branch without an upstream', async () => {
    const before = await status();
    expect(before.head).toBe(sh('rev-parse', 'HEAD').toString().trim());
    writeFileSync(path.join(repo, 'outside.txt'), 'o\n');
    sh('add', 'outside.txt');
    sh('commit', '-q', '-m', 'outside');
    const after = await status();
    expect(after).toMatchObject({ branch: before.branch, ahead: 0, behind: 0 });
    expect(after.head).toBe(sh('rev-parse', 'HEAD').toString().trim());
    expect(after.head).not.toBe(before.head);
  });
});

describe('parseNumstat', () => {
  it('reads counts, binaries and renames', () => {
    expect(
      parseNumstat('3\t1\tsrc/a.ts\n-\t-\timg/logo.png\n0\t0\tsrc/{old => new}/b.ts\n2\t0\tdocs/x.md => docs/y.md\n'),
    ).toEqual([
      { path: 'src/a.ts', add: 3, del: 1 },
      { path: 'img/logo.png', add: 0, del: 0 },
      { path: 'src/new/b.ts', add: 0, del: 0 },
      { path: 'docs/y.md', add: 2, del: 0 },
    ]);
  });
});

describe('parseLog', () => {
  it('reads hash, subject and time in milliseconds', () => {
    expect(parseLog('abc1234\x1f1700000000\x1fFix a\x1fb\ndef5678\x1f1699999000\x1fAdd c\n')).toEqual([
      { hash: 'abc1234', subject: 'Fix a\x1fb', at: 1700000000000 },
      { hash: 'def5678', subject: 'Add c', at: 1699999000000 },
    ]);
  });
});

describe('git log route', () => {
  it('lists commits since a time and rejects a bad since', async () => {
    const r = (await route('log', null, 'since=0')) as { commits: { subject: string }[] };
    expect(r.commits.at(-1)?.subject).toBe('init');
    expect(((await route('log', null, `since=${Date.now() + 60_000}`)) as { commits: unknown[] }).commits).toEqual([]);
    await expect(route('log', null, 'since=abc')).rejects.toThrow('since');
    await expect(route('log', null)).rejects.toThrow('since');
  });
});

describe('gitStatus', () => {
  it('shares one next run among calls made while one runs, and that run sees later edits', async () => {
    const first = gitStatus(repo);
    writeFileSync(path.join(repo, 'later.txt'), 'x\n');
    const [second, third] = [gitStatus(repo), gitStatus(repo)];
    expect(second).toBe(third);
    expect(second).not.toBe(first);
    expect((await second).files.some((f) => f.path === 'later.txt')).toBe(true);
    await first;
    rmSync(path.join(repo, 'later.txt'));
  });
});

describe('branch commits and one commit', () => {
  it('lists the commits since the base and shows one commit, a root commit against the empty tree', async () => {
    const { root, dir } = jobRepo();
    try {
      writeFileSync(path.join(dir, 'one.txt'), '1\n');
      repoSh(dir, 'add', '.');
      repoSh(dir, 'commit', '-q', '-m', 'Add one');
      writeFileSync(path.join(dir, 'two.txt'), '2\n');
      repoSh(dir, 'add', '.');
      repoSh(dir, 'commit', '-q', '-m', 'Add two');
      const b = (await gitRoute(dir, 'branch', new URLSearchParams(), null)) as unknown as {
        files: { path: string }[];
        commits: { hash: string; subject: string }[];
      };
      expect(b.files.map((f) => f.path)).toEqual(['one.txt', 'two.txt']);
      expect(b.commits.map((c) => c.subject)).toEqual(['Add two', 'Add one']);
      const one = (await gitRoute(dir, 'show', new URLSearchParams({ hash: b.commits[1].hash }), null)) as unknown as {
        files: { path: string; additions: number }[];
        diff: string;
      };
      expect<unknown>(one.files).toEqual([{ path: 'one.txt', additions: 1, deletions: 0 }]);
      expect(one.diff).toContain('+1');
      const first = repoSh(dir, 'rev-list', '--max-parents=0', 'HEAD').trim();
      expect(
        ((await gitRoute(dir, 'show', new URLSearchParams({ hash: first }), null)) as unknown as { files: unknown[] })
          .files,
      ).toEqual([]);
      await expect(gitRoute(dir, 'show', new URLSearchParams({ hash: '--output=x' }), null)).rejects.toThrow('hash');
      repoSh(dir, 'branch', 'mid', b.commits[1].hash);
      const list = (await gitRoute(dir, 'branches', new URLSearchParams(), null)) as unknown as {
        branches: string[];
        base: string;
      };
      expect(list).toEqual({ branches: ['jobs/test-1', 'main', 'mid', 'origin/main'], base: 'main' });
      const mid = (await gitRoute(dir, 'branch', new URLSearchParams({ base: 'mid' }), null)) as unknown as {
        base: string;
        files: { path: string }[];
      };
      expect(mid.base).toBe('mid');
      expect(mid.files.map((f) => f.path)).toEqual(['two.txt']);
      for (const base of ['gone', '--output=x']) {
        const back = (await gitRoute(dir, 'branch', new URLSearchParams({ base }), null)) as unknown as {
          base: string;
          files: unknown[];
        };
        expect(back.base).toBe('main');
        expect(back.files).toHaveLength(2);
      }
      writeFileSync(path.join(dir, 'two.txt'), '2\n3\n');
      writeFileSync(path.join(dir, 'new.txt'), 'n\n');
      const work = (await gitRoute(dir, 'branch', new URLSearchParams({ scope: 'uncommitted' }), null)) as unknown as {
        scope: string;
        files: { path: string }[];
        commits: unknown[];
      };
      expect(work.scope).toBe('uncommitted');
      expect(work.files.map((f) => f.path)).toEqual(['new.txt', 'two.txt']);
      expect(work.commits).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('deny rules on Source Control writes', () => {
  const guarded = mkdtempSync(path.join(os.tmpdir(), 'agentview-git-deny-'));
  const run = (...args: string[]) => execFileSync('git', args, { cwd: guarded, env: gitEnv() });
  run('init', '-q', '-b', 'main');
  afterAll(() => rmSync(guarded, { recursive: true, force: true }));
  const deny = (file: string, rule: string) => {
    mkdirSync(path.join(guarded, '.claude'), { recursive: true });
    writeFileSync(path.join(guarded, '.claude', file), JSON.stringify({ permissions: { deny: [rule] } }));
  };

  it('refuses a denied discard and honours settings.local.json', async () => {
    deny('settings.json', 'Bash(git clean*)');
    writeFileSync(path.join(guarded, 'loose.txt'), 'x\n');
    await expect(gitRoute(guarded, 'discard', new URLSearchParams(), { paths: ['loose.txt'] })).rejects.toThrow(
      'Blocked by the deny rules: git clean*',
    );
    expect(existsSync(path.join(guarded, 'loose.txt'))).toBe(true);
    deny('settings.local.json', 'Bash(git add:*)');
    await expect(gitRoute(guarded, 'stage', new URLSearchParams(), { paths: ['loose.txt'] })).rejects.toThrow(
      'Blocked by the deny rules: git add:*',
    );
  });
});
