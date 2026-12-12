import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inside } from '../../../shared/util.js';
import { safeResolve } from './paths.js';
import { readJsonc } from './language/tsserver.js';

// A file's .editorconfig chain (nearest first, up to the project folder, ending at one with root = true; dir is
// relative to the project) and the project's .vscode/settings.json.
export function editorConfig(root: string, rel: string) {
  const top = path.resolve(root);
  let dir = path.dirname(safeResolve(root, rel));
  const editorconfig: { dir: string; text: string }[] = [];
  while (inside(dir, top)) {
    const file = path.join(dir, '.editorconfig');
    if (existsSync(file)) {
      const text = readFileSync(file, 'utf8');
      editorconfig.push({ dir: path.relative(top, dir).split(path.sep).join('/'), text });
      if (/^\s*root\s*=\s*true\s*$/im.test(text.split(/^\s*\[/m)[0])) break;
    }
    if (dir === top) break;
    dir = path.dirname(dir);
  }
  return { editorconfig, settings: readJsonc(path.join(top, '.vscode/settings.json')) };
}
