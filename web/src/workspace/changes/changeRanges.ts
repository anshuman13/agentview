import { fileDiff } from '../../../../shared/text/lineDiff';

export type ChangeKind = 'add' | 'modify' | 'delete';
// A change against HEAD in the editor's lines (1-based, inclusive). A deletion sits on the line above the removed
// lines, or on line 1 with `top` when they were at the start. `old` is the HEAD text, `block` the revertBlock index.
export type ChangeRange = { kind: ChangeKind; from: number; to: number; old: string[]; block: number; top?: boolean };

export function changeRanges(original: string, content: string): ChangeRange[] {
  const out: ChangeRange[] = [];
  let line = 0;
  let open: { start: number; added: number; old: string[] } | null = null;
  const close = () => {
    if (!open) return;
    const { start, added, old } = open;
    const block = out.length;
    if (!added)
      out.push({
        kind: 'delete',
        from: Math.max(start - 1, 1),
        to: Math.max(start - 1, 1),
        old,
        block,
        top: start === 1 || undefined,
      });
    else out.push({ kind: old.length ? 'modify' : 'add', from: start, to: start + added - 1, old, block });
    open = null;
  };
  for (const [mark, text] of fileDiff(original, content)) {
    if (mark === ' ') {
      close();
      line++;
      continue;
    }
    open ??= { start: line + 1, added: 0, old: [] };
    if (mark === '+') {
      open.added++;
      line++;
    } else open.old.push(text);
  }
  close();
  return out;
}

// The next (dir 1) or previous change from a line, wrapping around the file.
export function stepChange(ranges: ChangeRange[], line: number, dir: 1 | -1): ChangeRange | null {
  if (!ranges.length) return null;
  if (dir === 1) return ranges.find((r) => r.from > line) ?? ranges[0];
  return [...ranges].reverse().find((r) => r.to < line) ?? ranges[ranges.length - 1];
}
