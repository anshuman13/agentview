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

// Selected lines of a text, 1-based and inclusive.
export type LineSpan = { from: number; to: number };
const hit = (spans: LineSpan[], n: number) => spans.some((s) => n >= s.from && n <= s.to);

// A block's lines with the k-th removed line picked with the k-th added line, extra removed lines with the last added
// line, and removed lines alone picked as `alone` says.
function pairBlock(removed: string[], added: { text: string; picked: boolean }[], alone: boolean) {
  const out: { mark: string; text: string; picked: boolean }[] = [];
  for (let k = 0; k < Math.max(removed.length, added.length); k++) {
    const pair = added[Math.min(k, added.length - 1)];
    if (k < removed.length) out.push({ mark: '-', text: removed[k], picked: pair ? pair.picked : alone });
    if (k < added.length) out.push({ mark: '+', ...added[k] });
  }
  return out;
}

// The diff of base against target, each change marked picked when it touches the selected lines of target; a
// block of only removed lines goes with the target line above or below it.
function pickLines(base: string, target: string, spans: LineSpan[]) {
  const diff = fileDiff(base, target);
  const out: { mark: string; text: string; picked: boolean }[] = [];
  let now = 0;
  for (let i = 0; i < diff.length; ) {
    const [mark, text] = diff[i];
    if (mark === ' ') {
      out.push({ mark, text, picked: false });
      now++;
      i++;
      continue;
    }
    const removed: string[] = [];
    const added: { text: string; picked: boolean }[] = [];
    for (; i < diff.length && diff[i][0] !== ' '; i++) {
      if (diff[i][0] === '-') removed.push(diff[i][1]);
      else added.push({ text: diff[i][1], picked: hit(spans, now + added.length + 1) });
    }
    out.push(...pairBlock(removed, added, hit(spans, now) || hit(spans, now + 1)));
    now += added.length;
  }
  return out;
}

// base with only the changes toward target on the selected lines of target applied (Stage Selected Ranges).
export const applyLines = (base: string, target: string, spans: LineSpan[]) =>
  pickLines(base, target, spans)
    .filter((l) => l.mark === ' ' || (l.mark === '+') === l.picked)
    .map((l) => l.text)
    .join('\n');

// target with the changes from base on its selected lines taken back (Revert and Unstage Selected Ranges).
export const revertLines = (base: string, target: string, spans: LineSpan[]) =>
  pickLines(base, target, spans)
    .filter((l) => l.mark === ' ' || (l.mark === '-') === l.picked)
    .map((l) => l.text)
    .join('\n');

// The selected lines of target as lines of base: unchanged lines map across, removed lines of base go with the target
// line above or below them, added lines of target have none.
export function mapLines(base: string, target: string, spans: LineSpan[]): LineSpan[] {
  const out: LineSpan[] = [];
  const add = (n: number) => {
    const last = out[out.length - 1];
    if (last && last.to === n - 1) last.to = n;
    else out.push({ from: n, to: n });
  };
  let was = 0;
  let now = 0;
  for (const [mark] of fileDiff(base, target)) {
    if (mark === '+') now++;
    else if (mark === '-') {
      was++;
      if (hit(spans, now) || hit(spans, now + 1)) add(was);
    } else {
      was++;
      now++;
      if (hit(spans, now)) add(was);
    }
  }
  return out;
}
