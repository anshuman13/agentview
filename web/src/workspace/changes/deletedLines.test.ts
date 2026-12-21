import { describe, expect, test } from 'bun:test';
import { unifiedMergeView } from '@codemirror/merge';
import { EditorState } from '@codemirror/state';
import { deletedLineNumbers } from './deletedLines';

const state = (original: string, doc: string) =>
  EditorState.create({ doc, extensions: unifiedMergeView({ original, mergeControls: false }) });

describe('deletedLineNumbers', () => {
  test('a changed line keeps its old number', () => {
    const s = state('a\nb\nc\n', 'a\nB\nc\n');
    expect(deletedLineNumbers(s, 2)).toEqual([2]);
  });
});
