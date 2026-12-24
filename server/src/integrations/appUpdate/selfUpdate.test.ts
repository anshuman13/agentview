import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RunCommand } from './buildJob.js';
import {
  appStale,
  appUpdater,
  hubNeedsRestart,
  needsRestart,
  pullMain,
  renameOrigin,
  tellPeers,
} from './selfUpdate.js';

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

describe('renameOrigin', () => {
  const renamed = async (origin: string, answers = true) => {
    let url = origin;
    const asked: string[] = [];
    await renameOrigin(async (cmd) => {
      if (cmd[1] === 'config') return `${url}\n`;
      if (cmd[1] === 'ls-remote') {
        asked.push(cmd[3]);
        if (!answers) throw new Error('Repository not found');
      }
      if (cmd[1] === 'remote') url = cmd[4];
      return '';
    });
    return { url, asked };
  };

  it('changes only the repo name, for ssh, a host alias and https', async () => {
    for (const [from, to] of [
      ['git@github.com:me/agentview.git', 'git@github.com:me/mekk.git'],
      ['git@github-personal:me/agentview.git', 'git@github-personal:me/mekk.git'],
      ['ssh://git@github.com/me/agentview', 'ssh://git@github.com/me/mekk'],
      ['https://github.com/me/agentview', 'https://github.com/me/mekk'],
      ['https://github.com/agentview/agentview.git', 'https://github.com/agentview/mekk.git'],
    ])
      expect(await renamed(from)).toEqual({ url: to, asked: [to] });
  });

  it('leaves any other remote alone', async () => {
    for (const url of [
      'git@github.com:me/mekk.git',
      'https://github.com/me/my-agentview.git',
      'git@agentview:me/x.git',
    ])
      expect(await renamed(url)).toEqual({ url, asked: [] });
  });

  it('keeps the old address when the new one does not answer', async () => {
    const url = 'git@github.com:me/agentview.git';
    expect(await renamed(url, false)).toEqual({ url, asked: ['git@github.com:me/mekk.git'] });
  });
});

describe('tellPeers', () => {
  it('signals every Mac without asking it to pass the signal on, and names the ones it missed', async () => {
    const sent: string[] = [];
    const send = (async (url: string) => {
      sent.push(url);
      if (url.includes('asleep')) throw new Error('timeout');
      return new Response('{}');
    }) as unknown as typeof fetch;
    expect(await tellPeers(['http://mini', 'http://asleep'], send)).toEqual([
      { url: 'http://mini', ok: true },
      { url: 'http://asleep', ok: false },
    ]);
    expect(sent).toEqual(['http://mini/api/update', 'http://asleep/api/update']);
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
  const setup = (diff: string, installed = 'Mekk.app') => {
    const dir = mkdtempSync(path.join(tmpdir(), 'app-update-'));
    const app = path.join(dir, 'Mekk.app');
    mkdirSync(path.join(dir, installed));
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
      tried: path.join(dir, 'tried'),
      log: path.join(dir, 'log'),
      off: () => false,
      now: () => 0,
      limit: 30 * 60_000,
      again: 60_000,
    };
    return { deps, notes, spawns, finish: (c: number) => finish(c) };
  };

  it('builds a stale app by itself once per commit, across restarts', async () => {
    const t = setup('desktop/a.rs\n');
    writeFileSync(t.deps.stamp, 'built1');
    await appUpdater(t.deps).follow();
    t.finish(1);
    await Bun.sleep(1);
    expect(t.notes).toEqual(['Desktop app build failed, see ~/.mekk/app-update.log.']);
    await appUpdater(t.deps).follow();
    expect(t.spawns).toHaveLength(1);
    await appUpdater({
      ...t.deps,
      run: git({ 'rev-parse HEAD': 'head2\n', 'diff --name-only': 'desktop/a.rs\n' }),
    }).follow();
    expect(t.spawns).toHaveLength(2);
    expect(t.spawns[1].cmd.slice(-3)).toEqual([t.deps.app, 'head2', t.deps.stamp]);
  });

  it('builds a commit that came in during a build once that has ended', async () => {
    const t = setup('desktop/a.rs\n');
    let head = 'head1';
    const app = appUpdater({
      ...t.deps,
      again: 5,
      run: async (cmd) => (cmd[1] === 'rev-parse' ? head : 'desktop/a.rs\n'),
    });
    await app.follow();
    await Bun.sleep(1);
    head = 'head2';
    await app.follow();
    expect(t.spawns).toHaveLength(1);
    t.finish(0);
    await Bun.sleep(20);
    expect(t.spawns).toHaveLength(2);
    expect(t.notes).toEqual([]);
  });

  it('finds the installed app under its new or its old name', async () => {
    for (const name of ['Mekk.app', 'AgentView.app'])
      expect(await appUpdater(setup('desktop/a.rs\n', name).deps).state()).toBe('ready');
    expect(await appUpdater(setup('desktop/a.rs\n', 'Other.app').deps).state()).toBe('none');
  });

  it('stops a build that hangs and says so', async () => {
    const t = setup('desktop/a.rs\n');
    const app = appUpdater({ ...t.deps, limit: 5 });
    expect(await app.build()).toBe(false);
    expect(t.notes).toEqual(['Desktop app build took too long and was stopped, see ~/.mekk/app-update.log.']);
    expect(await app.state()).toBe('ready');
  });
});
