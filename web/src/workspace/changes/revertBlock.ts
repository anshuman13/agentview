import { fileDiff, revertBlock } from '../../../../shared/text/lineDiff';
import { changeRanges, type ChangeRange } from './changeRanges';

export { revertBlock };

// The change block at a line of the new file, or of the removed lines shown above it; -1 for an unchanged line.
export function blockAt(original: string, content: string, line: number, removed: boolean): number {
  let block = -1;
  let inBlock = false;
  let now = 0;
  for (const [mark] of fileDiff(original, content)) {
    if (mark === ' ') {
      inBlock = false;
      now++;
      continue;
    }
    if (!inBlock) {
      block++;
      inBlock = true;
    }
    if (mark === '+') now++;
    if (mark === (removed ? '-' : '+') && (removed ? now + 1 : now) === line) return block;
  }
  return -1;
}

// The change block at a line of the original file; -1 for an unchanged line.
export function blockAtOld(original: string, content: string, line: number): number {
  let block = -1;
  let inBlock = false;
  let then = 0;
  for (const [mark] of fileDiff(original, content)) {
    if (mark === ' ') {
      inBlock = false;
      then++;
      continue;
    }
    if (!inBlock) {
      block++;
      inBlock = true;
    }
    if (mark === '-' && ++then === line) return block;
  }
  return -1;
}

// The index text with change block k (of the index against the working text) staged; the other blocks stay out.
export function stageBlock(index: string, work: string, k: number): string {
  const out: string[] = [];
  let block = -1;
  let inBlock = false;
  for (const [mark, text] of fileDiff(index, work)) {
    if (mark === ' ') {
      inBlock = false;
      out.push(text);
      continue;
    }
    if (!inBlock) {
      block++;
      inBlock = true;
    }
    if (mark === (block === k ? '+' : '-')) out.push(text);
  }
  return out.join('\n');
}

const overlaps = (a: ChangeRange, b: ChangeRange) =>
  a.from <= b.to && b.from <= a.to && (a.kind === 'delete') === (b.kind === 'delete');

// The index block under change block k of HEAD against the working text; -1 when that change is already staged.
export function indexBlock(head: string, index: string, work: string, k: number): number {
  const range = changeRanges(head, work)[k];
  if (!range) return -1;
  return changeRanges(index, work).find((r) => overlaps(r, range))?.block ?? -1;
}

// Each change block's HEAD lines, 0-based and half-open; an insertion is empty at the line it goes before.
function oldSpans(head: string, text: string) {
  const out: { from: number; to: number }[] = [];
  let then = 0;
  let open: { from: number; to: number } | null = null;
  for (const [mark] of fileDiff(head, text)) {
    if (mark === ' ') {
      open = null;
      then++;
      continue;
    }
    if (!open) {
      open = { from: then, to: then };
      out.push(open);
    }
    if (mark === '-') open.to = ++then;
  }
  return out;
}

// The block of HEAD against the index under change block k of HEAD against the working text; -1 when none of that
// change is staged. Reverting that block of the index (revertBlock(head, index, j)) unstages it.
export function stagedBlock(head: string, index: string, work: string, k: number): number {
  const span = oldSpans(head, work)[k];
  if (!span) return -1;
  return oldSpans(head, index).findIndex((s) => s.from === span.from || (s.from < span.to && span.from < s.to));
}
