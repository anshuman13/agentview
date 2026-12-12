import { describe, expect, it } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { formatEdits, selectedLines } from './format';
import { languageName } from '../commands';

const apply = (text: string, edits: { from: number; to: number; insert: string }[]) =>
  EditorState.create({ doc: text }).update({ changes: edits }).state.doc.toString();

describe('formatEdits', () => {
  const old = ['a(', '      1)', 'b(', '      2)', 'c(', '      3)', ''].join('\n');
  const next = ['a(', '  1)', 'b(', '  2)', 'c(', '  3)', ''].join('\n');

  it('applies every change for the whole document', () => {
    expect(apply(old, formatEdits(old, next))).toBe(next);
  });

  it('keeps changes inside the selected lines and drops those outside', () => {
    expect(apply(old, formatEdits(old, next, [3, 4]))).toBe(
      ['a(', '      1)', 'b(', '  2)', 'c(', '      3)', ''].join('\n'),
    );
  });

  it('drops a change that crosses the selection', () => {
    const joined = 'x(1,\n  2,\n  3)\ny\n';
    const flat = 'x(1, 2, 3)\ny\n';
    // The join of lines 1 and 2 starts above the selection; the join of lines 2 and 3 lies inside it.
    expect(apply(joined, formatEdits(joined, flat, [2, 4]))).toBe('x(1,\n  2, 3)\ny\n');
    expect(formatEdits(joined, flat, [4, 4])).toEqual([]);
    expect(apply(joined, formatEdits(joined, flat, [1, 3]))).toBe(flat);
  });
});

describe('selectedLines', () => {
  const doc = 'one\ntwo\nthree\nfour\n';
  const at = (anchor: number, head = anchor) =>
    selectedLines(EditorState.create({ doc, selection: EditorSelection.single(anchor, head) }));

  it('treats an empty selection as the caret line', () => {
    expect(at(doc.indexOf('three') + 2)).toEqual([3, 3]);
  });

  it('covers the lines of a selection and stops before a line start it ends on', () => {
    expect(at(doc.indexOf('two'), doc.indexOf('four') + 1)).toEqual([2, 4]);
    expect(at(doc.indexOf('two'), doc.indexOf('four'))).toEqual([2, 3]);
  });
});

it('names the language for the no-formatter toast', () => {
  expect(languageName('src/a.ts')).toBe('TypeScript');
  expect(languageName('notes.txt')).toBe('Plain Text');
});
