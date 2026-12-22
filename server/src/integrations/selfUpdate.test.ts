import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RunCommand } from './buildJob.js';
import { appStale, appUpdater, hubNeedsRestart, needsRestart, pullMain } from './selfUpdate.js';

const git =
  (answers: Record<string, string>, calls: string[] = []): RunCommand =>
  async (cmd) => {
    const key = cmd.slice(1, 3).join(' ');
    calls.push(key);
    return answers[key] ?? '';
  };

describe('pullMain', () => {
  it('leaves another branch, a dirty tree or an up-to-date main alone', async () => {
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'feature\n' }))).toEqual([]);
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'main\n', 'status --porcelain': ' M a.ts\n' }))).toEqual([]);
    const calls: string[] = [];
    expect(await pullMain(git({ 'rev-parse --abbrev-ref': 'main\n', 'rev-list --count': '0\n' }, calls))).toEqual([]);
    expect(calls).not.toContain('merge --ff-only');
  });
});

describe('needsRestart', () => {
  it('restarts for server and shared changes only', () => {
    expect(needsRestart(['docs/a.md', 'android/b.kt', 'app/src-tauri/src/lib.rs'])).toBe(false);
    expect(needsRestart(['server/src/x.ts'])).toBe(true);
    expect(needsRestart(['shared/x.ts'])).toBe(true);
  });
});

describe('hubNeedsRestart', () => {
  it('restarts the hub for its own code, shared code and dependencies', () => {
    expect(hubNeedsRestart(['server/src/x.ts', 'docs/a.md'])).toBe(false);
    for (const f of ['assistant/src/server.ts', 'shared/tables.ts', 'bun.lock'])
      expect(hubNeedsRestart([f])).toBe(true);
  });
});

describe('appStale', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'app-stamp-'));
  const stamp = path.join(dir, 'sha');

  it('is stale with no stamp, or when the UI changed since the stamped commit', async () => {
    expect(await appStale(git({}), stamp)).toBe(true);
    writeFileSync(stamp, 'abc\n');
    expect(await appStale(git({ 'diff --name-only': 'desktop/app/src/x.rs\n' }), stamp)).toBe(true);
    expect(await appStale(git({ 'diff --name-only': '' }), stamp)).toBe(false);
  });
});

describe('appUpdater', () => {
  const setup = (diff: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'app-update-'));
    const app = path.join(dir, 'AgentView.app');
    mkdirSync(app);
    const notes: string[] = [];
    const spawns: { cmd: string[]; jobs?: string }[] = [];
    let finish: (code: number) => void = () => undefined;
    const deps = {
      run: git({ 'rev-parse HEAD': 'head1\n', 'diff --name-only': diff }),
      spawn: (cmd: string[], o: { env: Record<string, string | undefined>; signal?: AbortSignal }) => {
        spawns.push({ cmd, jobs: o.env.CARGO_BUILD_JOBS });
        const exited = new Promise<number>((r) => {
          finish = r;
          o.signal?.addEventListener('abort', () => r(143));
        });
        return { pid: process.pid, exited };
      },
      notify: (t: string) => notes.push(t),
      app,
      stamp: path.join(dir, 'built'),
      notified: path.join(dir, 'notified'),
      log: path.join(dir, 'log'),
      off: () => false,
      now: () => 0,
      limit: 30 * 60_000,
    };
    return { deps, notes, spawns, finish: (c: number) => finish(c) };
  };

  it('notifies once per installed app, across restarts and new commits, and never builds', async () => {
    const t = setup('desktop/a.rs\n');
    writeFileSync(t.deps.stamp, 'built1');
    await appUpdater(t.deps).notifyReady();
    await appUpdater(t.deps).notifyReady();
    const later = { ...t.deps, run: git({ 'rev-parse HEAD': 'head2\n', 'diff --name-only': 'desktop/a.rs\n' }) };
    await appUpdater(later).notifyReady();
    expect(t.notes).toEqual(['Desktop app update ready']);
    writeFileSync(t.deps.stamp, 'built2');
    await appUpdater(later).notifyReady();
    expect(t.notes).toHaveLength(2);
    expect(t.spawns).toEqual([]);
  });

  it('stops a build that hangs and says so', async () => {
    const t = setup('desktop/a.rs\n');
    const app = appUpdater({ ...t.deps, limit: 5 });
    expect(await app.build()).toBe(false);
    expect(t.notes).toEqual(['Desktop app build took too long and was stopped, see ~/.agentview/app-update.log.']);
    expect(await app.state()).toBe('ready');
  });
});
