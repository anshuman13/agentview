import { isolateHistory } from '@codemirror/commands';
import { replaceIn, replaceLines, searchRegex } from '../../../../shared/text/searchQuery';
import { fileRequest } from '../fileApi';
import { bufferKey, getBuffer, setBuffer } from '../editor/buffers';
import { detectEol, withEol } from '../editor/eol';
import { formatEdits } from '../editor/format';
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

// Unsaved text gets the replace in its buffer (one undo step in a shown editor) and stays dirty.
function replaceInBuffer(key: string, next: (text: string) => string) {
  const b = getBuffer(key);
  if (!b) return false;
  const to = next(b.text);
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

// Replaces in each target once: unsaved buffers in place, other files read and written.
export async function replaceInFiles(targets: ReplaceTarget[], s: SearchInput, chat: string) {
  regexOf(s);
  let done = 0;
  const skipped: string[] = [];
  for (const t of targets) {
    if (replaceInBuffer(bufferKey(chat, t.path), (text) => replacedText(text, t, s))) {
      done++;
      continue;
    }
    const d = (await (await fileRequest(t.path)).json()) as { content?: string; mtime?: number };
    const next = replacedText(d.content ?? '', t, s);
    if (next === d.content) continue;
    const r = await fileRequest(t.path, { method: 'PUT', body: withEol(next, detectEol(d.content ?? '')) }, undefined, {
      mtime: d.mtime,
    });
    if (r.ok) done++;
    else skipped.push(t.path);
  }
  return { done, skipped };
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
