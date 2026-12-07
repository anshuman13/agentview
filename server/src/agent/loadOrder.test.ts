import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// registry.ts builds the strategies at load, inside a static import cycle (registry -> claude/strategy ->
// claude/sessions -> registry). Whichever member loads first, the strategies must come out whole: a value read from
// a module that has not run yet throws "Cannot access before initialization". Each entry gets a fresh process.
const ENTRIES = ['registry.ts', 'claude/strategy.ts', 'claude/sessions/sessions.ts', 'claude/sessions/search.ts'];

test.each(ENTRIES)('the providers load whole with %s imported first', (entry) => {
  const dir = import.meta.dir;
  const script = `await import(${JSON.stringify(path.join(dir, entry))});
const { provider, providerIds } = await import(${JSON.stringify(path.join(dir, 'registry.ts'))});
console.log(JSON.stringify(providerIds().map((id) => [id, typeof provider(id).resume, typeof provider(id).driver])));`;
  const run = Bun.spawnSync(['bun', '-e', script], { env: { ...process.env }, timeout: 30_000 });
  expect(run.stderr.toString()).toBe('');
  expect(JSON.parse(run.stdout.toString())).toEqual([
    ['claude', 'function', 'function'],
    ['openrouter', 'function', 'function'],
    ['codex', 'function', 'function'],
  ]);
});

// The cycle above only loaded because codex/strategy imports resume.ts before claude/strategy runs. With that import
// gone (stubbed here), claude/strategy loaded first must still not read claudeResume at load.
test('the Claude strategy loads first without codex/strategy loading resume.ts for it', () => {
  const dir = import.meta.dir;
  const stub = path.join(mkdtempSync(path.join(tmpdir(), 'load-order-')), 'stub.ts');
  writeFileSync(
    stub,
    `Bun.plugin({ name: 'stub-codex', setup(b) { b.onLoad({ filter: /agent\\/codex\\/strategy\\.ts$/ }, () => ({ contents: 'export const codexStrategy = () => ({});', loader: 'ts' })); } });`,
  );
  const script = `await import(${JSON.stringify(path.join(dir, 'claude/strategy.ts'))});
const { provider } = await import(${JSON.stringify(path.join(dir, 'registry.ts'))});
console.log(typeof provider('claude').resume);`;
  const run = Bun.spawnSync(['bun', '--preload', stub, '-e', script], { env: { ...process.env }, timeout: 30_000 });
  expect(run.stderr.toString()).toBe('');
  expect(run.stdout.toString().trim()).toBe('function');
});
