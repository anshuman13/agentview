import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RunCommand } from './buildJob.js';
import { appStale, appUpdater, needsRestart, pullMain, SIGNING_FAILURE } from './selfUpdate.js';

const git =
  (answers: Record<string, string>, calls: string[] = []): RunCommand =>
  async (cmd) => {
    const key = cmd.slice(1, 3).join(' ');
    calls.push(key);
    return answers[key] ?? '';
  };

describe('pullMain', () => {
  it('fast-forwards a clean main and returns the changed files', async () => {
    const calls: string[] = [];
    const files = await pullMain(
      git(
        { 'rev-parse --abbrev-ref': 'main\n', 'rev-list --count': '2\n', 'diff --name-only': 'web/a.ts\ndocs/b.md\n' },
        calls,
      ),
    );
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

  it('restarts for the start script the menu bar app runs', () => {
    expect(needsRestart(['scripts/serve.sh'])).toBe(true);
    expect(needsRestart(['serve.sh'])).toBe(true);
    expect(needsRestart(['scripts/lint.ts'])).toBe(false);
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
    const t = setup('web/a.ts\n');
    writeFileSync(t.deps.stamp, 'built1');
    await appUpdater(t.deps).notifyReady();
    await appUpdater(t.deps).notifyReady();
    const later = { ...t.deps, run: git({ 'rev-parse HEAD': 'head2\n', 'diff --name-only': 'web/a.ts\n' }) };
    await appUpdater(later).notifyReady();
    expect(t.notes).toEqual(['Desktop app update ready']);
    writeFileSync(t.deps.stamp, 'built2');
    await appUpdater(later).notifyReady();
    expect(t.notes).toHaveLength(2);
    expect(t.spawns).toEqual([]);
  });

  it('reports none, current and ready', async () => {
    const t = setup('');
    writeFileSync(t.deps.stamp, 'abc');
    expect(await appUpdater(t.deps).state()).toBe('current');
    expect(await appUpdater({ ...t.deps, off: () => true }).state()).toBe('none');
    expect(await appUpdater({ ...t.deps, app: '/nonexistent/AgentView.app' }).state()).toBe('none');
    expect(await appUpdater({ ...setup('web/a.ts\n').deps }).state()).toBe('ready');
  });

  it('starts one low-priority build on request and stamps it', async () => {
    const t = setup('web/a.ts\n');
    const app = appUpdater(t.deps);
    expect(await app.request()).toBe('building');
    expect(await app.request()).toBe('building');
    expect(await app.state()).toBe('building');
    await Bun.sleep(0);
    expect(t.spawns).toHaveLength(1);
    expect(t.spawns[0].cmd.slice(0, 4)).toEqual(['nice', '-n', '15', 'sh']);
    expect(t.spawns[0].jobs).toBe('2');
    t.finish(0);
    await Bun.sleep(0);
    await Bun.sleep(0);
    expect(readFileSync(t.deps.stamp, 'utf8')).toBe('head1');
    expect(t.notes).toEqual(['New desktop app installed: reopen AgentView.']);
  });

  it('says so when the build fails', async () => {
    const t = setup('web/a.ts\n');
    const app = appUpdater(t.deps);
    const done = app.build();
    await Bun.sleep(0);
    t.finish(1);
    expect(await done).toBe(false);
    expect(t.notes).toEqual(['Desktop app build failed, see ~/.agentview/app-update.log.']);
  });

  it('names the missing signing certificate when env.sh stops the build', async () => {
    const t = setup('web/a.ts\n');
    const done = appUpdater(t.deps).build();
    await Bun.sleep(0);
    writeFileSync(t.deps.log, '$ vite build\nAgentView signing: no "AgentView Local" code signing certificate\n');
    t.finish(1);
    expect(await done).toBe(false);
    expect(t.notes).toEqual([SIGNING_FAILURE]);
  });

  it('copies the new app beside the installed one before it replaces it', async () => {
    const t = setup('web/a.ts\n');
    void appUpdater(t.deps).build();
    await Bun.sleep(0);
    const script = t.spawns[0].cmd[5];
    expect(
      script.indexOf(`cp -R app/src-tauri/target/release/bundle/macos/AgentView.app "${t.deps.app}.new"`),
    ).toBeGreaterThan(0);
    expect(script.indexOf(`cp -R`)).toBeLessThan(script.indexOf(`rm -rf "${t.deps.app}" `));
    expect(script).toEndWith(`mv "${t.deps.app}.new" "${t.deps.app}"`);
    t.finish(0);
  });

  it('sees a build a restarted server left running, and drops a dead one', async () => {
    const t = setup('web/a.ts\n');
    expect(await appUpdater(t.deps).request()).toBe('building');
    await Bun.sleep(0);
    const after = appUpdater(t.deps);
    expect(await after.request()).toBe('building');
    await Bun.sleep(0);
    expect(t.spawns).toHaveLength(1);
    t.finish(0);
    await Bun.sleep(0);
    await Bun.sleep(0);
    expect(await after.state()).toBe('ready');
    writeFileSync(path.join(path.dirname(t.deps.stamp), 'app-build.pid'), '999999');
    expect(await appUpdater({ ...t.deps, run: git({ 'diff --name-only': 'web/a.ts\n' }) }).state()).toBe('ready');
  });

  it('stops a build that hangs and says so', async () => {
    const t = setup('web/a.ts\n');
    const app = appUpdater({ ...t.deps, limit: 5 });
    expect(await app.build()).toBe(false);
    expect(t.notes).toEqual(['Desktop app build took too long and was stopped, see ~/.agentview/app-update.log.']);
    expect(await app.state()).toBe('ready');
  });
});
