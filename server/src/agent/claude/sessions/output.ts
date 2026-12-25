import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { clipResult, leftRunning } from '../../steps.js';

// Claude Code keeps an output over 30,000 characters in a file of its own, and its transcript then holds only this.
const KEPT =
  /^<persisted-output>\nOutput too large[^\n]*saved to: ([^\n]+)\n\nPreview[^\n]*\n([\s\S]*)<\/persisted-output>\s*$/;

// What a step's result shows of an output.
export function shownResult(text: string): { text: string; cut?: true } {
  const preview = text.match(KEPT)?.[2];
  return preview === undefined ? clipResult(text) : { text: preview.replace(/(\n\.\.\.)?\n$/, ''), cut: true };
}

// The whole of an output, null when its file is gone. A tool can print any path, so only a file Claude Code wrote for a
// chat is read: <projects>/<folder>/<session>/tool-results/<name>.
export async function wholeResult(text: string, projects: string[]): Promise<string | null> {
  const task = leftRunning(text);
  if (task) return task.file ? readFile(task.file, 'utf8').catch(() => null) : null;
  const file = text.match(KEPT)?.[1];
  if (file === undefined) return text;
  const real = path.resolve(file);
  const kept = projects.some((root) => {
    const at = path.relative(root, real).split(path.sep);
    return at.length === 4 && at[0] !== '..' && at[2] === 'tool-results';
  });
  return kept ? readFile(real, 'utf8').catch(() => null) : null;
}
