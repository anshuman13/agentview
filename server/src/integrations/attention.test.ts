import { afterAll, describe, expect, it, vi } from 'bun:test';
import { mkdtempSync, promises as realFs, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PullRequest } from '../../../shared/protocol.js';

// Bun keeps a module mock for every later test file, so the real module goes back after this one.
const realFsModule = { ...(await import('node:fs/promises')) };
afterAll(() => vi.mock('node:fs/promises', () => realFsModule));
vi.mock('node:fs/promises', () => ({ ...realFs, writeFile: vi.fn(async () => undefined) }));
const { dismissAttention, fixCi, itemsFor, loadFixes, merge } = await import('./attention.js');

const pr = (n: number, p: Partial<PullRequest> = {}): PullRequest => ({
  number: n,
  title: `PR ${n}`,
  author: 'me',
  branch: `b${n}`,
  draft: false,
  review: '',
  checks: 'success',
  updatedAt: '',
  url: `https://github.com/o/r/pull/${n}`,
  sha: `sha${n}`,
  additions: 0,
  deletions: 0,
  mine: true,
  reviewRequested: false,
  ...p,
});

describe('itemsFor', () => {
  it('flags my failing, reviewed and approved PRs, review requests and assigned issues', () => {
    const items = itemsFor(
      '/w/r',
      [
        pr(1, { checks: 'failure' }),
        pr(2, { review: 'CHANGES_REQUESTED' }),
        pr(3, { mine: false, reviewRequested: true }),
        pr(4, { review: 'APPROVED' }),
        pr(5, { review: 'APPROVED', draft: true }),
        pr(6, { checks: 'pending' }),
      ],
      [{ number: 9, title: 'Bug', url: 'https://github.com/o/r/issues/9', updatedAt: '' }],
    );
    expect(items.map((i) => `${i.kind}:${i.number}`)).toEqual(['ci:1', 'changes:2', 'review:3', 'ready:4', 'issue:9']);
    expect(items[0].repo).toBe('r');
    expect(items[0].prompt).toContain('gh pr checks 1');
    expect(items[0].prompt).toContain('branch b1');
  });
});

describe('merge', () => {
  it('alerts again when an item disappears for a week and comes back', () => {
    const one = () => itemsFor('/w/r', [pr(7, { checks: 'failure' })], []);
    merge(one(), 0);
    merge([], 8 * 24 * 60 * 60_000);
    expect(merge(one(), 8 * 24 * 60 * 60_000 + 1)).toHaveLength(1);
  });
});

describe('dismissals', () => {
  it('survive a poll that misses the item and end when it has been gone for a week', () => {
    const day = 24 * 60 * 60_000;
    const item = () => itemsFor('/w/r', [pr(9, { checks: 'failure' })], []);
    const id = item()[0].id;
    expect(merge(item(), 0).map((i) => i.id)).toContain(id);
    dismissAttention(id);
    merge([], day);
    merge(item(), 2 * day);
    expect(merge(item(), 2 * day).map((i) => i.id)).not.toContain(id);
    merge([], 10 * day);
    expect(merge(item(), 10 * day).map((i) => i.id)).toContain(id);
  });
});

describe('fixCi', () => {
  it('starts one fix chat per failing head commit on listed repos', async () => {
    const fix = vi.fn(async (it: { number: number; id: string }) => `chat${it.number}`);
    const started = new Map<string, string>();
    const items = () =>
      itemsFor('/w/r', [pr(1, { checks: 'failure' }), pr(2, { checks: 'failure', review: 'CHANGES_REQUESTED' })], []);
    const first = items();
    await fixCi(first, ['r'], fix, started);
    expect(fix.mock.calls.map((c) => c[0].id)).toEqual([
      'ci:https://github.com/o/r/pull/1',
      'ci:https://github.com/o/r/pull/2',
    ]);
    expect(first.map((i) => i.fixing)).toEqual(['chat1', 'chat2', undefined]);
    const again = items();
    await fixCi(again, ['r'], fix, started);
    expect(fix).toHaveBeenCalledTimes(2);
    expect(again[0].fixing).toBe('chat1');
    const pushed = itemsFor('/w/r', [pr(1, { checks: 'failure', sha: 'sha1b' })], []);
    await fixCi(pushed, ['r'], fix, started);
    expect(fix).toHaveBeenCalledTimes(3);
  });

  it('does not start a second chat for a commit saved before a restart', async () => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'autofix-')), 'autofix.json');
    writeFileSync(file, JSON.stringify({ sha1: 'chat1' }));
    const fix = vi.fn(async () => 'chat9');
    const list = itemsFor('/w/r', [pr(1, { checks: 'failure' })], []);
    await fixCi(list, [], fix, await loadFixes(file));
    expect(fix).not.toHaveBeenCalled();
    expect(list[0].fixing).toBe('chat1');
    expect((await loadFixes(path.join(path.dirname(file), 'none.json'))).size).toBe(0);
  });
});
