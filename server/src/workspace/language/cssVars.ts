import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  CSS_FILE,
  type CssVarIndex,
  parseCssVars,
  parseScriptCssVars,
  SCRIPT_FILE,
} from '../../../../shared/workspace/cssVars.js';
import { listFiles } from '../files.js';

const cache = new Map<string, { mtime: number; index: CssVarIndex }>();

const parse = (f: string, text: string): CssVarIndex =>
  CSS_FILE.test(f) ? parseCssVars(f, text) : { defs: parseScriptCssVars(f, text), uses: [] };

// The custom properties of every CSS, SCSS and Less file in the repo, plus the ones scripts set (defs only); a file
// is reparsed when its mtime changes.
export async function cssVarIndex(cwd: string): Promise<CssVarIndex> {
  const files = (await listFiles(cwd)).filter(
    (f) => (CSS_FILE.test(f) || (SCRIPT_FILE.test(f) && !f.endsWith('.d.ts'))) && !f.includes('node_modules/'),
  );
  const parts = await Promise.all(
    files.map(async (f) => {
      const abs = path.join(cwd, f);
      try {
        const mtime = (await stat(abs)).mtimeMs;
        const hit = cache.get(abs);
        if (hit?.mtime === mtime) return hit.index;
        const index = parse(f, await readFile(abs, 'utf8'));
        cache.set(abs, { mtime, index });
        return index;
      } catch {
        return { defs: [], uses: [] };
      }
    }),
  );
  return { defs: parts.flatMap((p) => p.defs), uses: parts.flatMap((p) => p.uses) };
}
