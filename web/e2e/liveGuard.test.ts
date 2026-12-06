import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'bun:test';

// e2e files take `test` from ./test (which blocks the live server), and nothing under e2e or scripts names the live server.
const web = path.join(import.meta.dir, '..');
const LIVE = /(localhost|127\.0\.0\.1):7777\b/;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' || name === 'shots' ? [] : files(p);
    return /\.(ts|tsx|js|mjs|cjs|json|sh)$/.test(name) ? [p] : [];
  });
}

const rel = (p: string) => path.relative(web, p);

it('e2e files import test from ./test', () => {
  const bad = files(path.join(web, 'e2e'))
    .filter((p) => p.endsWith('.e2e.ts'))
    .filter((p) => /import\s*\{[^}]*\btest\b[^}]*\}\s*from\s*['"]@playwright\/test['"]/.test(readFileSync(p, 'utf8')))
    .map(rel);
  expect(bad).toEqual([]);
});

it('e2e and scripts never name the live server on :7777', () => {
  const bad = [...files(path.join(web, 'e2e')), ...files(path.join(web, 'scripts'))]
    .filter((p) => LIVE.test(readFileSync(p, 'utf8')))
    .map(rel);
  expect(bad).toEqual([]);
});
