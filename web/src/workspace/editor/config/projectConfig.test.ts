import { describe, expect, test } from 'bun:test';
import { indentConfig, mergeConfig } from './projectConfig';

const browser = { spaces: true, size: 2 };

describe('mergeConfig', () => {
  const settings = {
    'editor.tabSize': 4,
    'editor.rulers': [80, { column: 100 }],
    'files.eol': '\r\n',
    'editor.defaultFormatter': 'esbenp.prettier-vscode',
    '[python]': { 'editor.tabSize': 8, 'editor.formatOnSave': true },
    '[typescript][typescriptreact]': { 'editor.defaultFormatter': 'biomejs.biome' },
  };

  test('workspace settings, then the language block', () => {
    const ts = mergeConfig({ editorconfig: [], settings }, 'src/a.tsx');
    expect(ts).toMatchObject({ tabSize: 4, rulers: [80, 100], eol: 'CRLF', defaultFormatter: 'biome' });
    expect(ts.from.defaultFormatter).toBe('.vscode/settings.json [typescript][typescriptreact]');
    const py = mergeConfig({ editorconfig: [], settings }, 'a.py');
    expect(py).toMatchObject({ tabSize: 8, formatOnSave: true, defaultFormatter: 'prettier' });
    expect(py.indentFixed).toBeUndefined();
  });

  test('.editorconfig wins over the workspace settings and fixes the indent', () => {
    const editorconfig = [{ dir: '', text: '[*.py]\nindent_style = tab\ntab_width = 3\nend_of_line = lf\n' }];
    const py = mergeConfig({ editorconfig, settings }, 'a.py');
    expect(py).toMatchObject({ insertSpaces: false, tabSize: 3, eol: 'LF', indentFixed: true });
    expect(py.from.tabSize).toBe('.editorconfig');
    expect(indentConfig(py, browser)).toEqual({
      fallback: { spaces: false, size: 3 },
      detect: false,
      from: '.editorconfig',
    });
  });

  test('indent_size for spaces, tab_width for tabs', () => {
    const editorconfig = [{ dir: '', text: '[*]\nindent_size = 4\ntab_width = 8\ninsert_final_newline = true\n' }];
    expect(mergeConfig({ editorconfig, settings: {} }, 'a.c')).toMatchObject({
      tabSize: 4,
      insertFinalNewline: true,
      indentFixed: true,
    });
  });
});

describe('indentConfig', () => {
  test('the browser setting, detected, without project values', () => {
    expect(indentConfig({ from: {} }, browser)).toEqual({ fallback: browser, detect: true, from: 'Settings' });
  });

  test('the workspace value is detected over unless Detect Indentation is off', () => {
    const on = mergeConfig({ editorconfig: [], settings: { 'editor.insertSpaces': false } }, 'a.ts');
    expect(indentConfig(on, browser)).toEqual({
      fallback: { spaces: false, size: 2 },
      detect: true,
      from: '.vscode/settings.json',
    });
    const off = mergeConfig({ editorconfig: [], settings: { 'editor.detectIndentation': false } }, 'a.ts');
    expect(indentConfig(off, browser).detect).toBe(false);
  });
});
