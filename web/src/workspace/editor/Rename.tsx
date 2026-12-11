import { useState, type MutableRefObject } from 'react';
import { ChangeSet, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { TsRenameFile } from '../../../../shared/protocol';
import { getState } from '../../app/store';
import { Confirm, type ConfirmRequest, cssVars, TextField, toast } from '../../ui';
import { errText } from '../../../../shared/util';
import { FILES_CHANGED, fileRequest } from '../fileApi';
import { bufferKey, getBuffer, setBuffer } from './buffers';
import { formatTarget } from './format';
import { getGroups, getTabs } from './tabStore';
import { offsetOf, requestTs, tsRename, tsViews } from './tsClient';

const changesOf = (doc: Text, f: TsRenameFile) =>
  ChangeSet.of(
    f.edits.map((e) => ({
      from: offsetOf(doc, e.line, e.col),
      to: offsetOf(doc, e.endLine, e.endCol),
      insert: e.insert,
    })),
    doc.length,
  );
const renamed = (text: string, f: TsRenameFile) => {
  const doc = Text.of(text.split('\n'));
  return changesOf(doc, f).apply(doc).toString();
};
const pathOf = (view: EditorView) => view.state.facet(formatTarget)?.path;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function readFile(path: string, chat?: string) {
  const r = await fileRequest(path, undefined, chat);
  if (!r.ok) throw new Error(`Could not read ${path}`);
  return (await r.json()) as { content: string; mtime?: number };
}

// Unsaved text of an open tab that is not mounted: its buffer, else the file on disk, with the edits applied.
async function renameBuffer(f: TsRenameFile, readChat?: string) {
  const key = bufferKey(getState().session.id, f.path);
  const buffer = getBuffer(key);
  const d = buffer ? null : await readFile(f.path, readChat);
  setBuffer(key, {
    text: renamed(buffer?.text ?? d?.content ?? '', f),
    mtime: buffer?.mtime ?? d?.mtime,
    from: buffer?.from ?? readChat,
  });
}

async function renameOnDisk(f: TsRenameFile, readChat?: string) {
  const d = await readFile(f.path, readChat);
  const r = await fileRequest(f.path, { method: 'PUT', body: renamed(d.content, f) }, readChat, { mtime: d.mtime });
  if (!r.ok) throw new Error(`Could not write ${f.path}`);
}

// A mounted view takes the edits as one undo step; another open file gets them as unsaved text; a file not open is
// written through the file route.
async function applyRename(files: TsRenameFile[], unopened: Set<string>, readChat?: string) {
  const failed: string[] = [];
  for (const f of files) {
    const view = [...tsViews].find((v) => pathOf(v) === f.path);
    try {
      if (view) view.dispatch({ changes: changesOf(view.state.doc, f), userEvent: 'input.rename' });
      else if (unopened.has(f.path)) await renameOnDisk(f, readChat);
      else await renameBuffer(f, readChat);
    } catch {
      failed.push(f.path);
    }
  }
  if (unopened.size) window.dispatchEvent(new Event(FILES_CHANGED));
  const edits = files.reduce((n, f) => n + f.edits.length, 0);
  toast(
    `Renamed ${plural(edits, 'occurrence')} in ${plural(files.length, 'file')}${failed.length ? `, failed in ${failed.join(', ')}` : ''}`,
    { tone: failed.length ? 'err' : 'default' },
  );
}

// F2's inline input under the symbol: Enter renames it everywhere tsserver finds it. Files that are not open are
// written only after a Confirm naming them and their edit counts.
export function Rename({ viewRef }: { viewRef: MutableRefObject<EditorView | null> }) {
  const target = tsRename.use();
  if (!target || target.view !== viewRef.current) return null;
  return <RenameInput key={target.from} {...target} />;
}

function RenameInput({ view, from, name }: { view: EditorView; from: number; name: string }) {
  const [text, setText] = useState(name);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const at = view.coordsAtPos(from);
  const close = () => {
    tsRename.set(null);
    view.focus();
  };
  const submit = async () => {
    const to = text.trim();
    if (!to || to === name) return close();
    const r = await requestTs(view, 'rename', from, undefined, undefined, to);
    if (!r || !('rename' in r)) {
      toast(r && 'error' in r ? r.error : 'Rename failed', { tone: 'err' });
      return close();
    }
    const readChat = view.state.facet(formatTarget)?.chat;
    const chat = getState().session.id;
    const open = new Set([...getTabs().files, ...getGroups().other.tabs.files]);
    const mounted = new Set([...tsViews].map(pathOf));
    const unopened = new Set(
      r.rename.map((f) => f.path).filter((p) => !mounted.has(p) && !open.has(p) && !getBuffer(bufferKey(chat, p))),
    );
    const run = () => applyRename(r.rename, unopened, readChat).catch((e) => toast(errText(e), { tone: 'err' }));
    if (!unopened.size) {
      await run();
      return close();
    }
    const edits = r.rename.reduce((n, f) => n + f.edits.length, 0);
    setAsk({
      title: `Rename '${name}' to '${to}'?`,
      detail: `${plural(edits, 'edit')} in ${plural(r.rename.length, 'file')}. Files that are not open are saved at once.`,
      body: (
        <ul className="ex-replace-files">
          {r.rename.map((f) => (
            <li key={f.path}>
              {f.path} <span className="small">({f.edits.length})</span>
            </li>
          ))}
        </ul>
      ),
      action: 'Rename',
      icon: 'edit',
      run,
    });
  };
  if (ask) return <Confirm {...ask} onClose={close} />;
  if (!at) return null;
  return (
    <div className="cd-rename" style={cssVars({ '--x': `${at.left}px`, '--y': `${at.bottom + 2}px` })}>
      <TextField
        bare
        autoFocus
        value={text}
        aria-label="Rename Symbol"
        onFocus={(e) => e.target.select()}
        onBlur={() => !ask && close()}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit();
          else return;
          e.preventDefault();
        }}
      />
      <span className="small muted">Enter to Rename</span>
    </div>
  );
}
