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

// An exclusive lock file holding the pid. A lock is stale when its pid is dead, when it holds this process's pid
// but this process does not hold it, or when it is older than STALE_LOCK_MS: after a reboot launchd can hand the
// same pid to the same job, so a live pid alone does not prove the lock is held. A stale lock is removed and taken
// once more. The pid is written to a temp file that is then hard linked into place, so a reader never sees an
// empty lock.
export function pidLock(file: string, isAlive = alive) {
  const take = () => {
    const tmp = `${file}.${process.pid}.${randomUUID()}`;
    writeFileSync(tmp, String(process.pid));
    try {
      linkSync(tmp, file);
      held.add(file);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      return false;
    } finally {
      unlinkSync(tmp);
    }
  };
  return {
    lock() {
      if (take()) return true;
      let pid = 0;
      let age = 0;
      try {
        pid = Number(readFileSync(file, 'utf8'));
        age = Date.now() - statSync(file).mtimeMs;
      } catch {
        /* removed meanwhile */
      }
      const ours = pid === process.pid && !held.has(file);
      if (pid > 0 && !ours && age < STALE_LOCK_MS && isAlive(pid)) return false;
      try {
        unlinkSync(file);
      } catch {
        /* removed meanwhile */
      }
      return take();
    },
    unlock() {
      held.delete(file);
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
    },
  };
}
