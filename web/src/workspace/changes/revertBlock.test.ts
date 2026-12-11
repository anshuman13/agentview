import { describe, expect, it } from 'bun:test';
import { blockAt, blockAtOld, indexBlock, revertBlock, stageBlock, stagedBlock } from './revertBlock';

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
