import { afterEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubRunsHere } from './assistant.js';
import { backupAgeWatch, backupChecks, HUB_COPIES, pullBackups } from './backupPull.js';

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

  it('remembers the warned day across a restart', () => {
    const dir = folder(3);
    const first = watch(dir);
    first.check(NOW);
    const second = watch(dir);
    second.check(NOW + 60_000);
    expect([...first.posts, ...second.posts]).toEqual(['Hub backups are 3 days old']);
  });
});

describe('backupChecks', () => {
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
});
