export const DIAGRAM_COMMAND = { name: 'diagram', description: 'Draw a process diagram' };

export const diagramPrompt = (what: string) =>
  `Draw a process diagram of ${what.trim() || 'the process we are discussing in this chat'} as one Mermaid flowchart in a \`\`\`mermaid block in your reply. Use at most about 15 nodes, with labels of a few words. Reply with the diagram and one line on what it shows.`;

export type DiagramNode = { id: string; label: string };
export type DiagramEdge = { from: string; to: string; label: string };
export type Flowchart = { nodes: DiagramNode[]; edges: DiagramEdge[] };
export type DiagramChanges = {
  removedNodes: DiagramNode[];
  addedNodes: DiagramNode[];
  renamedNodes: { id: string; from: string; to: string }[];
  removedEdges: DiagramEdge[];
  addedEdges: DiagramEdge[];
};

const SHAPES: [string, string][] = [
  ['((', '))'],
  ['([', '])'],
  ['[[', ']]'],
  ['[(', ')]'],
  ['{{', '}}'],
  ['[', ']'],
  ['(', ')'],
  ['{', '}'],
  ['>', ']'],
];
const SKIP = /^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/;
const ID = /^\s*([A-Za-z0-9_][\w-]*)/;
const ARROW = /^\s*(-{2,}>|-{3,}|={2,}>|={3,}|-\.+->|-\.+-|--[ox])\s*(?:\|([^|]*)\|)?/;
const TEXT_ARROW = /^\s*(--|==|-\.)\s*([^>\-|.\s][^|]*?)\s*(-{2,}>|-{3,}|={2,}>|\.+->|\.+-)/;

const unquote = (s: string) =>
  s
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .trim();

function readNode(s: string): { id: string; label?: string; rest: string } | null {
  const m = ID.exec(s);
  if (!m) return null;
  const rest = s.slice(m[0].length);
  for (const [open, close] of SHAPES) {
    if (!rest.startsWith(open)) continue;
    const end = rest.indexOf(close, open.length);
    if (end < 0) return null;
    return { id: m[1], label: unquote(rest.slice(open.length, end)), rest: rest.slice(end + close.length) };
  }
  return { id: m[1], rest };
}

function readArrow(s: string): { label: string; rest: string } | null {
  const a = ARROW.exec(s);
  if (a) return { label: unquote(a[2] ?? ''), rest: s.slice(a[0].length) };
  const t = TEXT_ARROW.exec(s);
  return t ? { label: unquote(t[2]), rest: s.slice(t[0].length) } : null;
}

export function parseFlowchart(src: string): Flowchart | null {
  const lines = src
    .split('\n')
    .map((l) => l.replace(/%%.*$/, '').trim())
    .filter(Boolean);
  if (!lines.length || !/^(graph|flowchart)\b/.test(lines[0])) return null;
  const labels = new Map<string, string>();
  const edges: DiagramEdge[] = [];
  const seen = (n: { id: string; label?: string }) => {
    if (n.label !== undefined) labels.set(n.id, n.label);
    else if (!labels.has(n.id)) labels.set(n.id, n.id);
  };
  for (const statement of lines.slice(1).flatMap((l) => l.split(';'))) {
    const line = statement.trim();
    if (!line || SKIP.test(line)) continue;
    const chain = readChain(line);
    for (const n of chain.nodes) seen(n);
    edges.push(...chain.edges);
  }
  return { nodes: [...labels].map(([id, label]) => ({ id, label })), edges };
}

// The nodes, in order, and edges of one statement such as "A --> B -- text --> C"; none when it does not start with a node.
function readChain(line: string) {
  const nodes: { id: string; label?: string }[] = [];
  const edges: DiagramEdge[] = [];
  let node = readNode(line);
  if (!node) return { nodes, edges };
  nodes.push(node);
  for (;;) {
    const arrow = readArrow(node.rest);
    if (!arrow) break;
    const next = readNode(arrow.rest);
    if (!next) break;
    nodes.push(next);
    edges.push({ from: node.id, to: next.id, label: arrow.label });
    node = next;
  }
  return { nodes, edges };
}

const edgeKey = (e: DiagramEdge) => `${e.from}\u0000${e.to}\u0000${e.label}`;

export function diagramChanges(before: string, after: string): DiagramChanges | null {
  const a = parseFlowchart(before);
  const b = parseFlowchart(after);
  if (!a || !b) return null;
  const was = new Map(a.nodes.map((n) => [n.id, n.label]));
  const now = new Map(b.nodes.map((n) => [n.id, n.label]));
  const oldEdges = new Set(a.edges.map(edgeKey));
  const newEdges = new Set(b.edges.map(edgeKey));
  return {
    removedNodes: a.nodes.filter((n) => !now.has(n.id)),
    addedNodes: b.nodes.filter((n) => !was.has(n.id)),
    renamedNodes: b.nodes.flatMap((n) => {
      const from = was.get(n.id);
      return from !== undefined && from !== n.label ? [{ id: n.id, from, to: n.label }] : [];
    }),
    removedEdges: a.edges.filter((e) => !newEdges.has(edgeKey(e))),
    addedEdges: b.edges.filter((e) => !oldEdges.has(edgeKey(e))),
  };
}

export const hasDiagramChanges = (c: DiagramChanges | null) => !!c && Object.values(c).some((list) => list.length > 0);

const block = (src: string) => `\`\`\`mermaid\n${src.trim()}\n\`\`\``;

export function diagramEditPrompt(before: string, after: string) {
  const c = diagramChanges(before, after);
  if (!c || !hasDiagramChanges(c))
    return `Here is the diagram as I want it. Change the code to match it.\n\n${block(after)}`;
  const was = new Map((parseFlowchart(before)?.nodes ?? []).map((n) => [n.id, n.label]));
  const now = new Map((parseFlowchart(after)?.nodes ?? []).map((n) => [n.id, n.label]));
  const removed = new Set(c.removedNodes.map((n) => n.id));
  const used = new Set<DiagramEdge>();
  const lines = [
    ...c.removedNodes.map((n) => `Remove step: ${n.label}`),
    ...c.addedNodes.map((n) => {
      const into = c.addedEdges.find((e) => e.to === n.id && !used.has(e));
      if (!into) return `New step: ${n.label}`;
      used.add(into);
      return `New step: ${n.label}, after ${now.get(into.from)}`;
    }),
    ...c.renamedNodes.map((r) => `Rename step: "${r.from}" to "${r.to}"`),
    ...c.removedEdges
      .filter((e) => !removed.has(e.from) && !removed.has(e.to))
      .map((e) => `Remove link: ${was.get(e.from)} to ${was.get(e.to)}${e.label ? ` (${e.label})` : ''}`),
    ...c.addedEdges
      .filter((e) => !used.has(e))
      .map((e) => `New link: ${now.get(e.from)} to ${now.get(e.to)}${e.label ? ` (${e.label})` : ''}`),
  ];
  return `I edited the diagram. Change the code to match:\n${lines.map((l) => `- ${l}`).join('\n')}\n\n${block(after)}`;
}

export function diagramSummary(src: string) {
  const labels = (parseFlowchart(src)?.nodes ?? [])
    .slice(0, 3)
    .map((n) => n.label.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return labels.length ? labels.join(' → ') : 'Mermaid diagram';
}
