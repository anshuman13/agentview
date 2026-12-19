import { describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { APK_FAILED, apkBuilder } from './apkBuild.js';
import type { RunCommand } from './buildJob.js';

// git answers by its first two arguments; heads is the HEAD after each build, in order.
const setup = (o: { diff?: string; heads?: string[] } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'apk-build-'));
  const keystore = path.join(dir, 'agentview.keystore');
  const sdk = path.join(dir, 'sdk');
  writeFileSync(keystore, 'key');
  mkdirSync(sdk);
  const heads = [...(o.heads ?? ['head1'])];
  const run: RunCommand = async (cmd) => {
    const key = cmd.slice(1, 3).join(' ');
    if (key === 'rev-parse HEAD') return `${heads.length > 1 ? heads.shift() : heads[0]}\n`;
    if (key === 'diff --name-only') return o.diff ?? '';
    return '';
  };
  const notes: string[] = [];
  const spawns: { cmd: string[]; env: Record<string, string | undefined> }[] = [];
  let finish: (code: number) => void = () => undefined;
  const deps = {
    run,
    spawn: (cmd: string[], opts: { env: Record<string, string | undefined>; signal?: AbortSignal }) => {
      spawns.push({ cmd, env: opts.env });
      const exited = new Promise<number>((r) => {
        finish = r;
        opts.signal?.addEventListener('abort', () => r(143));
      });
      return { pid: process.pid, exited };
    },
    notify: (t: string) => notes.push(t),
    built: () => notes.push('built'),
    keystore,
    sdk,
    stamp: path.join(dir, 'apk-built.sha'),
    pid: path.join(dir, 'apk-build.pid'),
    log: path.join(dir, 'apk-build.log'),
    off: () => false,
    now: () => Date.now(),
    limit: 20 * 60_000,
  };
  return { dir, deps, notes, spawns, finish: (c: number) => finish(c) };
};

const tick = async () => {
  for (let i = 0; i < 5; i++) await Bun.sleep(0);
};

describe('apkBuilder', () => {
  it('is off without the keystore, without the SDK, and with AGENTVIEW_NO_SELF_UPDATE', async () => {
    const t = setup();
    expect(apkBuilder(t.deps).enabled()).toBe(true);
    for (const over of [{ keystore: '/nonexistent' }, { sdk: '/nonexistent' }, { off: () => true }]) {
      const b = apkBuilder({ ...t.deps, ...over });
      expect(b.enabled()).toBe(false);
      await b.buildIfStale();
    }
    expect(t.spawns).toEqual([]);
  });

  it('is stale with no stamp or android changes since it, current without', async () => {
    const t = setup();
    expect(await apkBuilder(t.deps).stale()).toBe(true);
    writeFileSync(t.deps.stamp, 'abc\n');
    expect(await apkBuilder(t.deps).stale()).toBe(false);
    expect(await apkBuilder({ ...setup({ diff: 'android/app/x.kt\n' }).deps, stamp: t.deps.stamp }).stale()).toBe(true);
  });

  it('builds after a pull touching android/ only', async () => {
    const t = setup({ diff: 'android/app/x.kt\n' });
    writeFileSync(t.deps.stamp, 'abc');
    const b = apkBuilder(t.deps);
    await b.afterPull(['server/src/x.ts', 'docs/a.md']);
    expect(t.spawns).toEqual([]);
    void b.afterPull(['server/src/x.ts', 'android/app/x.kt']);
    await tick();
    expect(t.spawns).toHaveLength(1);
    expect(t.spawns[0].cmd).toEqual(['nice', '-n', '15', './android/build.sh']);
    expect(t.spawns[0].env.ANDROID_HOME).toBe(t.deps.sdk);
    t.finish(0);
  });

  it('starts nothing while a build runs, also when only a live pid file says so', async () => {
    const t = setup();
    const b = apkBuilder(t.deps);
    const done = b.buildIfStale();
    await tick();
    void b.buildIfStale();
    expect(b.building()).toBe(true);
    const restarted = apkBuilder(t.deps);
    expect(restarted.building()).toBe(true);
    await restarted.buildIfStale();
    expect(t.spawns).toHaveLength(1);
    t.finish(0);
    await done;
    expect(b.building()).toBe(false);
  });

  it('writes the start commit and tells phones on success, and builds again when HEAD moved', async () => {
    const t = setup({ heads: ['head1', 'head2', 'head2'] });
    const done = apkBuilder(t.deps).buildIfStale();
    await tick();
    t.finish(0);
    await tick();
    expect(readFileSync(t.deps.stamp, 'utf8')).toBe('head1');
    expect(t.notes).toEqual(['built']);
    // The stamp is head1 and the fake diff says nothing changed, so a third build would be a bug.
    expect(t.spawns).toHaveLength(1);
    await done;
    const moved = setup({ heads: ['head1', 'head2', 'head2'], diff: 'android/x.kt\n' });
    const again = apkBuilder(moved.deps).buildIfStale();
    await tick();
    moved.finish(0);
    await tick();
    expect(moved.spawns).toHaveLength(2);
    moved.finish(0);
    await again;
    expect(readFileSync(moved.deps.stamp, 'utf8')).toBe('head2');
  });

  it('notifies once on failure and writes no stamp', async () => {
    const t = setup();
    const done = apkBuilder(t.deps).buildIfStale();
    await tick();
    t.finish(1);
    await done;
    expect(t.notes).toEqual([APK_FAILED]);
    expect(existsSync(t.deps.stamp)).toBe(false);
    expect(t.spawns).toHaveLength(1);
  });

  it('stops a build past the limit, notifies once and writes no stamp', async () => {
    const t = setup();
    await apkBuilder({ ...t.deps, limit: 5 }).buildIfStale();
    expect(t.notes).toEqual([APK_FAILED]);
    expect(existsSync(t.deps.stamp)).toBe(false);
    expect(existsSync(t.deps.pid)).toBe(false);
  });
});
