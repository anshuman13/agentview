// A merge conflict block by 1-based line: `<<<<<<<` at start, an optional diff3 `|||||||` base, `=======` at sep and
// `>>>>>>>` at end.
export type ConflictBlock = { start: number; base: number | null; sep: number; end: number };
export type Resolution = 'current' | 'incoming' | 'both';

// The complete conflict blocks in a text; a block missing its `=======` or `>>>>>>>` is ignored.
export function conflictBlocks(text: string): ConflictBlock[] {
  const blocks: ConflictBlock[] = [];
  let open: { start: number; base: number | null; sep: number | null } | null = null;
  text.split('\n').forEach((line, i) => {
    const n = i + 1;
    if (line.startsWith('<<<<<<<')) open = { start: n, base: null, sep: null };
    else if (!open) return;
    else if (line.startsWith('|||||||') && open.sep === null) open.base = n;
    else if (line.startsWith('=======') && open.sep === null) open.sep = n;
    else if (line.startsWith('>>>>>>>') && open.sep !== null) {
      blocks.push({ start: open.start, base: open.base, sep: open.sep, end: n });
      open = null;
    }
  });
  return blocks;
}

// The lines that replace a block: its current half, its incoming half, or both in that order.
export function resolvedLines(lines: string[], block: ConflictBlock, choice: Resolution): string[] {
  const current = lines.slice(block.start, (block.base ?? block.sep) - 1);
  const incoming = lines.slice(block.sep, block.end - 1);
  return choice === 'current' ? current : choice === 'incoming' ? incoming : [...current, ...incoming];
}
