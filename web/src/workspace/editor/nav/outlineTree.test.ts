import { describe, expect, it } from 'bun:test';
import { EditorState, Text } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { javascript } from '@codemirror/lang-javascript';
import { allScopes } from './scopes';
import { pathAt, sortTree, treeFromNavtree, treeFromScopes, type OutlineNode } from './outlineTree';

const shape = (nodes: OutlineNode[]): unknown[] =>
  nodes.map((n) => (n.children.length ? [n.name, shape(n.children)] : n.name));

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

  it('nests by depth with kind icons and spans', () => {
    expect(shape(tree)).toEqual([['Box', ['size', 'grow']], 'add']);
    expect(tree[0].icon).toBe('symbol-class');
    expect(tree[0].children[1]).toMatchObject({ key: 'Box/grow', icon: 'symbol-method', line: 3 });
    expect(doc.sliceString(tree[0].from, tree[0].to)).toBe(BOX.slice(13, BOX.indexOf('}\nfunction') + 1));
  });

  it('sorts by position, name and kind at every level', () => {
    const named = treeFromNavtree([...navtree, { name: 'Apple', kind: 'const', line: 6, col: 1, depth: 0 }], doc);
    expect(shape(sortTree(named, 'position'))).toEqual([['Box', ['size', 'grow']], 'add', 'Apple']);
    expect(shape(sortTree(named, 'name'))).toEqual(['add', 'Apple', ['Box', ['grow', 'size']]]);
    expect(shape(sortTree(named, 'kind'))).toEqual([['Box', ['grow', 'size']], 'add', 'Apple']);
  });

  it('finds the innermost symbol at a position', () => {
    expect(pathAt(tree, BOX.indexOf('grow')).map((n) => n.key)).toEqual(['Box', 'Box/grow']);
    expect(pathAt(tree, BOX.indexOf('add')).map((n) => n.key)).toEqual(['add']);
    expect(pathAt(tree, BOX.length)).toEqual([]);
  });

  it('keeps same-named siblings apart', () => {
    const twice = treeFromNavtree(
      [
        { name: 'f', kind: 'function', line: 1, col: 1, depth: 0 },
        { name: 'f', kind: 'function', line: 2, col: 1, depth: 0 },
      ],
      doc,
    );
    expect(twice.map((n) => n.key)).toEqual(['f', 'f@2']);
  });
});

describe('treeFromScopes', () => {
  const tree = (text: string, lang: typeof markdown) => {
    const s = EditorState.create({ doc: text, extensions: lang() });
    ensureSyntaxTree(s, text.length, 5000);
    return treeFromScopes(allScopes(s.update({}).state));
  };

  it('nests Markdown headings by level', () => {
    expect(shape(tree('# A\n## B\n### C\n## D\n# E\n', markdown))).toEqual([['A', [['B', ['C']], 'D']], 'E']);
  });

  it('nests code symbols from the syntax tree', () => {
    const js = () => javascript({ typescript: true });
    expect(shape(tree('class Shop {\n  open() {}\n}\nfunction main() {}\n', js))).toEqual([['Shop', ['open']], 'main']);
  });
});
