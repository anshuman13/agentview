import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';

export function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// No caller holds a lock longer than this, so an older lock was left by a crash even if its pid is alive again.
export const STALE_LOCK_MS = 30_000;

// Lock files this process holds now, so a lock holding our own pid that we do not hold is known to be stale.
const held = new Set<string>();

// Takeover guards older than this were left by a taker that crashed or stalled mid takeover.
const STALE_GUARD_MS = 5_000;

// An exclusive lock file holding the pid. A lock is stale when its pid is dead, when it holds this process's pid
// but this process does not hold it, or when it is older than STALE_LOCK_MS: after a reboot launchd can hand the
// same pid to the same job, so a live pid alone does not prove the lock is held. Only the taker holding the
// O_EXCL `<file>.takeover` guard may judge and remove a stale lock, so the lock it removes is the one it judged
// (nobody else removes it, and nobody can link a new one while it exists); any taker can still link a fresh lock
// once the file is gone, and the link decides who wins. A guard older than STALE_GUARD_MS is removed as abandoned.
// afterRead is a test hook between the read and the removal. The pid and a token are written to a temp file that is
// then hard linked into place, so a reader never sees an empty lock. unlock() removes the file only if it still holds
// this taker's token: a holder that ran past STALE_LOCK_MS and lost the lock must not delete its successor's.
export function pidLock(file: string, isAlive = alive, afterRead?: () => void) {
  let mine = '';
  const guard = `${file}.takeover`;
  const take = () => {
    const tmp = `${file}.${process.pid}.${randomUUID()}`;
    const content = `${process.pid} ${randomUUID()}`;
    writeFileSync(tmp, content);
    try {
      linkSync(tmp, file);
      held.add(file);
      mine = content;
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      return false;
    } finally {
      unlinkSync(tmp);
    }
  };
  const guardToken = randomUUID();
  const takeGuard = () => {
    try {
      writeFileSync(guard, guardToken, { flag: 'wx' });
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
    try {
      if (Date.now() - statSync(guard).mtimeMs < STALE_GUARD_MS) return false;
      unlinkSync(guard);
      writeFileSync(guard, guardToken, { flag: 'wx' });
      return true;
    } catch {
      return false; // another taker removed or took it first
    }
  };
  // Judges the lock under the guard and removes it if stale; false when a live holder has it.
  const removeStale = () => {
    let pid = 0;
    let age = 0;
    try {
      pid = Number.parseInt(readFileSync(file, 'utf8'), 10);
      age = Date.now() - statSync(file).mtimeMs;
    } catch {
      return true; // removed meanwhile, so take() decides
    }
    afterRead?.();
    const ours = pid === process.pid && !held.has(file);
    if (pid > 0 && !ours && age < STALE_LOCK_MS && isAlive(pid)) return false;
    try {
      unlinkSync(file);
    } catch {
      /* removed meanwhile */
    }
    return true;
  };
  return {
    lock() {
      if (take()) return true;
      if (!takeGuard()) return false;
      try {
        return removeStale() && take();
      } finally {
        try {
          if (readFileSync(guard, 'utf8') === guardToken) unlinkSync(guard);
        } catch {
          /* removed as abandoned by another taker */
        }
      }
    },
    unlock() {
      const token = mine;
      mine = '';
      try {
        if (!token || readFileSync(file, 'utf8') !== token) return; // taken over: the file is someone else's now
        held.delete(file);
        unlinkSync(file);
      } catch {
        held.delete(file); // already gone, so nobody holds it
      }
    },
  };
}
