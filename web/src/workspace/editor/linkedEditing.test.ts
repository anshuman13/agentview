import { describe, expect, test } from 'bun:test';
import { history, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { linkedEditing, setLinked } from './linkedEditing';

describe('mirroring', () => {
  test('a typed letter renames the partner in one undo step', () => {
    const text = '<div>x</div>';
    let s = EditorState.create({
      doc: text,
      selection: { anchor: 4 },
      extensions: [linkedEditing(), history({ newGroupDelay: 0 })],
    });
    const ranges = [
      { from: 1, to: 4 },
      { from: 8, to: 11 },
    ];
    s = s.update({ effects: setLinked.of(ranges) }).state;
    s = s.update({ changes: { from: 4, insert: 'x' }, selection: { anchor: 5 }, userEvent: 'input.type' }).state;
    expect(s.doc.toString()).toBe('<divx>x</divx>');
    s = s.update({ changes: { from: 1, to: 5 }, selection: { anchor: 1 }, userEvent: 'delete' }).state;
    expect(s.doc.toString()).toBe('<>x</>');
    s = s.update({ changes: { from: 1, insert: 'p' }, selection: { anchor: 2 }, userEvent: 'input.type' }).state;
    expect(s.doc.toString()).toBe('<p>x</p>');
    s = s.update({ changes: { from: 2, insert: ' ' }, selection: { anchor: 3 }, userEvent: 'input.type' }).state;
    expect(s.doc.toString()).toBe('<p >x</p>');
    let undone = s;
    undo({ state: s, dispatch: (tr) => (undone = tr.state) });
    expect(undone.doc.toString()).toBe('<p>x</p>');
    undo({ state: undone, dispatch: (tr) => (undone = tr.state) });
    expect(undone.doc.toString()).toBe('<>x</>');
  });
});
