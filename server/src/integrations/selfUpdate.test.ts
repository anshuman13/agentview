import { describe, expect, it } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appStale, needsRestart, pullMain, type Run } from './selfUpdate';

const git = (answers: Record<string, string>, calls: string[] = []): Run => async (cmd) => {
  const key = cmd.slice(1, 3).join(' ');
  calls.push(key);
  return answers[key] ?? '';
};

describe('pullMain', () => {
  it('fast-forwards a clean main and returns the changed files', async () => {
    const calls: string[] = [];
    const files = await pullMain(git({ 'rev-parse --abbrev-ref': 'main\n', 'rev-list --count': '2\n', 'diff --name-only': 'web/a.ts\ndocs/b.md\n' }, calls));
    expect(files).toEqual(['web/a.ts', 'docs/b.md']);
    expect(calls).toContain('merge --ff-only');
  });

  it('leaves another branch, a dirty tree or an up-to-date main alone', async () => {
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'feature\n' }))).toEqual([]);
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'main\n', 'status --porcelain': ' M a.ts\n' }))).toEqual([]);
    const calls: string[] = [];
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'main\n', 'rev-list --count': '0\n' }, calls))).toEqual([]);
    expect(calls).not.toContain('merge --ff-only');
  });
});

describe('needsRestart', () => {
  it('restarts for server, web and shared changes only', () => {
    expect(needsRestart(['docs/a.md', 'android/b.kt', 'app/src-tauri/src/lib.rs'])).toBe(false);
    expect(needsRestart(['server/src/x.ts'])).toBe(true);
    expect(needsRestart(['web/src/x.tsx'])).toBe(true);
  });
});

describe('appStale', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'app-stamp-'));
  const stamp = path.join(dir, 'sha');

  it('is stale with no stamp, or when the UI changed since the stamped commit', async () => {
    expect(await appStale(git({}), stamp)).toBe(true);
    writeFileSync(stamp, 'abc\n');
    expect(await appStale(git({ 'diff --name-only': 'web/src/x.tsx\n' }), stamp)).toBe(true);
    expect(await appStale(git({ 'diff --name-only': '' }), stamp)).toBe(false);
  });
});
