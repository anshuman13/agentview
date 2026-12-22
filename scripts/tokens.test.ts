import { expect, it } from 'bun:test';
import { Glob } from 'bun';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { APPS, failures, hexOf, type Source, THEMES, type Theme } from './contrast.js';
import { COMMAND, generate, readSource, root } from './tokens.js';

const read = (file: string) => readFileSync(path.join(root, file), 'utf8');

it('has generated both apps from the source', () => {
  for (const [file, text] of Object.entries(generate(readSource())))
    expect(read(file) === text, `${file} is out of date: run ${COMMAND} and commit the result`).toBe(true);
});

// The files that may write a colour by its value: the generated ones, the file icons' brand marks and the terminal's 256
// colours. Tests may too.
const RAW_ALLOWED = ['theme/colours.rs', 'theme/file_icon.rs', 'workspace/terminal/rules.rs', 'ui/colors/Colors.kt'];
const RAW_RUST = /0x[0-9a-f]{6}(?:[0-9a-f]{2})?\b|"#[0-9a-f]{3,8}"|\b(?:white|black)\(\)|\bhsla\(/gi;
const RAW_KOTLIN = /\bColor\(\s*(?:0x|\d|red\b)|\bparseColor\b|\b0x[0-9a-f]{8}\b/gi;

function rawColours(dir: string, ext: string, raw: RegExp): string[] {
  return [...new Glob(`**/*.${ext}`).scanSync(path.join(root, dir))]
    .filter((file) => !RAW_ALLOWED.includes(file) && path.basename(file) !== 'tests.rs')
    .flatMap((file) => {
      const code = read(path.join(dir, file))
        .split('#[cfg(test)]\nmod tests {')[0]
        .replace(/^\s*\/\/.*$/gm, '');
      return [...code.matchAll(raw)].map((m) => `${file}: ${m[0]}`);
    })
    .sort();
}

it('has no raw colours in the views', () => {
  expect(rawColours('desktop/app/src', 'rs', RAW_RUST)).toEqual([]);
  const android = 'android/app/src/main/kotlin/no/pradhan/agentview/nativeapp';
  expect(rawColours(android, 'kt', RAW_KOTLIN)).toEqual([]);
  expect(read('android/tokens.css')).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(/i);
});

it('keeps text readable and meanings apart', () => {
  expect(failures(readSource())).toEqual({});
});

it('fills rows with solid colours', () => {
  const { roles } = readSource();
  for (const name of ['hover', 'selected', 'focusSelected'])
    for (const app of APPS)
      for (const theme of THEMES) expect(hexOf(roles[name], app, theme)).toMatch(/^#[0-9a-f]{6}$/);
});

const withColours = (theme: Theme, values: Record<string, string>): Source => {
  const src = readSource();
  for (const [role, hex] of Object.entries(values)) src.roles[role][theme] = hex;
  return src;
};

it('fails on pink text on white, and on an error that looks like the accent', () => {
  const pink = failures(withColours('light', { accent: '#ff91ac' }));
  expect(pink['light desktop: accent on page']).toBeCloseTo(2.1, 1);
  expect(pink['light phone: accent on page']).toBeLessThan(4.5);
  const alike = failures(withColours('dark', { accent: '#ff91ac', failed: '#ff9da6' }));
  expect(alike['dark desktop: accent and failed']).toBeCloseTo(3.2, 1);
});
