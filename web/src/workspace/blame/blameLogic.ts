import type { ChangeSet, Text } from '@codemirror/state';
import type { BlameCommit, GitBlame } from '../../../../shared/protocol';
import { age } from '../graph/GraphRow';

// git blame's hash for lines changed in the working tree; edits in the editor get it too.
export const UNCOMMITTED = '0'.repeat(40);

// The hash of each line, index 0 for line 1; lines past the blame are uncommitted.
export function lineHashes(blame: GitBlame, lines: number): string[] {
  const out = new Array<string>(lines).fill(UNCOMMITTED);
  for (const h of blame.hunks)
    for (let i = 0; i < h.count && h.start - 1 + i < lines; i++) out[h.start - 1 + i] = h.hash;
  return out;
}

// The number of `line` in `hash`, the commit that blamed it; undefined when the blame has no such run.
export function origLine(blame: GitBlame, hash: string, line: number) {
  const h = blame.hunks.find((x) => x.hash === hash && line >= x.start && line < x.start + x.count);
  return h && h.orig + line - h.start;
}

// Moves the per-line hashes through an edit: the lines a change touches become uncommitted, the rest keep their
// commit. Whole lines inserted at a line start leave that line's commit alone.
export function mapLines(hashes: string[], changes: ChangeSet, before: Text, after: Text): string[] {
  const parts: { at: number; drop: number; add: number }[] = [];
  changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const a = before.lineAt(fromA);
    const wholeLines =
      fromA === toA && fromA === a.from && inserted.length > 0 && inserted.sliceString(inserted.length - 1) === '\n';
    if (wholeLines) parts.push({ at: a.number - 1, drop: 0, add: inserted.lines - 1 });
    else {
      const drop = before.lineAt(toA).number - a.number + 1;
      const add = after.lineAt(toB).number - after.lineAt(fromB).number + 1;
      parts.push({ at: a.number - 1, drop, add });
    }
  });
  const out = hashes.slice();
  for (const p of parts.reverse()) out.splice(p.at, p.drop, ...new Array<string>(p.add).fill(UNCOMMITTED));
  return out;
}

const NOT_YET = 'Not committed yet';

export const isMe = (c: BlameCommit, me?: string) => Boolean(me) && c.email.toLowerCase() === me?.toLowerCase();

// The inline text at the end of the cursor line: "you, 2d · subject".
export function inlineLabel(hash: string, blame: GitBlame, now = Date.now()): string {
  const c = blame.commits[hash];
  if (hash === UNCOMMITTED || !c) return NOT_YET;
  return `${isMe(c, blame.me) ? 'you' : c.author}, ${age(c.at, now)} · ${c.subject}`;
}

// Age tint of a gutter line, 0 (oldest) to 4 (newest), spread over the file's own commits.
export function heat(at: number, oldest: number, newest: number): number {
  if (newest <= oldest) return 4;
  return Math.round(((at - oldest) / (newest - oldest)) * 4);
}

export function span(blame: GitBlame): [number, number] {
  const times = Object.entries(blame.commits)
    .filter(([h]) => h !== UNCOMMITTED)
    .map(([, c]) => c.at);
  return times.length ? [Math.min(...times), Math.max(...times)] : [0, 0];
}

// The recent change line above a file: the newest commit among its lines and how many people wrote them.
export function recentChange(blame: GitBlame, hashes: string[], now = Date.now()): string | null {
  const commits = [...new Set(hashes)].flatMap((h) =>
    h !== UNCOMMITTED && blame.commits[h] ? [blame.commits[h]] : [],
  );
  if (!commits.length) return null;
  const n = new Set(commits.map((c) => c.email.toLowerCase())).size;
  const authors = `${n} ${n === 1 ? 'author' : 'authors'}`;
  if (hashes.includes(UNCOMMITTED)) return `You, modified · ${authors}`;
  const newest = commits.reduce((a, b) => (b.at > a.at ? b : a));
  return `${isMe(newest, blame.me) ? 'You' : newest.author}, ${age(newest.at, now)} · ${authors}`;
}
