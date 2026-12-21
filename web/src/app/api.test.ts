import { afterAll, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { unstubAllGlobals } from '../../../testing';

// Later test files expect the real globals, not this file's stubs.
afterAll(unstubAllGlobals);

// Server calls live in the feature API files and hub data folders (docs/architecture.md, Code shape).
it('calls fetchJson and postJson only from API files', () => {
  const src = path.join(__dirname, '..');
  const allowed = (f: string) => /Api\.ts$|^app\/api\.ts$|^hub\/(\w+\/)?data\/|\.test\.tsx?$/.test(f);
  const callers = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !allowed(f))
    .filter((f) => /\b(fetchJson|postJson)\b/.test(readFileSync(path.join(src, f), 'utf8')));
  expect(callers).toEqual([]);
});
