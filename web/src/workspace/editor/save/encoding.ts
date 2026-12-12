import type { EditorView } from '@codemirror/view';
import { type Encoding, isEncoding } from '../../../../../shared/protocol';
import { toast } from '../../../ui';
import { createStore } from '../../../ui/hooks/createStore';
import { FILES_CHANGED } from '../../fileApi';
import { bufferKeys } from '../buffers';
import { type FileContent, contentOf, projectConfig, resolveEncoding } from '../config/projectConfig';

// Each file's encoding as the server read it, the one picked in Reopen with Encoding (asked for on every read), and
// the one picked in Save with Encoding (marks the file dirty, written on the next save).
export const readEncodings = createStore<ReadonlyMap<string, Encoding>>(new Map());
const reopened = new Map<string, Encoding>();
export const encodingPicks = createStore<ReadonlyMap<string, Encoding>>(new Map());
export const encodingPick = createStore<null | 'menu' | 'reopen' | 'save'>(null);

const setRead = (path: string, enc: Encoding) => {
  if (readEncodings.get().get(path) !== enc) readEncodings.set(new Map(readEncodings.get()).set(path, enc));
};
const contents = new Map<string, FileContent>();
export const noteEncoding = (path: string, enc: unknown, text?: string) => {
  if (!isEncoding(enc)) return;
  contents.set(path, text === undefined ? 'other' : contentOf(text));
  setRead(path, enc);
};
export const readEncoding = (path: string) => reopened.get(path);

const resolved = (path: string) => {
  const p = projectConfig(path);
  return resolveEncoding({
    picked: encodingPicks.get().get(path) ?? reopened.get(path),
    read: readEncodings.get().get(path),
    content: contents.get(path),
    project: p.encoding,
    projectFrom: p.from.encoding,
  });
};
export const encodingOf = (path: string): Encoding => resolved(path).encoding;
export const encodingFrom = (path: string) => resolved(path).from;
export const encodingChanged = (path: string) => encodingPicks.get().has(path);

// The encoding to write with; a Save with Encoding pick becomes the file's encoding.
export function writeEncoding(path: string) {
  const enc = encodingOf(path);
  if (encodingPicks.get().has(path)) {
    setRead(path, enc);
    contents.set(path, 'other');
    const next = new Map(encodingPicks.get());
    next.delete(path);
    encodingPicks.set(next);
    reopened.delete(path);
  }
  return enc;
}

export function saveWithEncoding(path: string, enc: Encoding) {
  encodingPicks.set(new Map(encodingPicks.get()).set(path, enc));
}

// Reads the file again in the picked encoding; unsaved text would be lost, so a dirty file is left alone.
export function reopenWithEncoding(path: string, enc: Encoding) {
  if (bufferKeys().some((k) => k.endsWith(`\n${path}`))) {
    toast('Save or revert the file before reopening it with another encoding');
    return;
  }
  reopened.set(path, enc);
  window.dispatchEvent(new Event(FILES_CHANGED));
}

export const changeEncoding = (_view: EditorView) => {
  encodingPick.set('menu');
  return true;
};
