import { describe, expect, it } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import {
  buildQuery,
  findScope,
  matchCount,
  preserveCase,
  replaceAllChanges,
  replaceOneChange,
  setFindScope,
  stepMatch,
  type FindOptions,
} from './findQuery';

const doc = 'Foo foo food\nfoo.bar = FOO;\n';
const none: FindOptions = { search: '', caseSensitive: false, wholeWord: false, regexp: false, replace: '' };
const count = (o: Partial<FindOptions>, state = EditorState.create({ doc })) =>
  matchCount(state, buildQuery({ ...none, ...o }).query).total;

describe('find query', () => {
  it('treats the text literally unless Regex is on', () => {
    expect(count({ search: 'fo.' })).toBe(0);
    expect(count({ search: 'fo.', regexp: true })).toBe(5);
    expect(count({ search: '\\bfoo\\b', regexp: true, caseSensitive: true })).toBe(2);
  });

  it('reports an invalid regex and matches nothing', () => {
    const { error } = buildQuery({ ...none, search: 'foo(', regexp: true });
    expect(error).toBeString();
    expect(count({ search: 'foo(', regexp: true })).toBe(0);
    expect(buildQuery({ ...none, search: 'foo(' }).error).toBeNull();
  });

  it('keeps matches and Replace All inside the Find in Selection range', () => {
    const { query } = buildQuery({ ...none, search: 'foo', replace: 'x' });
    const state = EditorState.create({ doc, extensions: findScope }).update({
      effects: setFindScope.of({ from: 4, to: 16 }),
    }).state;
    expect(matchCount(state, query).total).toBe(3);
    expect(stepMatch(state.update({ selection: { anchor: 13, head: 16 } }).state, query, 1)).toEqual({
      from: 4,
      to: 7,
    });
    const after = state.update({ changes: replaceAllChanges(state, query, false) }).state;
    expect(after.doc.toString()).toBe('Foo x xd\nx.bar = FOO;\n');
    expect(after.field(findScope)).toEqual({ from: 4, to: 10 });
  });

  it('expands regex groups and preserves case on replace', () => {
    const { query } = buildQuery({ ...none, search: '(f)oo', regexp: true, replace: '$1ix' });
    const state = EditorState.create({ doc, selection: EditorSelection.single(0, 3) });
    expect(replaceOneChange(state, query, true)).toEqual({ from: 0, to: 3, insert: 'Fix' });
    expect(replaceOneChange(state, query, false)?.insert).toBe('Fix');
    expect(replaceOneChange(state.update({ selection: { anchor: 1 } }).state, query, true)).toBeNull();
    expect(preserveCase('foo', 'BaR')).toBe('bar');
    expect(preserveCase('Foo', 'bar')).toBe('Bar');
    expect(preserveCase('FOO', 'bar')).toBe('BAR');
    expect(preserveCase('fOo', 'bar')).toBe('bar');
    expect(preserveCase('42', 'bar')).toBe('bar');
  });
});
