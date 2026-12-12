import { describe, expect, it } from 'bun:test';
import {
  applyLines,
  blockAt,
  blockAtOld,
  indexBlock,
  mapLines,
  revertBlock,
  revertLines,
  stageBlock,
  stagedBlock,
} from './revertBlock';

describe('revertBlock', () => {
  const original = 'a\nb\nc\nd\ne\n';
  const content = 'a\nB\nc\nd\nE\n';

  it('leaves the other block in the diff', () => {
    const left = revertBlock(original, content, 0);
    expect(left).toBe('a\nb\nc\nd\nE\n');
    expect(blockAt(original, left, 5, false)).toBe(0);
    expect(blockAt(original, left, 2, false)).toBe(-1);
    expect(revertBlock(original, left, 0)).toBe(original);
  });

  it('finds the block of an added line and of removed lines above a line', () => {
    expect(blockAt(original, content, 5, false)).toBe(1);
    expect(blockAt(original, content, 2, true)).toBe(0);
    expect(blockAt(original, content, 3, false)).toBe(-1);
  });

  it('finds the block of a line of the original file', () => {
    expect(blockAtOld(original, content, 2)).toBe(0);
    expect(blockAtOld(original, content, 5)).toBe(1);
    expect(blockAtOld(original, content, 3)).toBe(-1);
  });
});

describe('stageBlock', () => {
  const index = 'a\nb\nc\nd\ne\nf\ng\n';
  const work = 'A\nb\nc\nd\nf\nnew\ng\nh\n';

  it('stages the first, middle or last block alone', () => {
    expect(stageBlock(index, work, 0)).toBe('A\nb\nc\nd\ne\nf\ng\n');
    expect(stageBlock(index, work, 1)).toBe('a\nb\nc\nd\nf\ng\n');
    expect(stageBlock(index, work, 2)).toBe('a\nb\nc\nd\ne\nf\nnew\ng\n');
    expect(stageBlock(index, work, 3)).toBe('a\nb\nc\nd\ne\nf\ng\nh\n');
  });

  it('maps a change against HEAD to its index block, -1 once staged', () => {
    const head = index;
    const staged = stageBlock(index, work, 0);
    expect(indexBlock(head, head, work, 2)).toBe(2);
    expect(indexBlock(head, staged, work, 0)).toBe(-1);
    expect(indexBlock(head, staged, work, 1)).toBe(0);
    expect(indexBlock(head, staged, work, 3)).toBe(2);
  });
});

describe('stagedBlock', () => {
  const head = 'a\nb\nc\nd\ne\nf\ng\n';
  const work = 'A\nb\nc\nd\nf\nnew\ng\nh\n';

  it('maps a change against HEAD to its staged block, -1 when not staged', () => {
    const both = stageBlock(stageBlock(head, work, 0), work, 1);
    expect(stagedBlock(head, head, work, 0)).toBe(-1);
    expect(stagedBlock(head, both, work, 0)).toBe(0);
    expect(stagedBlock(head, both, work, 1)).toBe(-1);
    expect(stagedBlock(head, both, work, 2)).toBe(1);
    expect(stagedBlock(head, both, work, 3)).toBe(-1);
    expect(revertBlock(head, both, 0)).toBe(stageBlock(head, work, 2));
    expect(revertBlock(head, both, 1)).toBe(stageBlock(head, work, 0));
  });

  it('finds a staged deletion and a staged insertion at the end', () => {
    const staged = stageBlock(stageBlock(head, work, 1), work, 2);
    expect(stagedBlock(head, staged, work, 1)).toBe(0);
    expect(stagedBlock(head, staged, work, 3)).toBe(1);
    expect(revertBlock(head, staged, 1)).toBe(stageBlock(head, work, 1));
  });
});

describe('selected lines', () => {
  const index = 'a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n';
  // X added at the top, b to f become B to F, h and i become I.
  const work = 'X\na\nB\nC\nD\nE\nF\ng\nI\nj\n';

  it('stages part of one block and leaves the rest as in the index', () => {
    expect(applyLines(index, work, [{ from: 4, to: 5 }])).toBe('a\nb\nC\nD\ne\nf\ng\nh\ni\nj\n');
  });

  it('stages a selection across two blocks', () => {
    expect(applyLines(index, work, [{ from: 7, to: 9 }])).toBe('a\nb\nc\nd\ne\nF\ng\nI\nj\n');
  });

  it('stages an added line at the top and a removed line at the edge of a selection', () => {
    expect(applyLines(index, work, [{ from: 1, to: 1 }])).toBe(`X\n${index}`);
    const del = 'a\nb\nd\n';
    expect(applyLines('a\nb\nc\nd\n', del, [{ from: 2, to: 2 }])).toBe(del);
    expect(applyLines('a\nb\nc\nd\n', del, [{ from: 3, to: 3 }])).toBe(del);
    expect(applyLines('a\nb\nc\nd\ne\n', 'a\nb\nc\nd\n', [{ from: 4, to: 4 }])).toBe('a\nb\nc\nd\n');
  });

  it('changes nothing for an empty selection or unchanged lines', () => {
    expect(applyLines(index, work, [])).toBe(index);
    expect(revertLines(index, work, [])).toBe(work);
    expect(applyLines('a\nb\nc\nd\ne\n', 'a\nB\nc\nd\ne\n', [{ from: 4, to: 5 }])).toBe('a\nb\nc\nd\ne\n');
  });

  it('reverts and unstages the selected lines only', () => {
    expect(revertLines(index, work, [{ from: 4, to: 5 }])).toBe('X\na\nB\nc\nd\nE\nF\ng\nI\nj\n');
    expect(revertLines(index, work, [{ from: 1, to: 10 }])).toBe(index);
    const head = index;
    const staged = applyLines(head, work, [
      { from: 1, to: 1 },
      { from: 9, to: 9 },
    ]);
    const spans = mapLines(staged, work, [{ from: 9, to: 9 }]);
    expect(revertLines(head, staged, spans)).toBe(`X\n${head}`);
  });
});
