import type { Text } from '@codemirror/state';
import type { TsSymbol } from '../../../../../shared/protocol';
import type { Scope } from '../commands';

// A symbol of the Outline: its span in the doc as offsets, and its children.
export type OutlineNode = {
  key: string;
  name: string;
  icon: string;
  line: number;
  from: number;
  to: number;
  children: OutlineNode[];
};
export type OutlineSort = 'position' | 'name' | 'kind';
type Flat = Omit<OutlineNode, 'key' | 'children'> & { depth: number };

// tsserver kinds as codicon symbol icons.
const KIND_ICONS: Record<string, string> = {
  class: 'symbol-class',
  'local class': 'symbol-class',
  interface: 'symbol-interface',
  type: 'symbol-parameter',
  enum: 'symbol-enum',
  'enum member': 'symbol-enum-member',
  module: 'symbol-namespace',
  method: 'symbol-method',
  constructor: 'symbol-method',
  function: 'symbol-function',
  'local function': 'symbol-function',
  property: 'symbol-property',
  getter: 'symbol-property',
  setter: 'symbol-property',
  const: 'symbol-constant',
  var: 'symbol-variable',
  let: 'symbol-variable',
  'local var': 'symbol-variable',
};
export const kindIcon = (kind: string) => KIND_ICONS[kind] ?? 'symbol-field';

// VS Code's SymbolKind order, which Sort By: Category follows.
const KIND_ORDER = [
  'symbol-module',
  'symbol-namespace',
  'symbol-class',
  'symbol-method',
  'symbol-property',
  'symbol-field',
  'symbol-enum',
  'symbol-interface',
  'symbol-function',
  'symbol-variable',
  'symbol-constant',
  'symbol-string',
  'symbol-enum-member',
  'symbol-struct',
  'symbol-parameter',
];
const kindRank = (icon: string) => (KIND_ORDER.indexOf(icon) + KIND_ORDER.length + 1) % (KIND_ORDER.length + 1);

const offsetAt = (doc: Text, line: number, col: number) => {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(col, 1) - 1, l.to);
};

// Nests a flat list in document order by depth; a node's key is its ancestors' names and its own.
function nest(list: Flat[]): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const stack: { depth: number; node: OutlineNode }[] = [];
  for (const { depth, ...s } of list) {
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    const parent = stack[stack.length - 1]?.node;
    const siblings = parent ? parent.children : roots;
    let key = `${parent ? `${parent.key}/` : ''}${s.name}`;
    if (siblings.some((n) => n.key === key)) key += `@${s.line}`;
    const node = { ...s, key, children: [] };
    siblings.push(node);
    stack.push({ depth, node });
  }
  return roots;
}

export function treeFromNavtree(symbols: TsSymbol[], doc: Text): OutlineNode[] {
  return nest(
    symbols.map((s) => ({
      name: s.name,
      icon: kindIcon(s.kind),
      line: s.line,
      depth: s.depth,
      from: offsetAt(doc, s.line, s.col),
      to: offsetAt(doc, s.endLine ?? s.line, s.endCol ?? s.col),
    })),
  );
}

export const treeFromScopes = (scopes: Scope[]): OutlineNode[] => nest(scopes);

export function sortTree(nodes: OutlineNode[], sort: OutlineSort): OutlineNode[] {
  const by =
    sort === 'name'
      ? (a: OutlineNode, b: OutlineNode) => a.name.localeCompare(b.name) || a.from - b.from
      : sort === 'kind'
        ? (a: OutlineNode, b: OutlineNode) =>
            kindRank(a.icon) - kindRank(b.icon) || a.name.localeCompare(b.name) || a.from - b.from
        : (a: OutlineNode, b: OutlineNode) => a.from - b.from;
  return [...nodes].sort(by).map((n) => ({ ...n, children: sortTree(n.children, sort) }));
}

// The innermost symbol whose span holds the position, with its ancestors, outermost first.
export function pathAt(nodes: OutlineNode[], pos: number): OutlineNode[] {
  const hit = nodes.find((n) => n.from <= pos && pos <= n.to);
  return hit ? [hit, ...pathAt(hit.children, pos)] : [];
}
