import type { EditorView } from '@codemirror/view';
import { createStore } from '../../../ui/hooks/createStore';
import type { Eol } from '../commands';
import { projectConfig } from '../config/projectConfig';

// CRLF when more lines end with \r\n than with a bare \n; an empty or one-line file is LF.
export function detectEol(text: string): Eol {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  return crlf > lf ? 'CRLF' : 'LF';
}

export const withEol = (text: string, eol: Eol) =>
  eol === 'CRLF' ? text.replace(/\r?\n/g, '\r\n') : text.replace(/\r\n/g, '\n');

// Editor text always uses \n (CodeMirror normalizes it), so each file's line endings are kept per path: detected
// from the disk text when it is read, or picked in the status bar (Change End of Line Sequence) until the next write.
const onDisk = new Map<string, Eol>();
const read = new Set<string>();
// A file without line breaks (a new one) takes the project's files.eol or end_of_line.
const fallback = (path: string) => projectConfig(path).eol ?? 'LF';
export const eolPicks = createStore<ReadonlyMap<string, Eol>>(new Map());
export const eolPick = createStore(false);

export const eolKnown = (path: string) => read.has(path) || onDisk.has(path);
export const eolOf = (path: string) => eolPicks.get().get(path) ?? onDisk.get(path) ?? fallback(path);
// A picked EOL that differs from the file's on disk: the file has unsaved changes.
export const eolChanged = (path: string) => eolOf(path) !== (onDisk.get(path) ?? fallback(path));

// Disk text as the editor holds it, remembering the file's line endings.
export function readEol(path: string, text: string) {
  read.add(path);
  if (text.includes('\n')) onDisk.set(path, detectEol(text));
  else onDisk.delete(path);
  return withEol(text, 'LF');
}

// The text to write to a file, in its own or its picked line endings.
export function diskText(path: string, text: string) {
  const eol = eolOf(path);
  onDisk.set(path, eol);
  if (eolPicks.get().has(path)) {
    const next = new Map(eolPicks.get());
    next.delete(path);
    eolPicks.set(next);
  }
  return withEol(text, eol);
}

export function pickEol(path: string, eol: Eol) {
  eolPicks.set(new Map(eolPicks.get()).set(path, eol));
}

export const changeEol = (view: EditorView) => {
  if (!view.state.readOnly) eolPick.set(true);
  return true;
};
