import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { inside } from '../../../shared/util.js';

export function safeResolve(cwd: string, rel: string): string {
  const abs = path.resolve(cwd, rel);
  if (!inside(abs, path.resolve(cwd))) throw new Error('path outside project');
  return abs;
}

export const real = (p: string) => realpath(p).catch(() => path.resolve(p));

// Whether a resolved path is in the project, so a relative path through a link cannot write elsewhere. A new file
// resolves through the nearest folder that exists.
export async function insideReal(cwd: string, abs: string) {
  const root = await real(cwd);
  let dir = path.dirname(abs);
  while (!existsSync(dir)) dir = path.dirname(dir);
  const at = path.join(await real(dir), path.relative(dir, abs));
  return at.startsWith(`${root}${path.sep}`);
}
