import { describe, expect, test } from 'bun:test';
import { editorconfigFor, globRegExp } from './editorconfig';

const match = (glob: string, path: string) => globRegExp(glob).test(path);

describe('globRegExp', () => {
  test('a glob without a slash matches the file name in any folder', () => {
    expect(match('*.py', 'a.py')).toBe(true);
    expect(match('*.py', 'src/deep/a.py')).toBe(true);
    expect(match('*.py', 'a.pyc')).toBe(false);
    expect(match('Makefile', 'tools/Makefile')).toBe(true);
  });

  test('a glob with a slash is relative to the file folder', () => {
    expect(match('src/*.ts', 'src/a.ts')).toBe(true);
    expect(match('src/*.ts', 'src/x/a.ts')).toBe(false);
    expect(match('src/**.ts', 'src/x/a.ts')).toBe(true);
    expect(match('/lib/**/*.js', 'lib/a.js')).toBe(true);
    expect(match('/lib/**/*.js', 'x/lib/a.js')).toBe(false);
  });

  test('braces, ranges, classes and ?', () => {
    expect(match('*.{ts,tsx}', 'a.tsx')).toBe(true);
    expect(match('*.{ts,tsx}', 'a.js')).toBe(false);
    expect(match('{package.json,.travis.yml}', 'package.json')).toBe(true);
    expect(match('file{1..3}.txt', 'file2.txt')).toBe(true);
    expect(match('file{1..3}.txt', 'file4.txt')).toBe(false);
    expect(match('[ab].md', 'b.md')).toBe(true);
    expect(match('[!ab].md', 'b.md')).toBe(false);
    expect(match('?.c', 'x.c')).toBe(true);
    expect(match('*', 'a.b.c')).toBe(true);
  });
});

describe('editorconfigFor', () => {
  const top = { dir: '', text: 'root = true\n[*]\nindent_style = space\nindent_size = 2\n\n[*.py]\nindent_size = 4\n' };
  const sub = { dir: 'go', text: '[*.go]\nindent_style = tab\n# comment\n[vendor/**]\nindent_style = unset\n' };

  test('later sections and nearer files win, with the file each came from', () => {
    expect(editorconfigFor([top], 'a/b.py')).toEqual({
      props: { indent_style: 'space', indent_size: '4' },
      from: { indent_style: '.editorconfig', indent_size: '.editorconfig' },
    });
    const go = editorconfigFor([sub, top], 'go/main.go');
    expect(go.props.indent_style).toBe('tab');
    expect(go.from.indent_style).toBe('go/.editorconfig');
  });

  test('unset removes a property and globs are relative to their file', () => {
    expect(editorconfigFor([sub, top], 'go/vendor/x.go').props).toEqual({ indent_size: '2' });
    expect(editorconfigFor([sub, top], 'main.go').props.indent_style).toBe('space');
  });

  test('nothing past a root file is read', () => {
    const inner = { dir: 'pkg', text: 'root = true\n[*]\nend_of_line = crlf\n' };
    expect(editorconfigFor([inner, top], 'pkg/a.ts').props).toEqual({ end_of_line: 'crlf' });
  });
});
