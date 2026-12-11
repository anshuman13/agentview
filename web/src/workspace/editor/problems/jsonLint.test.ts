import { expect, it } from 'bun:test';
import { blankJsonc, isJsonc, jsonProblems } from './jsonLint';

it('treats tsconfig, biome, .vscode and .jsonc files as JSONC', () => {
  for (const p of [
    'tsconfig.json',
    'web/tsconfig.app.json',
    'biome.json',
    'biome.jsonc',
    '.vscode/settings.json',
    'a/b.jsonc',
  ])
    expect(isJsonc(p)).toBe(true);
  for (const p of ['package.json', 'mybiome.json', 'vscode/settings.json', '.vscode/a/b.json'])
    expect(isJsonc(p)).toBe(false);
});

it('blanks comments and trailing commas outside strings, keeping offsets', () => {
  const text = '{\n  // note\n  "a": "x, // y",\n  /* b */ "b": [1, 2,],\n}';
  const blank = blankJsonc(text);
  expect(blank.length).toBe(text.length);
  expect(JSON.parse(blank)).toEqual({ a: 'x, // y', b: [1, 2] });
});

it('reports a parse error in JSON but allows JSONC extras in tsconfig', () => {
  const text = '{\n  // c\n  "a": 1,\n}';
  expect(jsonProblems('tsconfig.json', text)).toEqual([]);
  const [p] = jsonProblems('package.json', text);
  expect(p).toMatchObject({ path: 'package.json', severity: 'error', source: 'json', line: 2, col: 3, endCol: 5 });
  expect(jsonProblems('package.json', '{"a": 1}')).toEqual([]);
  expect(jsonProblems('package.json', '')).toEqual([]);
  expect(jsonProblems('a.ts', '{')).toEqual([]);
});
