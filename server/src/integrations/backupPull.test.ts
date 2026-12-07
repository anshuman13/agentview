import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubRunsHere } from './assistant.js';
import { backupAgeWatch, backupChecks, HUB_COPIES, LOCAL_COPIES, pullBackups } from './backupPull.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-07T12:00:00Z');
const dirs: string[] = [];

function folder(ageDays: number, name = 'assistant-2026-12-01.db') {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
  dirs.push(dir);
  const file = path.join(dir, name);
  writeFileSync(file, 'x');
  const at = new Date(NOW - ageDays * DAY);
  utimesSync(file, at, at);
  return dir;
}

function watch(dir: string, copies = HUB_COPIES) {
  const posts: string[] = [];
  return { posts, check: backupAgeWatch(dir, copies, (title) => posts.push(title)) };
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('backupAgeWatch', () => {
  it('posts once when the newest hub copy is 3 days old', () => {
    const { posts, check } = watch(folder(3));
    check(NOW);
    expect(posts).toEqual(['Hub backups are 3 days old']);
  });

  it('posts nothing for a 1 day old copy', () => {
    const { posts, check } = watch(folder(1));
    check(NOW);
    expect(posts).toEqual([]);
  });

  it('does not post again the same day, but does the next day', () => {
    const { posts, check } = watch(folder(3));
    check(NOW);
    check(NOW + 3_600_000);
    expect(posts).toHaveLength(1);
    check(NOW + DAY);
    expect(posts).toEqual(['Hub backups are 3 days old', 'Hub backups are 4 days old']);
  });

  it('remembers the warned day across a restart', () => {
    const dir = folder(3);
    const first = watch(dir);
    first.check(NOW);
    const second = watch(dir);
    second.check(NOW + 60_000);
    expect([...first.posts, ...second.posts]).toEqual(['Hub backups are 3 days old']);
  });

  it('posts nothing when there is no hub copy yet', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
    dirs.push(dir);
    const { posts, check } = watch(dir);
    check(NOW);
    expect(posts).toEqual([]);
  });

  it('posts once when no hub copy has arrived 3 days after the first check', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
    dirs.push(dir);
    const { posts, check } = watch(dir);
    check(NOW);
    expect(posts).toEqual([]);
    const later = watch(dir);
    later.check(NOW + 3 * DAY);
    later.check(NOW + 3 * DAY + 60_000);
    expect(later.posts).toEqual(['No hub backups pulled']);
  });
});

describe("backupAgeWatch over this Mac's own backups", () => {
  it('posts once when the newest state tarball is 3 days old', () => {
    const { posts, check } = watch(folder(3, 'state-2026-12-04.tgz'), LOCAL_COPIES);
    check(NOW);
    check(NOW + 60_000);
    expect(posts).toEqual(['Mac backups are 3 days old']);
  });

  it('posts nothing for a 1 day old state tarball', () => {
    const { posts, check } = watch(folder(1, 'state-2026-12-06.tgz'), LOCAL_COPIES);
    check(NOW);
    expect(posts).toEqual([]);
  });

  it('ignores a fresh hub copy when the state tarball is old', () => {
    const dir = folder(3, 'state-2026-12-04.tgz');
    writeFileSync(path.join(dir, 'assistant-2026-12-07.db'), 'x');
    const { posts, check } = watch(dir, LOCAL_COPIES);
    check(NOW);
    expect(posts).toEqual(['Mac backups are 3 days old']);
  });

  it('starts the first check clock in an empty folder', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
    dirs.push(dir);
    const { posts, check } = watch(dir, LOCAL_COPIES);
    check(NOW);
    expect(posts).toEqual([]);
    const later = watch(dir, LOCAL_COPIES);
    later.check(NOW + 3 * DAY);
    expect(later.posts).toEqual(['No Mac backups made']);
  });

  it('starts the first check clock when the backups folder was never made', () => {
    const parent = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
    dirs.push(parent);
    const dir = path.join(parent, 'backups');
    const { posts, check } = watch(dir, LOCAL_COPIES);
    check(NOW);
    expect(posts).toEqual([]);
    const later = watch(dir, LOCAL_COPIES);
    later.check(NOW + 3 * DAY);
    later.check(NOW + 3 * DAY + 60_000);
    expect(later.posts).toEqual(['No Mac backups made']);
  });
});

