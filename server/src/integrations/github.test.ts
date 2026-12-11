import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'bun:test';

const calls: string[][] = [];
const pr = (number: number, updatedAt = '2026-10-23T10:00:00Z') => ({
  number,
  title: `PR ${number}`,
  author: { login: 'me' },
  headRefName: 'b',
  isDraft: false,
  reviewDecision: '',
  statusCheckRollup: [],
  updatedAt,
  url: '',
  additions: 1,
  deletions: 0,
});
let listed = [pr(1), pr(2)];
let failing = false;

const realExec = await import('../../../shared/node/exec.js').then((m) => ({ ...m }));
// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realModule = { ...(await import('../../../shared/node/exec.js')) };
afterAll(() => vi.mock('../../../shared/node/exec.js', () => realModule));
vi.mock('../../../shared/node/exec.js', () => ({
  ...realExec,
  exec: async (_cmd: string, args: string[]) => {
    calls.push(args);
    if (failing) throw new Error('no git remotes found');
    const out =
      args[1] === 'list'
        ? args.includes('user-review-requested:@me')
          ? [listed[0]]
          : listed
        : args[1] === 'view'
          ? { body: 'b', reviews: [], comments: [], files: [], commits: [], statusCheckRollup: [] }
          : 'diff --git a/x b/x';
    return { stdout: typeof out === 'string' ? out : JSON.stringify(out), stderr: '' };
  },
}));

const { branchPrs, fixPrompt, github, listPrs, repoKey } = await import('./github.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
const listCalls = () => calls.filter((a) => a[1] === 'list').length;
const viewCalls = () => calls.filter((a) => a[1] === 'view').length;

describe('listPrs', () => {
  beforeEach(() => {
    calls.length = 0;
    vi.useRealTimers();
  });

  it('serves the last list at once and refreshes behind it when old', async () => {
    const cwd = `/repo-${Math.random()}`;
    const first = await listPrs(cwd);
    expect(first.map((p) => p.number)).toEqual([1, 2]);
    // Each PR names its repository, so the web matches it only with a chat in the same repo.
    expect(first.map((p) => p.repo)).toEqual([repoKey(cwd), repoKey(cwd)]);
    expect(listCalls()).toBe(3);
    await listPrs(cwd);
    expect(listCalls()).toBe(3);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    listed = [pr(3), pr(1), pr(2)];
    const stale = await listPrs(cwd);
    expect(stale.map((p) => p.number)).toEqual([1, 2]);
    await tick();
    expect(listCalls()).toBe(6);
    expect((await listPrs(cwd)).map((p) => p.number)).toEqual([3, 1, 2]);
    vi.restoreAllMocks();
  });

  it('shares one refresh between callers and caches detail by updatedAt', async () => {
    const cwd = `/repo-${Math.random()}`;
    await Promise.all([listPrs(cwd, true), listPrs(cwd, true)]);
    expect(listCalls()).toBe(3);
    expect(viewCalls()).toBe(0);
    await github(cwd, 'GET', new URL('http://x/api/gh/prs'), async () => '');
    await tick();
    const prefetched = viewCalls();
    expect(prefetched).toBe(1);
    const url = new URL(`http://x/api/gh/pr/${listed[0].number}`);
    await github(cwd, 'GET', url, async () => '');
    expect(viewCalls()).toBe(prefetched);
    listed = listed.map((p) => (p.number === listed[0].number ? { ...p, updatedAt: '2026-10-23T11:00:00Z' } : p));
    await github(cwd, 'GET', new URL('http://x/api/gh/prs?fresh'), async () => '');
    await tick();
    expect(viewCalls()).toBe(prefetched + 1);
  });
});

describe('fixPrompt', () => {
  const pr = { number: 7, title: 'Add x', branch: 'feat/x' };
  const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');

  it('holds the check, the last 80 log lines and the do-not-push instruction', () => {
    const text = fixPrompt(pr, 'lint', `${lines}\n\n`, true);
    expect(text).toContain('"lint"');
    expect(text).toContain('line 199');
    expect(text).toContain('line 120');
    expect(text).not.toContain('line 119');
    expect(text).toContain('run the checks. Do not push.');
    expect(text).not.toContain('no local checkout');
  });

  it('says so when there is no local checkout or no log', () => {
    const text = fixPrompt(pr, 'lint', '', false);
    expect(text).toContain('no local checkout of feat/x');
    expect(text).toContain('No log was available');
  });
});

describe('repoKey', () => {
  it('gives a git worktree the key of its main checkout', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'repokey-'));
    mkdirSync(path.join(root, 'main/.git/worktrees/wt'), { recursive: true });
    writeFileSync(path.join(root, 'main/.git/worktrees/wt/commondir'), '../..\n');
    mkdirSync(path.join(root, 'wt'));
    writeFileSync(path.join(root, 'wt/.git'), `gitdir: ${path.join(root, 'main/.git/worktrees/wt')}\n`);
    expect([repoKey(path.join(root, 'wt')), repoKey(path.join(root, 'main')), repoKey('/nope')]).toEqual([
      path.join(root, 'main'),
      path.join(root, 'main'),
      '/nope',
    ]);
    rmSync(root, { recursive: true, force: true });
  });
});

describe('branchPrs', () => {
  it('lists open PRs by head branch from the cached list', async () => {
    const cwd = `/repo-${Math.random()}`;
    listed = [
      { ...pr(4), headRefName: 'fix-login', url: 'https://github.com/o/r/pull/4' },
      { ...pr(5), isDraft: true },
    ];
    expect(await branchPrs(cwd)).toEqual([
      { branch: 'fix-login', number: 4, url: 'https://github.com/o/r/pull/4', state: 'open' },
      { branch: 'b', number: 5, url: '', state: 'draft' },
    ]);
    calls.length = 0;
    await branchPrs(cwd);
    expect(calls).toEqual([]);
  });

  it('is empty without gh or a GitHub remote', async () => {
    failing = true;
    expect(await branchPrs(`/repo-${Math.random()}`)).toEqual([]);
    failing = false;
  });
});
