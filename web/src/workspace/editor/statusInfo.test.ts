import { describe, expect, test } from 'bun:test';
import { EditorState } from '@codemirror/state';
import { convertIndent, detectIndent } from './statusInfo';

describe('detectIndent', () => {
  test('mixed goes to the majority', () => {
    expect(detectIndent('a\n\tb\n\tc\n  d\n')).toEqual({ spaces: false, size: 2 });
    expect(detectIndent('a\n  b\n  c\n\td\n')).toEqual({ spaces: true, size: 2 });
  });
  test('block comment stars are not a one-space indent', () => {
    expect(detectIndent('/**\n * doc\n * more\n */\nf() {\n  x\n}\n')).toEqual({ spaces: true, size: 2 });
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
