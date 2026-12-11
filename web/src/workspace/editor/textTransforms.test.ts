import { describe, expect, it } from 'bun:test';
import { EditorSelection, EditorState, type StateCommand, type Transaction } from '@codemirror/state';
import { history, undo } from '@codemirror/commands';
import {
  deleteDuplicateLines,
  duplicateSelection,
  joinLines,
  sortLinesAscending,
  sortLinesDescending,
  toLowerCase,
  toTitleCase,
  toUpperCase,
} from './textTransforms';

// `|` marks cursors and `[...]` selections; returns the doc with the resulting selections marked the same way.
function run(cmd: StateCommand, marked: string) {
  const ranges = [];
  let doc = '';
  for (let i = 0; i < marked.length; i++) {
    if (marked[i] === '|') ranges.push(EditorSelection.cursor(doc.length));
    else if (marked[i] === '[') {
      const end = marked.indexOf(']', i);
      ranges.push(EditorSelection.range(doc.length, doc.length + end - i - 1));
      doc += marked.slice(i + 1, end);
      i = end;
    } else doc += marked[i];
  }
  let state = EditorState.create({
    doc,
    selection: EditorSelection.create(ranges),
    extensions: [EditorState.allowMultipleSelections.of(true), history()],
  });
  const dispatch = (tr: Transaction) => {
    state = tr.state;
  };
  cmd({ state, dispatch });
  let out = state.doc.toString();
  for (const r of [...state.selection.ranges].reverse()) {
    out = r.empty
      ? `${out.slice(0, r.head)}|${out.slice(r.head)}`
      : `${out.slice(0, r.from)}[${out.slice(r.from, r.to)}]${out.slice(r.to)}`;
  }
  undo({ state, dispatch });
  return { out, undone: state.doc.toString() === doc };
}

describe('text transforms', () => {
  it('sorts the lines of each selection, or the whole file for one cursor', () => {
    expect(run(sortLinesAscending, 'c\nb|\na').out).toBe('a\nb|\nc');
    expect(run(sortLinesDescending, 'a|\nc\nb').out).toBe('c|\nb\na');
    expect(run(sortLinesAscending, '[c\nb]\nz\ny\n[x\nw]').out).toBe('[b\nc]\nz\ny\n[w\nx]');
    expect(run(sortLinesAscending, 'item10\nitem9|').out).toBe('item9\nitem1|0');
    expect(run(sortLinesAscending, 'c\nb|\na').undone).toBe(true);
  });

  it('deletes duplicate lines per selection', () => {
    expect(run(deleteDuplicateLines, 'a\nb\na|\nb').out).toBe('a\nb|');
    expect(run(deleteDuplicateLines, '[a\na]\nb\nb\n[c\nc]').out).toBe('[a]\nb\nb\n[c]');
  });

  it('joins lines at every cursor', () => {
    expect(run(joinLines, 'a|\n  b\nc\nd|\ne').out).toBe('a| b\nc\nd| e');
    expect(run(joinLines, '[a\n  b\n  c]\nd').out).toBe('[a b c]\nd');
    expect(run(joinLines, 'a|\n\nb').out).toBe('a|\nb');
    expect(run(joinLines, 'a|\n  b\nc\nd|\ne').undone).toBe(true);
  });

  it('changes case of selections and the word at each cursor', () => {
    expect(run(toUpperCase, 'fo|o bar b|az').out).toBe('FO|O bar B|AZ');
    expect(run(toLowerCase, '[ABC] D|EF').out).toBe('[abc] d|ef');
    expect(run(toTitleCase, "[hello wORLD it's]").out).toBe("[Hello World It's]");
    expect(run(toUpperCase, 'fo|o bar b|az').undone).toBe(true);
  });

  it('duplicates each selection and each cursor line', () => {
    expect(run(duplicateSelection, '[ab]c [d]').out).toBe('ab[ab]c d[d]');
    expect(run(duplicateSelection, 'a|b\nc|').out).toBe('ab\na|b\nc\nc|');
    expect(run(duplicateSelection, '[ab]c [d]').undone).toBe(true);
  });
});
