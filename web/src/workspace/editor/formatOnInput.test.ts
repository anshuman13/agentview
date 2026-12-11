import { describe, expect, it } from 'bun:test';
import { history, undo } from '@codemirror/commands';
import { EditorSelection, EditorState, Transaction } from '@codemirror/state';
import { joinPasteFormat, pasteFormatSpec, pastedLines, typedLine } from './formatOnInput';

describe('Format on Paste', () => {
  const before = 'function a() {\n      x();\n}\n\n';
  const pasted = 'if (y) {\nz();\n      }\n';
  const formatted = 'function a() {\n  x();\n}\n\nif (y) {\n  z();\n}\n';

  const paste = () => {
    const state = EditorState.create({ doc: before, extensions: history({ joinToEvent: joinPasteFormat }) });
    return state.update({
      changes: { from: before.length, insert: pasted },
      userEvent: 'input.paste',
      annotations: Transaction.time.of(1000),
    });
  };

  it('changes only the pasted lines, in the paste undo step', () => {
    const tr = paste();
    const lines = pastedLines(tr);
    expect(lines).toEqual([5, 8]);
    const spec = pasteFormatSpec(tr.state, formatted, lines ?? [0, 0], 1000);
    if (!spec) throw new Error('no changes');
    const state = tr.state.update(spec).state;
    expect(state.doc.toString()).toBe('function a() {\n      x();\n}\n\nif (y) {\n  z();\n}\n');
    let undone = state;
    undo({ state, dispatch: (t) => (undone = t.state) });
    expect(undone.doc.toString()).toBe(before);
  });

  it('is null when the pasted lines are already formatted', () => {
    const tr = paste();
    expect(pasteFormatSpec(tr.state, tr.state.doc.toString(), [5, 8], 1000)).toBeNull();
  });
});

describe('undo history', () => {
  it('joins typed characters into one undo step', () => {
    let state = EditorState.create({ doc: '', extensions: history({ joinToEvent: joinPasteFormat }) });
    for (const [i, ch] of [...'abc'].entries())
      state = state.update({
        changes: { from: i, insert: ch },
        userEvent: 'input.type',
        annotations: Transaction.time.of(1000 + i * 10),
      }).state;
    let undone = state;
    undo({ state, dispatch: (t) => (undone = t.state) });
    expect(undone.doc.toString()).toBe('');
  });
});

describe('Format on Type', () => {
  const state = EditorState.create({
    doc: 'if (y) {\n  z()\n',
    selection: EditorSelection.cursor(14),
  });
  const type = (insert: string, userEvent = 'input.type') =>
    typedLine(state.update({ changes: { from: 14, insert }, userEvent }));

  it('picks the line of a typed } or ; and the line Enter left', () => {
    expect(type(';')).toBe(2);
    expect(type('}')).toBe(2);
    expect(type('\n  ', 'input')).toBe(2);
  });

  it('ignores other typing, pastes and undo', () => {
    expect(type('a')).toBeNull();
    expect(type(';', 'input.paste')).toBeNull();
    expect(type(';', 'undo')).toBeNull();
  });
});
