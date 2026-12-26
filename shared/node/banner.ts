import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const FIFO = path.join(os.homedir(), '.mekk/notify.fifo');

// A macOS notification from the menu bar app, so it has Mekk's icon and a click opens the url in Mekk.
export function banner(title: string, subtitle: string, body: string, url: string) {
  if (process.platform !== 'darwin') return;
  try {
    const fd = fs.openSync(FIFO, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    try {
      fs.writeSync(fd, `${JSON.stringify({ title, subtitle, body, url })}\n`);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // The notifier app may not be running or its pipe may be missing: a push to the phone still goes out.
  }
}
