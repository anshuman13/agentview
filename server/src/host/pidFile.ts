import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';

// The serving host's pid, beside its socket, so the menu bar app's Quit can find the detached host and stop it with
// SIGTERM (which writes restore.json) instead of leaving it and its CLI processes running.
export const hostPidFile = (sock: string) => `${sock}.pid`;

export function writePid(file: string, pid = process.pid) {
  writeFileSync(file, `${pid}\n`);
}

// Removes the file only when it still names this host: a host that took over may have written its own.
export function removePid(file: string, pid = process.pid) {
  try {
    if (Number(readFileSync(file, 'utf8').trim()) === pid) unlinkSync(file);
  } catch {
    /* already gone */
  }
}