describe('backupChecks', () => {
  it("watches the hub Mac's own backups when the hub is here", () => {
    const hubOwn = folder(3, 'state-2026-12-04.tgz');
    const posts: string[] = [];
    const checks = backupChecks('here', (title) => posts.push(title), { hubOwn, pulled: hubOwn, local: hubOwn });
    for (const check of checks) {
      check(NOW);
      check(NOW + 60_000);
    }
    expect(posts).toEqual(['Mac backups are 3 days old']);
  });

  it('takes a Mac without the hub launch agent for a laptop, as start.sh does', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'backup-home-'));
    dirs.push(home);
    const plist = path.join(home, 'no.pradhan.assistant.plist');
    const hubOwn = path.join(home, 'assistant', 'backups');
    const local = folder(3, 'state-2026-12-04.tgz');
    const posts: string[] = [];
    const checks = backupChecks(hubRunsHere(plist) ? 'here' : 'remote', (title) => posts.push(title), {
      hubOwn,
      pulled: folder(0),
      local,
    });
    for (const check of checks) check(NOW);
    expect(posts).toEqual(['Mac backups are 3 days old']);
    expect(existsSync(hubOwn)).toBe(false);
    writeFileSync(plist, '');
    expect(hubRunsHere(plist)).toBe(true);
  });

  it('runs only the Mac backup watch when no hub is configured', () => {
    const home = mkdtempSync(path.join(os.tmpdir(), 'backup-home-'));
    dirs.push(home);
    const pulled = path.join(home, 'mini-backups');
    const hubOwn = path.join(home, 'assistant', 'backups');
    const posts: string[] = [];
    const checks = backupChecks('none', (title) => posts.push(title), {
      hubOwn,
      pulled,
      local: folder(0, 'state-2026-12-07.tgz'),
    });
    for (const check of checks) {
      check(NOW);
      check(NOW + 3 * DAY);
    }
    expect(posts).toEqual(['Mac backups are 3 days old']);
    expect(existsSync(pulled)).toBe(false);
    expect(existsSync(hubOwn)).toBe(false);
  });
});

describe('pullBackups', () => {
  const file = { name: 'state-2026-12-07.tgz', size: 1, mtime: NOW };

  function hub() {
    const downloads: string[] = [];
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    const get = async (target: string) => {
      if (target === '/backups') return Response.json({ files: [file] });
      downloads.push(target);
      await gate;
      return new Response('x');
    };
    return { downloads, release, get };
  }

  it('removes a partial download older than an hour and keeps a fresh one', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-pull-'));
    dirs.push(dir);
    const old = path.join(dir, 'assistant-2026-12-01.db.tmp');
    const fresh = path.join(dir, 'transcripts-2026-12-07.tgz.tmp');
    writeFileSync(old, 'partial');
    writeFileSync(fresh, 'partial');
    const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);
    utimesSync(old, twoHoursAgo, twoHoursAgo);
    const { release, get } = hub();
    release();
    await pullBackups(dir, get);
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
    expect(existsSync(path.join(dir, file.name))).toBe(true);
  });

  it('starts no second download while a pull runs', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-pull-'));
    dirs.push(dir);
    const { downloads, release, get } = hub();
    const first = pullBackups(dir, get);
    await Bun.sleep(10);
    const second = pullBackups(dir, get);
    await Bun.sleep(10);
    expect(downloads).toHaveLength(1);
    release();
    await Promise.all([first, second]);
    expect(downloads).toHaveLength(1);
  });

  it('pulls the files after one that fails and names the failure', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-pull-'));
    dirs.push(dir);
    const names = ['state-2026-12-07.tgz', 'transcripts-2026-12-07.tgz', 'travel-2026-12-07.tgz'];
    const get = async (target: string) => {
      if (target === '/backups') return Response.json({ files: names.map((name) => ({ name, size: 1, mtime: NOW })) });
      if (target.includes('transcripts-')) throw new Error('timed out');
      return new Response('x');
    };
    await expect(pullBackups(dir, get)).rejects.toThrow('transcripts-2026-12-07.tgz: timed out');
    expect(existsSync(path.join(dir, 'travel-2026-12-07.tgz'))).toBe(true);
    expect(existsSync(path.join(dir, 'state-2026-12-07.tgz'))).toBe(true);
  });
});
