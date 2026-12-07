import { expect, test } from 'bun:test';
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
