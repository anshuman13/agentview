import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { safeResolve } from '../paths.js';

const cache = new Map<string, { mtime: number; schema: unknown }>();

// The JSON schema a config file names in its $schema, read from the repo (relative refs only, no network); null
// when it names a URL or the file is missing.
export async function readJsonSchema(cwd: string, file: string, ref: string): Promise<{ schema: unknown }> {
  if (!ref || /^[a-z]+:/i.test(ref)) return { schema: null };
  try {
    const abs = safeResolve(cwd, path.join(path.dirname(file), ref));
    const mtime = (await stat(abs)).mtimeMs;
    const hit = cache.get(abs);
    if (hit?.mtime === mtime) return { schema: hit.schema };
    const schema = JSON.parse(await readFile(abs, 'utf8'));
    cache.set(abs, { mtime, schema });
    return { schema };
  } catch {
    return { schema: null };
  }
}
