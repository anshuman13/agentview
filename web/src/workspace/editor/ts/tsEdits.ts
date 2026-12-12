import { Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { TsFileEdits } from '../../../../../shared/protocol';
import { getState } from '../../../app/store';
import { FILES_CHANGED, fileRequest } from '../../fileApi';
import { bufferKey, getBuffer, setBuffer } from '../buffers';
import { detectEol, readEol, withEol } from '../save/eol';
import { formatTarget } from '../save/format';
import { getGroups, getTabs } from '../tabs/tabStore';
import { changesOf, tsViews } from './tsClient';

const edited = (text: string, f: TsFileEdits) => {
  const doc = Text.of(text.split('\n'));
  return changesOf(doc, f).apply(doc).toString();
};
export const pathOf = (view: EditorView) => view.state.facet(formatTarget)?.path;
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function readFile(path: string, chat?: string) {
  const r = await fileRequest(path, undefined, chat);
  if (!r.ok) throw new Error(`Could not read ${path}`);
  return (await r.json()) as { content: string; mtime?: number };
}

// Unsaved text of an open tab that is not mounted: its buffer, else the file on disk, with the edits applied.
async function editBuffer(f: TsFileEdits, readChat?: string) {
  const key = bufferKey(getState().session.id, f.path);
  const buffer = getBuffer(key);
  const d = buffer ? null : await readFile(f.path, readChat);
  setBuffer(key, {
    text: buffer ? edited(buffer.text, f) : readEol(f.path, edited(d?.content ?? '', f)),
    mtime: buffer?.mtime ?? d?.mtime,
    from: buffer?.from ?? readChat,
  });
}

async function editOnDisk(f: TsFileEdits, readChat?: string) {
  const d = await readFile(f.path, readChat);
  const r = await fileRequest(
    f.path,
    { method: 'PUT', body: withEol(edited(d.content, f), detectEol(d.content)) },
    readChat,
    { mtime: d.mtime },
  );
  if (!r.ok) throw new Error(`Could not write ${f.path}`);
}

// The files of an edit that are neither mounted, open in a tab, nor holding unsaved text.
export function unopenedOf(files: TsFileEdits[]) {
  const chat = getState().session.id;
  const open = new Set([...getTabs().files, ...getGroups().other.tabs.files]);
  const mounted = new Set([...tsViews].map(pathOf));
  return new Set(
    files.map((f) => f.path).filter((p) => !mounted.has(p) && !open.has(p) && !getBuffer(bufferKey(chat, p))),
  );
}

// A mounted view takes the edits as one undo step; another open file gets them as unsaved text; a file not open is
// written through the file route. Answers the paths that failed.
export async function applyTsEdits(
  files: TsFileEdits[],
  unopened: Set<string>,
  readChat?: string,
  userEvent = 'input',
) {
  const failed: string[] = [];
  for (const f of files) {
    const view = [...tsViews].find((v) => pathOf(v) === f.path);
    try {
      if (view) view.dispatch({ changes: changesOf(view.state.doc, f), userEvent });
      else if (unopened.has(f.path)) await editOnDisk(f, readChat);
      else await editBuffer(f, readChat);
    } catch {
      failed.push(f.path);
    }
  }
  if (unopened.size) window.dispatchEvent(new Event(FILES_CHANGED));
  return failed;
}
