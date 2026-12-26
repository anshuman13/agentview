import { expect, it } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dir, '..');

// Colours come from Tilework. Only the terminal's 256 colours and tests may write one by its value.
const ALLOWED = ['workspace/terminal/rules.rs'];
const RUST = /0x[0-9a-f]{6}(?:[0-9a-f]{2})?\b|"#[0-9a-f]{3,8}"|\b(?:white|black)\(\)|\bhsla\(/gi;
const KOTLIN = /\bColor\(\s*(?:0x|\d|red\b)|\bparseColor\b|\b0x[0-9a-f]{8}\b/gi;

function rawColours(dir: string, ext: string, raw: RegExp): string[] {
  return [...new Glob(`**/*.${ext}`).scanSync(path.join(root, dir))]
    .filter((file) => !ALLOWED.includes(file) && path.basename(file) !== 'tests.rs')
    .flatMap((file) => {
      const code = readFileSync(path.join(root, dir, file), 'utf8')
        .split('#[cfg(test)]\nmod tests {')[0]
        .replace(/^\s*\/\/.*$/gm, '');
      return [...code.matchAll(raw)].map((m) => `${file}: ${m[0]}`);
    })
    .sort();
}

it('has no raw colours in the views', () => {
  expect(rawColours('desktop/app/src', 'rs', RUST)).toEqual([]);
  expect(rawColours('android/app/src/main/kotlin', 'kt', KOTLIN)).toEqual([]);
});
