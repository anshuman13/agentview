import { useEffect, useRef, useState } from 'react';
import { Confirm, Overlay, TextField, toast } from '../../../ui';
import { createStore } from '../../../ui/hooks/createStore';
import { FILES_CHANGED, fileRequest } from '../../fileApi';
import { bufferKey, setBuffer } from '../buffers';
import { eolOf, withEol } from '../save/eol';
import { isUntitled, tabName } from './tabs';
import { getTabs, swapPath } from './tabStore';

// Save As asks for a path in a quick input; a file already there asks before it is replaced.
type Ask = { from: string; chat?: string; done: (to: string | null) => void };
const asking = createStore<Ask | null>(null);

// The input starts in the file's folder; an untitled file starts in the folder of the last file tab.
function startPath(from: string) {
  const real = isUntitled(from) ? [...getTabs().files].reverse().find((f) => !isUntitled(f)) : from;
  const folder = real?.includes('/') ? real.slice(0, real.lastIndexOf('/') + 1) : '';
  return isUntitled(from) ? folder : folder + tabName(from);
}

const exists = (path: string, chat?: string) =>
  fileRequest(path, undefined, chat)
    .then((r) => r.json())
    .then((d: { mtime?: number }) => Boolean(d.mtime))
    .catch(() => false);

const askPath = (from: string, chat?: string) =>
  new Promise<string | null>((done) => {
    asking.get()?.done(null);
    asking.set({ from, chat, done });
  });

// Writes the text at a path picked in the quick input; with swap the tab reopens at the new path.
// Null when the input was cancelled.
export async function saveAs(chat: string, from: string, text: string, readChat?: string, swap = true) {
  const to = await askPath(from, readChat);
  if (!to) return null;
  const r = await fileRequest(to, { method: 'PUT', body: withEol(text, eolOf(from)) }, readChat, { force: true }).catch(
    () => null,
  );
  if (!r?.ok) {
    const reply = (await r?.json().catch(() => null)) as { error?: string } | null;
    toast(`Not saved: ${reply?.error ?? 'the file could not be written'}`);
    return false;
  }
  setBuffer(bufferKey(chat, from), null);
  if (swap) swapPath(from, to);
  window.dispatchEvent(new Event(FILES_CHANGED));
  return true;
}

export function SaveAsInput() {
  const ask = asking.use();
  return ask ? <PathInput key={ask.from} ask={ask} /> : null;
}

function PathInput({ ask }: { ask: Ask }) {
  const [path, setPath] = useState(() => startPath(ask.from));
  const [replace, setReplace] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const finish = (to: string | null) => {
    asking.set(null);
    ask.done(to);
  };
  const submit = async () => {
    const to = path.trim().replace(/^\.?\/+/, '');
    if (!to || to.endsWith('/')) return;
    if (await exists(to, ask.chat)) setReplace(to);
    else finish(to);
  };
  if (replace)
    return (
      <Confirm
        title={`${tabName(replace)} already exists. Replace it?`}
        detail={`${replace} is overwritten with this text.`}
        action="Replace"
        run={async () => finish(replace)}
        onClose={() => asking.get() === ask && finish(null)}
      />
    );
  return (
    <Overlay label="Save As" className="switcher" onClose={() => finish(null)}>
      <TextField
        bare
        ref={input}
        value={path}
        placeholder="Path to save to"
        aria-label="Save As"
        onChange={(e) => setPath(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') finish(null);
          else if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit();
          else return;
          e.preventDefault();
        }}
      />
      <p className="muted small pick-note">
        Save {tabName(ask.from)} as a file in the project: Enter saves, Esc cancels
      </p>
    </Overlay>
  );
}
