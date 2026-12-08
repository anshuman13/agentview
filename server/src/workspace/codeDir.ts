import { statSync } from 'node:fs';
import path from 'node:path';
import { inside } from '../../../shared/util.js';
import { allowedFolder } from './files.js';

// The checkout a file is in: the nearest folder holding a .git folder or file, and whether that is a linked worktree.
function checkoutOf(file: string): { root: string; linked: boolean } | null {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    try {
      return { root: dir, linked: statSync(path.join(dir, '.git')).isFile() };
    } catch {
      if (dir === path.dirname(dir)) return null;
    }
  }
}

// The folder the code pane shows after the agent edited file: back to the chat's folder for an edit there, another
// worktree (Paseo, Claude, tries) for an edit in it, and the current one for anything else.
export function codeDirAfterEdit(
  file: string,
  cwd: string,
  current: string | undefined,
  allowed: (dir: string) => boolean = allowedFolder,
): string | undefined {
  const home = path.resolve(cwd);
  const abs = path.resolve(home, file);
  const at = checkoutOf(abs);
  if (at?.linked && at.root !== home && !inside(home, at.root) && allowed(at.root)) return at.root;
  return inside(abs, home) ? undefined : current;
}
