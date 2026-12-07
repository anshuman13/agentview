// Feature folders (top-level folders under web/src) import ui/, styles/, app/ and shared/, not each other.
// ui/ imports no feature. app/ is the shell and may mount features. Today's crossings sit in
// importGuard.baseline.json (file -> feature -> imports); the test fails when a count rises, a new crossing appears,
// or a count falls without the baseline being lowered. `IMPORT_SHRINK=1 bun test src/importGuard.test.ts` in web/
// only ever lowers or removes entries. Imports are found by a regex, not the compiler API (TypeScript 7 drops it), so
// type-only imports and `typeof import('...')` still count; an import-like line inside a string counts too.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'bun:test';

type Counts = Record<string, Record<string, number>>;

const src = __dirname;
const baselinePath = path.join(src, 'importGuard.baseline.json');
const OPEN = new Set(['ui', 'styles', 'app']);
const IMPORT = /(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"\n]+)['"]/g;

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

/** Top-level folder of a path inside web/src, or undefined for root files and paths outside. */
const folder = (p: string) => {
  const parts = path.relative(src, p).split(path.sep);
  return parts.length > 1 && parts[0] !== '..' ? parts[0] : undefined;
};

export function crossings(file: string, code: string): Record<string, number> {
  const from = folder(file);
  const out: Record<string, number> = {};
  if (!from || from === 'app' || from === 'styles') return out;
  for (const [, fileName] of code.matchAll(IMPORT)) {
    if (!fileName?.startsWith('.')) continue;
    const to = folder(path.resolve(path.dirname(file), fileName));
    if (!to || to === from || (from !== 'ui' && OPEN.has(to))) continue;
    out[to] = (out[to] ?? 0) + 1;
  }
  return out;
}

const scanAll = (): Counts =>
  Object.fromEntries(
    walk(src)
      .map((f) => [path.relative(src, f), crossings(f, readFileSync(f, 'utf8'))] as const)
      .filter(([, c]) => Object.keys(c).length)
      .sort(([a], [b]) => a.localeCompare(b)),
  );

const write = (c: Counts) => writeFileSync(baselinePath, `${JSON.stringify(c, null, 2)}\n`);

const shrink = (baseline: Counts, actual: Counts): Counts => {
  const lowered: Counts = {};
  for (const [file, tos] of Object.entries(baseline)) {
    const kept = Object.fromEntries(
      Object.entries(tos).flatMap(([to, n]) => {
        const now = actual[file]?.[to] ?? 0;
        return now ? [[to, Math.min(n, now)]] : [];
      }),
    );
    if (Object.keys(kept).length) lowered[file] = kept;
  }
  return lowered;
};

const compare = (baseline: Counts, actual: Counts): string[] =>
  [...new Set([...Object.keys(actual), ...Object.keys(baseline)])].flatMap((file) =>
    [...new Set([...Object.keys(actual[file] ?? {}), ...Object.keys(baseline[file] ?? {})])].flatMap((to) => {
      const now = actual[file]?.[to] ?? 0;
      const was = baseline[file]?.[to] ?? 0;
      if (now > was)
        return [`${file} imports ${to}/ ${now} times, baseline allows ${was}; move the code to shared/ or ui/`];
      if (now < was) return [`${file} -> ${to}: down to ${now} from ${was}; lower importGuard.baseline.json`];
      return [];
    }),
  );

it('feature crossings only shrink', () => {
  const actual = scanAll();
  if (!existsSync(baselinePath)) write(actual);
  let baseline: Counts = JSON.parse(readFileSync(baselinePath, 'utf8'));
  if (process.env.IMPORT_SHRINK) {
    baseline = shrink(baseline, actual);
    write(baseline);
  }
  expect(compare(baseline, actual)).toEqual([]);
});

it('counts feature crossings only', () => {
  const code = `import a from '../../chat/x'; import b from '../../ui/y'; import c from '../../app/z';
    import d from '../data/w'; import e from '../../../../shared/v'; import('../../sessions/q'); import f from 'react';
    import type { T } from '../../jobs/t'; type M = typeof import('../../meetings/m'); export * from '../../wiki/r';`;
  expect(crossings(path.join(src, 'hub/tasks/A.ts'), code)).toEqual({
    chat: 1,
    sessions: 1,
    jobs: 1,
    meetings: 1,
    wiki: 1,
  });
  expect(crossings(path.join(src, 'ui/B.ts'), `import x from '../app/s'; import y from '../ui/t';`)).toEqual({
    app: 1,
  });
  expect(crossings(path.join(src, 'app/C.ts'), code)).toEqual({});
});
