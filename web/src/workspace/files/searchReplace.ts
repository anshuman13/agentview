import { isolateHistory } from '@codemirror/commands';
import { replaceIn, replaceLines, searchRegex } from '../../../../shared/text/searchQuery';
import { fileRequest } from '../fileApi';
import { bufferKey, getBuffer, setBuffer } from '../editor/buffers';
import { detectEol, withEol } from '../editor/save/eol';
import { formatEdits } from '../editor/save/format';
import { viewOf } from '../editor/sharedDoc';
import type { SearchInput } from './SearchForm';

// One file to replace in: every match (lines null) or only those on the listed lines.
export type ReplaceTarget = { path: string; lines: number[] | null };

const regexOf = (s: SearchInput) => {
  const re = searchRegex(s.q, s);
  if ('error' in re) throw new Error(re.error);
  return re;
};

export function replacedText(text: string, t: ReplaceTarget, s: SearchInput) {
  const re = regexOf(s);
  return t.lines ? replaceLines(text, re, s.replace, s.regex, t.lines) : replaceIn(text, re, s.replace, s.regex);
}

// Sets a buffer's text, as one undo step when its editor is shown; false when the file has no unsaved buffer.
function setBufferText(key: string, to: string) {
  const b = getBuffer(key);
  if (!b) return false;
  const view = viewOf(key);
  if (view && view.state.doc.toString() === b.text)
    view.dispatch({
      changes: formatEdits(b.text, to),
      userEvent: 'input.replace',
      annotations: isolateHistory.of('full'),
    });
  else setBuffer(key, { ...b, text: to });
  return true;
}

// One file's text before and after a replace: a buffer (key) or a file written to disk, with the mtime it left.
type Change = { path: string; before: string; after: string; key?: string; mtime?: number };
const undoStack: Change[][] = [];
const UNDO_LIMIT = 20;
export const canUndoReplace = () => undoStack.length > 0;

// Replaces in each target once: unsaved buffers in place (stay dirty), other files read and written. Each replace is
// one step on the undo stack.
export async function replaceInFiles(targets: ReplaceTarget[], s: SearchInput, chat: string) {
  regexOf(s);
  let done = 0;
  const skipped: string[] = [];
  const step: Change[] = [];
  for (const t of targets) {
    const key = bufferKey(chat, t.path);
    const b = getBuffer(key);
    if (b) {
      const after = replacedText(b.text, t, s);
      setBufferText(key, after);
      step.push({ path: t.path, before: b.text, after, key });
      done++;
      continue;
    }
    const d = (await (await fileRequest(t.path)).json()) as { content?: string; mtime?: number };
    const before = d.content ?? '';
    const next = replacedText(before, t, s);
    if (next === before) continue;
    const after = withEol(next, detectEol(before));
    const r = await fileRequest(t.path, { method: 'PUT', body: after }, undefined, { mtime: d.mtime });
    if (!r.ok) {
      skipped.push(t.path);
      continue;
    }
    const { mtime } = (await r.json().catch(() => ({}))) as { mtime?: number };
    step.push({ path: t.path, before, after, mtime });
    done++;
  }
  if (step.length) undoStack.push(step);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  return { done, skipped };
}

// Puts back the last replace: buffers still holding the replaced text are set back, and files are written back only
// if unchanged on disk since (the PUT carries the replace's mtime, so a later write answers 409). Changed ones are skipped.
export async function undoReplace() {
  const step = undoStack.pop();
  if (!step) return null;
  let restored = 0;
  const skipped: string[] = [];
  for (const c of step) {
    if (c.key) {
      if (getBuffer(c.key)?.text === c.after && setBufferText(c.key, c.before)) restored++;
      else skipped.push(c.path);
      continue;
    }
    const r = await fileRequest(c.path, { method: 'PUT', body: c.before }, undefined, { mtime: c.mtime });
    if (!r.ok) {
      skipped.push(c.path);
      continue;
    }
    restored++;
    // An earlier replace that left this text can still be undone after this one.
    const { mtime } = (await r.json().catch(() => ({}))) as { mtime?: number };
    for (const older of undoStack.flat()) if (older.path === c.path && older.after === c.before) older.mtime = mtime;
  }
  return { restored, skipped };
}

// The right side of a replace preview compare tab: the file's text after the replace a result line would make.
export const PREVIEW_SUFFIX = ' (Replace Preview)';
const previews = new Map<string, (text: string) => string>();
export function previewPath(t: ReplaceTarget, s: SearchInput) {
  const path = t.path + PREVIEW_SUFFIX;
  previews.set(path, (text) => replacedText(text, t, s));
  return path;
}
export const previewOf = (path: string) => previews.get(path);
