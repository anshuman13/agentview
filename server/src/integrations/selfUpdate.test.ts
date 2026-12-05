import { describe, expect, it } from 'bun:test';
import { needs, pullMain, type Run } from './selfUpdate';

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

describe('needs', () => {
  it('restarts the server for server, web and shared changes and builds the app for UI changes', () => {
    expect(needs(['docs/a.md', 'android/b.kt'])).toEqual({ server: false, app: false });
    expect(needs(['server/src/x.ts'])).toEqual({ server: true, app: false });
    expect(needs(['web/src/x.tsx'])).toEqual({ server: true, app: true });
    expect(needs(['app/src-tauri/src/lib.rs'])).toEqual({ server: false, app: true });
  });
});
