import { afterEach, describe, expect, test } from 'bun:test';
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
    expect(bWon).toBe(true);
    expect(aWon).toBe(false);
    b.unlock();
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
