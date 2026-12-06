import path from 'node:path';
import { inside } from '../../../shared/util.js';

// A project-relative path made absolute, refused when it leads outside the project.
export function safeResolve(cwd: string, rel: string): string {
  const abs = path.resolve(cwd, rel);
  if (!inside(abs, path.resolve(cwd))) throw new Error('path outside project');
  return abs;
}
