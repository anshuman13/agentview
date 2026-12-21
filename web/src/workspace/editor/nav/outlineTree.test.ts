import { describe, expect, it } from 'bun:test';
import { Text } from '@codemirror/state';
import { pathAt, treeFromNavtree } from './outlineTree';

const BOX = 'export class Box {\n  size = 1;\n  grow() {}\n}\nfunction add() {}\n';
const doc = Text.of(BOX.split('\n'));
const navtree = [
  { name: 'Box', kind: 'class', line: 1, col: 14, depth: 0, endLine: 4, endCol: 2 },
  { name: 'size', kind: 'property', line: 2, col: 3, depth: 1, endLine: 2, endCol: 12 },
  { name: 'grow', kind: 'method', line: 3, col: 3, depth: 1, endLine: 3, endCol: 12 },
  { name: 'add', kind: 'function', line: 5, col: 1, depth: 0, endLine: 5, endCol: 18 },
];

describe('treeFromNavtree', () => {
  const tree = treeFromNavtree(navtree, doc);

  it('finds the innermost symbol at a position', () => {
    expect(pathAt(tree, BOX.indexOf('grow')).map((n) => n.key)).toEqual(['Box', 'Box/grow']);
    expect(pathAt(tree, BOX.indexOf('add')).map((n) => n.key)).toEqual(['add']);
    expect(pathAt(tree, BOX.length)).toEqual([]);
  });
});
