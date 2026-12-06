import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';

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
// same pid to the same job, so a live pid alone does not prove the lock is held. A stale lock is renamed away first
// and removed only if it is still the file judged stale (same pid, inode and mtime); if another taker already replaced it, the
// fresh lock is linked back and this taker gives up, so two takers that read the same dead pid cannot both win.
// afterRead is a test hook between the read and the takeover. The pid and a token are written to a temp file that is
// then hard linked into place, so a reader never sees an empty lock. unlock() removes the file only if it still holds
// this taker's token: a holder that ran past STALE_LOCK_MS and lost the lock must not delete its successor's.
export function pidLock(file: string, isAlive = alive, afterRead?: () => void) {
  let mine = '';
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
  // Renames the lock away, so only one taker gets this inode, and deletes it if it is the one judged stale.
  const stamp = (at: string) => {
    const st = statSync(at);
    return `${readFileSync(at, 'utf8')}:${st.ino}:${st.mtimeMs}`;
  };
  const removeIfSame = (judged: string) => {
    const aside = `${file}.stale.${randomUUID()}`;
    try {
      renameSync(file, aside);
    } catch {
      return true; // removed meanwhile, so take() decides
    }
    if (stamp(aside) === judged) {
      unlinkSync(aside);
      return true;
    }
    try {
      linkSync(aside, file);
    } catch {
      /* a third taker got in; it holds the lock now */
    }
    unlinkSync(aside);
    return false;
  };
  return {
    lock() {
      if (take()) return true;
      let pid = 0;
      let age = 0;
      let judged = '';
      try {
        judged = stamp(file);
        const [owner, , mtime] = judged.split(':');
        pid = Number.parseInt(owner, 10);
        age = Date.now() - Number(mtime);
      } catch {
        /* removed meanwhile */
      }
      afterRead?.();
      const ours = pid === process.pid && !held.has(file);
      if (pid > 0 && !ours && age < STALE_LOCK_MS && isAlive(pid)) return false;
      if (judged && !removeIfSame(judged)) return false;
      return take();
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
