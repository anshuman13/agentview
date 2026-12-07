import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { backupAgeWatch } from './backupPull.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-07T12:00:00Z');
const dirs: string[] = [];

function folder(ageDays: number) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
  dirs.push(dir);
  const file = path.join(dir, 'assistant-2026-12-01.db');
  writeFileSync(file, 'x');
  const at = new Date(NOW - ageDays * DAY);
  utimesSync(file, at, at);
  return dir;
}

function watch(dir: string) {
  const posts: string[] = [];
  return { posts, check: backupAgeWatch(dir, (title) => posts.push(title)) };
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('backupAgeWatch', () => {
  it('posts once when the newest hub copy is 3 days old', () => {
    const { posts, check } = watch(folder(3));
    check(NOW);
    expect(posts).toEqual(['Backups are 3 days old']);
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
    expect(posts).toEqual(['Backups are 3 days old', 'Backups are 4 days old']);
  });

  it('remembers the warned day across a restart', () => {
    const dir = folder(3);
    const first = watch(dir);
    first.check(NOW);
    const second = watch(dir);
    second.check(NOW + 60_000);
    expect([...first.posts, ...second.posts]).toEqual(['Backups are 3 days old']);
  });

  it('posts nothing when there is no hub copy yet', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'backup-age-'));
    dirs.push(dir);
    const { posts, check } = watch(dir);
    check(NOW);
    expect(posts).toEqual([]);
  });
});
