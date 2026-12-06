import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

export function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

// An exclusive lock file holding the pid. A lock whose pid is dead is stale: it is removed and taken once more.
// The pid is written to a temp file that is then hard linked into place, so a reader never sees an empty lock.
export function pidLock(file: string, isAlive = alive) {
  const take = () => {
    const tmp = `${file}.${process.pid}.${randomUUID()}`;
    writeFileSync(tmp, String(process.pid));
    try {
      linkSync(tmp, file);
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
      try {
        pid = Number(readFileSync(file, 'utf8'));
      } catch {
        /* removed meanwhile */
      }
      if (pid > 0 && isAlive(pid)) return false;
      try {
        unlinkSync(file);
      } catch {
        /* removed meanwhile */
      }
      return take();
    },
    unlock() {
      try {
        unlinkSync(file);
      } catch {
        /* already gone */
      }
    },
  };
}
