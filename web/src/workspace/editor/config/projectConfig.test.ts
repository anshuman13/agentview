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

describe('project encoding', () => {
  test('charset and files.encoding with language blocks, .editorconfig first', () => {
    const settings = { 'files.encoding': 'utf8bom', '[python]': { 'files.encoding': 'utf16le' } };
    expect(mergeConfig({ editorconfig: [], settings }, 'a.ts').encoding).toBe('utf8bom');
    const py = mergeConfig({ editorconfig: [], settings }, 'a.py');
    expect(py.encoding).toBe('utf16le');
    expect(py.from.encoding).toBe('.vscode/settings.json [python]');
    const charsets = {
      'utf-8': 'utf8',
      'utf-8-bom': 'utf8bom',
      latin1: 'windows1252',
      'utf-16le': 'utf16le',
      'utf-16be': 'utf16be',
    };
    for (const [charset, enc] of Object.entries(charsets)) {
      const c = mergeConfig({ editorconfig: [{ dir: '', text: `[*]\ncharset = ${charset}\n` }], settings }, 'a.py');
      expect([c.encoding, c.from.encoding]).toEqual([enc as never, '.editorconfig']);
    }
    expect(mergeConfig({ editorconfig: [], settings: { 'files.encoding': 'koi8r' } }, 'a').encoding).toBeUndefined();
  });

  const project = { project: 'windows1252' as const, projectFrom: '.editorconfig' };
  test('a new, empty or ASCII file takes the project encoding', () => {
    expect(resolveEncoding(project)).toEqual({ encoding: 'windows1252', from: 'from .editorconfig' });
    expect(resolveEncoding({ ...project, read: 'utf8', content: contentOf('') }).encoding).toBe('windows1252');
    expect(resolveEncoding({ ...project, read: 'utf8', content: contentOf('a\n') }).encoding).toBe('windows1252');
    expect(resolveEncoding({ ...project, read: 'windows1252', content: 'other' }).from).toBe('from .editorconfig');
  });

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
