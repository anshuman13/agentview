import { describe, expect, test } from 'bun:test';
import { html } from '@codemirror/lang-html';
import { history, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { linkedEditing, setLinked, tagPair } from './linkedEditing';

const doc = '<ul>\n  <li class="a">one</li>\n  <br>\n</ul>';
const state = EditorState.create({ doc, extensions: html() });

describe('tagPair', () => {
  test('pairs an opening tag name with its closing one, from either side', () => {
    const li = doc.indexOf('li');
    const close = doc.indexOf('/li') + 1;
    const pair = [
      { from: li, to: li + 2 },
      { from: close, to: close + 2 },
    ];
    expect(tagPair(state, li)).toEqual(pair);
    expect(tagPair(state, li + 2)).toEqual(pair);
    expect(tagPair(state, close + 1)).toEqual(pair);
    expect(tagPair(state, doc.indexOf('ul'))).toEqual([
      { from: 1, to: 3 },
      { from: doc.length - 3, to: doc.length - 1 },
    ]);
  });

  test('finds nothing in text, attributes or a void element', () => {
    expect(tagPair(state, doc.indexOf('one') + 1)).toEqual([]);
    expect(tagPair(state, doc.indexOf('class') + 1)).toEqual([]);
    expect(tagPair(state, doc.indexOf('br') + 1)).toEqual([]);
  });
});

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
