import { describe, expect, test } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { caretInfo, convertIndent, detectEol, detectIndent } from './statusInfo';

describe('detectIndent', () => {
  test('two spaces', () => {
    expect(detectIndent('a {\n  b {\n    c\n  }\n}\n')).toEqual({ spaces: true, size: 2 });
  });
  test('four spaces', () => {
    expect(detectIndent('def f():\n    if x:\n        y\n    return\n')).toEqual({ spaces: true, size: 4 });
  });
  test('tabs keep the fallback size', () => {
    expect(detectIndent('func f() {\n\tif x {\n\t\ty\n\t}\n}\n', { spaces: true, size: 4 })).toEqual({
      spaces: false,
      size: 4,
    });
  });
  test('mixed goes to the majority', () => {
    expect(detectIndent('a\n\tb\n\tc\n  d\n')).toEqual({ spaces: false, size: 2 });
    expect(detectIndent('a\n  b\n  c\n\td\n')).toEqual({ spaces: true, size: 2 });
  });
  test('block comment stars are not a one-space indent', () => {
    expect(detectIndent('/**\n * doc\n * more\n */\nf() {\n  x\n}\n')).toEqual({ spaces: true, size: 2 });
  });
  test('empty or flat file uses the fallback', () => {
    expect(detectIndent('')).toEqual({ spaces: true, size: 2 });
    expect(detectIndent('a\nb\n', { spaces: true, size: 4 })).toEqual({ spaces: true, size: 4 });
  });
});

describe('detectEol', () => {
  test('LF, CRLF and empty', () => {
    expect(detectEol('a\nb\n')).toBe('LF');
    expect(detectEol('a\r\nb\r\n')).toBe('CRLF');
    expect(detectEol('a\r\nb\nc\r\n')).toBe('CRLF');
    expect(detectEol('')).toBe('LF');
  });
});

describe('caretInfo', () => {
  test('tabs count as tab size columns, selections are summed', () => {
    const state = EditorState.create({
      doc: '\tab\ncdef',
      extensions: [EditorState.tabSize.of(4), EditorState.allowMultipleSelections.of(true)],
      selection: EditorSelection.create([EditorSelection.range(5, 8), EditorSelection.range(1, 2)], 1),
    });
    expect(caretInfo(state)).toEqual({ line: 1, col: 6, selected: 4, selections: 2 });
  });
});

describe('convertIndent', () => {
  const apply = (doc: string, to: { spaces: boolean; size: number }) => {
    const state = EditorState.create({ doc });
    return state.update({ changes: convertIndent(state, to) }).state.doc.toString();
  };
  test('tabs to spaces and spaces to tabs', () => {
    expect(apply('a\n\tb\n\t\tc', { spaces: true, size: 2 })).toBe('a\n  b\n    c');
    expect(apply('a\n    b\n      c', { spaces: false, size: 4 })).toBe('a\n\tb\n\t  c');
  });
});
