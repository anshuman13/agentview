import { expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = join(import.meta.dir, '..');
const LIMIT = 25;
const roots = ['server/src', 'web/src', 'assistant/src', 'shared', 'android/app/src/main/kotlin'];
const android = 'android/app/src/main/kotlin/no/pradhan/agentview/nativeapp';
// Folders over the limit today; each split removes its entry.
const allowed = new Set<string>([`${android}/app`, `${android}/chat`, `${android}/codex`]);

// Kotlin tests live under src/test, outside the Android root, so every .kt file there is source.
const isSource = (name: string) =>
  name.endsWith('.kt') || (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts'));

function counts(dir: string, out: Map<string, number>) {
  const entries = readdirSync(dir, { withFileTypes: true });
  out.set(relative(root, dir), entries.filter((e) => e.isFile() && isSource(e.name)).length);
  for (const e of entries)
    if (e.isDirectory() && e.name !== 'node_modules' && !e.name.startsWith('.')) counts(join(dir, e.name), out);
}

test(`no source folder holds more than ${LIMIT} non-test source files`, () => {
  const all = new Map<string, number>();
  for (const r of roots) counts(join(root, r), all);
  const over = [...all].filter(([dir, n]) => n > LIMIT && !allowed.has(dir)).map(([dir, n]) => `${dir} (${n})`);
  expect(over).toEqual([]);
});

test('the folder size allowlist has no folder that is already small enough', () => {
  const all = new Map<string, number>();
  for (const r of roots) counts(join(root, r), all);
  expect([...allowed].filter((dir) => (all.get(dir) ?? 0) <= LIMIT)).toEqual([]);
});
