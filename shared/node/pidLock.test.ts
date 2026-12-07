import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import * as fs from 'node:fs';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pidLock } from './pidLock.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function lockFile(pid: number, ageMs = 0) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pidlock-'));
  dirs.push(dir);
  const file = path.join(dir, 'store.lock');
  writeFileSync(file, String(pid));
  const at = (Date.now() - ageMs) / 1000;
  utimesSync(file, at, at);
  return file;
}

describe('pidLock after a crash and a reused pid', () => {
  test('a fresh lock of a live pid is refused', () => {
    expect(pidLock(lockFile(424242), () => true).lock()).toBe(false);
  });

  test('an old lock is stale even when its pid now belongs to a live process', () => {
    const lock = pidLock(lockFile(424242, 60_000), () => true);
    expect(lock.lock()).toBe(true);
    lock.unlock();
  });

  test('a lock holding our own pid that this process does not hold is stale', () => {
    const file = lockFile(process.pid);
    const lock = pidLock(file);
    expect(lock.lock()).toBe(true);
    expect(pidLock(file).lock()).toBe(false);
    lock.unlock();
  });
});

describe('pidLock stale takeover race', () => {
  test('two takers that both read the same dead pid do not both win', () => {
    const file = lockFile(999_999_9);
    const isAlive = (pid: number) => pid !== 999_999_9;
    const b = pidLock(file, isAlive);
    let bWon = false;
    // B runs its whole takeover after A has read the dead pid and before A removes the lock.
    const a = pidLock(file, isAlive, () => {
      bWon = b.lock();
    });
    const aWon = a.lock();
    expect([aWon, bWon].filter(Boolean)).toHaveLength(1);
    a.unlock();
    b.unlock();
  });

  test('three takers on one stale lock: only one wins', () => {
    const file = lockFile(999_999_9);
    const isAlive = (pid: number) => pid !== 999_999_9;
    const b = pidLock(file, isAlive);
    const c = pidLock(file, isAlive);
    let bWon = false;
    let armed = false;
    let cWon: boolean | undefined;
    // B runs its takeover after A's read; C then tries the moment A moves or removes the lock file, the window
    // where a fresh lock could be linked in.
    const rename = fs.renameSync;
    const unlink = fs.unlinkSync;
    const cJumpsIn = (at: fs.PathLike) => {
      if (armed && at === file && cWon === undefined) cWon = c.lock();
    };
    const renames = spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      rename(from, to);
      cJumpsIn(from);
    });
    const unlinks = spyOn(fs, 'unlinkSync').mockImplementation((at) => {
      unlink(at);
      cJumpsIn(at);
    });
    const a = pidLock(file, isAlive, () => {
      bWon = b.lock();
      armed = true;
    });
    let aWon = false;
    try {
      aWon = a.lock();
    } finally {
      renames.mockRestore();
      unlinks.mockRestore();
    }
    expect([aWon, bWon, cWon].filter(Boolean)).toHaveLength(1);
  });
});

describe('pidLock takeover guard', () => {
  test('a taker stalled inside the guard past its stale age does not remove the next holder', () => {
    const file = lockFile(999_999_9);
    const isAlive = (pid: number) => pid !== 999_999_9;
    const c = pidLock(file, isAlive);
    let cWon = false;
    // A stalls (laptop sleep) after reading the dead pid; its guard ages out and C runs its whole takeover.
    const a = pidLock(file, isAlive, () => {
      const old = (Date.now() - 10_000) / 1000;
      utimesSync(`${file}.takeover`, old, old);
      cWon = c.lock();
    });
    const aWon = a.lock();
    expect([aWon, cWon]).toEqual([false, true]);
    a.unlock();
    expect(existsSync(file)).toBe(true);
    c.unlock();
    expect(existsSync(file)).toBe(false);
  });

  test('a fresh guard blocks a takeover and an abandoned one does not', () => {
    const file = lockFile(999_999_9);
    const isAlive = (pid: number) => pid !== 999_999_9;
    writeFileSync(`${file}.takeover`, 'other');
    expect(pidLock(file, isAlive).lock()).toBe(false);
    const old = (Date.now() - 10_000) / 1000;
    utimesSync(`${file}.takeover`, old, old);
    const lock = pidLock(file, isAlive);
    expect(lock.lock()).toBe(true);
    expect(existsSync(`${file}.takeover`)).toBe(false);
    lock.unlock();
  });
});

describe('pidLock unlock after a takeover', () => {
  test('a holder that ran past the stale age does not delete the lock that replaced its own', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'pidlock-'));
    dirs.push(dir);
    const file = path.join(dir, 'store.lock');
    const a = pidLock(file);
    expect(a.lock()).toBe(true);
    const old = (Date.now() - 60_000) / 1000;
    utimesSync(file, old, old);
    const b = pidLock(file);
    expect(b.lock()).toBe(true);
    a.unlock();
    expect(existsSync(file)).toBe(true);
    expect(pidLock(file).lock()).toBe(false);
    b.unlock();
    expect(existsSync(file)).toBe(false);
  });
});
