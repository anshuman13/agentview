import type { EditorState, Text } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';
import type { SyntaxNode, Tree } from '@lezer/common';
import { EditorView } from '@codemirror/view';
import type { Scope } from '../commands';

// The named scopes of the syntax tree (class, function, method, interface, enum, Markdown headings) that the
// breadcrumb symbols and sticky scroll show. Node names cover the Lezer grammars of JS/TS, Python, Rust, Go and Java.
const KINDS: Record<string, string> = {
  ClassDeclaration: 'symbol-class',
  ClassDefinition: 'symbol-class',
  FunctionDeclaration: 'symbol-function',
  FunctionDefinition: 'symbol-function',
  FunctionItem: 'symbol-function',
  FunctionDecl: 'symbol-function',
  MethodDeclaration: 'symbol-method',
  MethodDecl: 'symbol-method',
  InterfaceDeclaration: 'symbol-interface',
  TraitItem: 'symbol-interface',
  EnumDeclaration: 'symbol-enum',
  EnumItem: 'symbol-enum',
  StructItem: 'symbol-struct',
  ImplItem: 'symbol-namespace',
  ModItem: 'symbol-module',
  NamespaceDeclaration: 'symbol-namespace',
  ModuleDeclaration: 'symbol-module',
};
const NAME = /Definition$|^VariableName$|^Identifier$|^TypeIdentifier$|^BoundIdentifier$|^PropertyName$/;
const FUNCTION_VALUE = new Set(['ArrowFunction', 'FunctionExpression']);
const HEADING = /^(?:ATX|Setext)Heading(\d)$/;

function scopeOf(node: SyntaxNode, doc: Text, depth: number): Scope | null {
  let icon = KINDS[node.name];
  // `const run = () => {}` is a function to VS Code's outline.
  if (!icon && node.name === 'VariableDeclaration' && node.getChildren('Equals').length) {
    const value = node.lastChild?.name === ';' ? node.lastChild.prevSibling : node.lastChild;
    if (value && FUNCTION_VALUE.has(value.name)) icon = 'symbol-function';
  }
  if (!icon) return null;
  let id = node.firstChild;
  while (id && !NAME.test(id.name)) id = id.nextSibling;
  if (!id) return null;
  if (icon === 'symbol-function' && node.parent?.parent && KINDS[node.parent.parent.name] === 'symbol-class')
    icon = 'symbol-method';
  return {
    name: doc.sliceString(id.from, id.to),
    icon,
    from: node.from,
    to: node.to,
    line: doc.lineAt(node.from).number,
    depth,
  };
}

function headings(tree: Tree, doc: Text): Scope[] {
  const out: (Scope & { level: number })[] = [];
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    const m = HEADING.exec(n.name);
    if (!m) continue;
    const level = Number(m[1]);
    const text = doc.sliceString(n.from, n.to).split('\n')[0];
    const name = text.replace(/^#+\s*|\s*#*\s*$/g, '') || text;
    out.push({
      name,
      icon: 'symbol-string',
      from: n.from,
      to: doc.length,
      line: doc.lineAt(n.from).number,
      depth: 0,
      level,
    });
  }
  // A heading's scope runs to the next heading of the same or a higher level.
  const open: typeof out = [];
  for (const h of out) {
    while (open.length && open[open.length - 1].level >= h.level) (open.pop() as Scope).to = h.from - 1;
    h.depth = open.length;
    open.push(h);
  }
  return out.map(({ level: _, ...s }) => s);
}

const isMarkdown = (tree: Tree) => tree.type.name === 'Document';

// The scopes around a position, outermost first.
export function scopeChain(state: EditorState, pos: number): Scope[] {
  const tree = syntaxTree(state);
  if (isMarkdown(tree)) return headings(tree, state.doc).filter((h) => h.from <= pos && pos <= h.to);
  const chain: Scope[] = [];
  for (let n: SyntaxNode | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    // The `export` keyword of an exported class sits outside the class node.
    const s = scopeOf(n, state.doc, 0) ?? (n.name === 'ExportDeclaration' ? firstScope(n, state.doc) : null);
    if (s && !(chain[0]?.line === s.line && chain[0].name === s.name)) chain.unshift(s);
  }
  return chain.map((s, depth) => ({ ...s, depth }));
}

// The file's top-level symbols (inside an export too); every heading in Markdown.
export function topScopes(state: EditorState): Scope[] {
  const tree = syntaxTree(state);
  if (isMarkdown(tree)) return headings(tree, state.doc);
  const out: Scope[] = [];
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    const s = scopeOf(n, state.doc, 0) ?? (n.firstChild && firstScope(n, state.doc));
    if (s) out.push(s);
  }
  return out;
}

function firstScope(node: SyntaxNode, doc: Text): Scope | null {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    const s = scopeOf(c, doc, 0);
    if (s) return s;
  }
  return null;
}

// The header lines sticky scroll pins for a top line: the scopes it is inside whose header is above it, at most `max`.
// The pinned lines cover the lines under them, so the chain is read again below them until it settles.
export function stickyLines(state: EditorState, topLine: number, max = 5): number[] {
  let lines: number[] = [];
  for (let i = 0; i < max; i++) {
    const at = Math.min(topLine + lines.length, state.doc.lines);
    const next = scopeChain(state, state.doc.line(at).from)
      .filter((s) => s.line < at)
      .map((s) => s.line)
      .filter((l, k, all) => all.indexOf(l) === k)
      .slice(0, max);
    if (next.length === lines.length) return next;
    lines = next;
  }
  return lines;
}

// Puts the caret on a symbol and scrolls it to the top, under its own sticky headers.
export function jumpTo(view: EditorView, pos: number) {
  view.dispatch({
    selection: { anchor: pos },
    effects: EditorView.scrollIntoView(pos, {
      y: 'start',
      yMargin: Math.max(0, scopeChain(view.state, pos).length - 1) * view.defaultLineHeight,
    }),
  });
  view.focus();
}

// Every symbol of the file in document order, nested ones one depth deeper; every heading in Markdown.
export function allScopes(state: EditorState): Scope[] {
  const tree = syntaxTree(state);
  if (isMarkdown(tree)) return headings(tree, state.doc);
  const out: Scope[] = [];
  const walk = (node: SyntaxNode, depth: number) => {
    for (let c = node.firstChild; c; c = c.nextSibling) {
      const s = scopeOf(c, state.doc, depth);
      if (s) out.push(s);
      walk(c, s ? depth + 1 : depth);
    }
  };
  walk(tree.topNode, 0);
  return out;
}
