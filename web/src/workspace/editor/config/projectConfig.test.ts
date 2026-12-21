import { describe, expect, test } from 'bun:test';
import { contentOf, indentConfig, mergeConfig, resolveEncoding } from './projectConfig';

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
});

describe('indentConfig', () => {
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

describe('project encoding', () => {
  const project = { project: 'windows1252' as const, projectFrom: '.editorconfig' };

  test('a BOM, UTF-8 text or a pick keeps its own encoding; UTF-16 only for an empty file', () => {
    expect(resolveEncoding({ ...project, read: 'utf8bom', content: 'ascii' })).toEqual({
      encoding: 'utf8bom',
      from: 'detected from content',
    });
    expect(resolveEncoding({ ...project, read: 'utf8', content: contentOf('café') }).encoding).toBe('utf8');
    expect(resolveEncoding({ ...project, read: 'utf8', content: 'ascii', picked: 'utf16be' }).from).toBe(
      'picked for this file',
    );
    const utf16 = { project: 'utf16le' as const, projectFrom: '.editorconfig', read: 'utf8' as const };
    expect(resolveEncoding({ ...utf16, content: 'ascii' }).encoding).toBe('utf8');
    expect(resolveEncoding({ ...utf16, content: 'empty' }).encoding).toBe('utf16le');
    expect(resolveEncoding({}).encoding).toBe('utf8');
  });
});
