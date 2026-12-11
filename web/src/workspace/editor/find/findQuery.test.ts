import { describe, expect, it } from 'bun:test';
import { EditorSelection, EditorState } from '@codemirror/state';
import { buildQuery, matchCount, parseGoTo, stepMatch, type FindOptions } from './findQuery';

const doc = 'Foo foo food\nfoo.bar = FOO;\n';
const none: FindOptions = { search: '', caseSensitive: false, wholeWord: false, regexp: false, replace: '' };
const count = (o: Partial<FindOptions>, state = EditorState.create({ doc })) =>
  matchCount(state, buildQuery({ ...none, ...o }).query).total;

describe('find query', () => {
  it('ignores case unless Match Case is on', () => {
    expect(count({ search: 'foo' })).toBe(5);
    expect(count({ search: 'foo', caseSensitive: true })).toBe(3);
  });

  it('matches whole words only with Whole Word', () => {
    expect(count({ search: 'foo', wholeWord: true })).toBe(4);
  });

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

  it('counts the match the selection is on and steps with wrap', () => {
    const { query } = buildQuery({ ...none, search: 'foo', caseSensitive: true });
    const at = (from: number, to = from) => EditorState.create({ doc, selection: EditorSelection.single(from, to) });
    expect(matchCount(at(4, 7), query)).toEqual({ total: 3, current: 1 });
    expect(matchCount(at(0), query).current).toBe(0);
    expect(stepMatch(at(4, 7), query, 1)).toEqual({ from: 8, to: 11 });
    expect(stepMatch(at(13, 16), query, 1)).toEqual({ from: 4, to: 7 });
    expect(stepMatch(at(4, 7), query, -1)).toEqual({ from: 13, to: 16 });
  });
});

describe('go to line', () => {
  it('reads line and line:col, clamped to the document', () => {
    expect(parseGoTo('12', 40)).toEqual({ line: 12, col: 1 });
    expect(parseGoTo(':12:4', 40)).toEqual({ line: 12, col: 4 });
    expect(parseGoTo('12,4', 40)).toEqual({ line: 12, col: 4 });
    expect(parseGoTo('99', 40)).toEqual({ line: 40, col: 1 });
    expect(parseGoTo('0', 40)).toEqual({ line: 1, col: 1 });
    expect(parseGoTo('abc', 40)).toBeNull();
    expect(parseGoTo('', 40)).toBeNull();
  });
});
