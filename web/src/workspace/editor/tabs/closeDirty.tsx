import { useState } from 'react';
import { useStore } from '../../../app/store';
import { Confirm, toast, type ConfirmRequest } from '../../../ui';
import { FILES_CHANGED, fileRequest } from '../../fileApi';
import { bufferKey, bufferKeys, getBuffer, setBuffer } from '../buffers';
import { requestFormat } from '../format';
import { formatOnSave } from '../settings';

async function saveBuffer(key: string, format = false) {
  const b = getBuffer(key);
  if (!b) return true;
  const path = key.slice(key.indexOf('\n') + 1);
  const reply = format ? await requestFormat(path, b.text, b.from) : null;
  const text = reply && 'text' in reply ? reply.text : b.text;
  const r = await fileRequest(path, { method: 'PUT', body: text }, b.from, { mtime: b.mtime }).catch(() => null);
  if (r?.ok) setBuffer(key, null);
  return Boolean(r?.ok);
}

// Save All (Alt+Cmd+S): writes every file with unsaved text, formatted first when Format on save is on.
export async function saveAll() {
  const keys = bufferKeys();
  const saved = await Promise.all(keys.map((k) => saveBuffer(k, formatOnSave.get())));
  const failed = saved.filter((ok) => !ok).length;
  if (failed) toast(`Not saved: ${failed} of ${keys.length} files changed on disk or could not be written`);
  if (keys.length) window.dispatchEvent(new Event(FILES_CHANGED));
}

// Closing files with unsaved text asks Save, Don't Save or Cancel; close runs once the files are saved or dropped.
// Null when nothing is dirty: close at once.
function closeRequest(chat: string, paths: string[], close: () => void): ConfirmRequest | null {
  const keys = paths.map((p) => bufferKey(chat, p)).filter((k) => getBuffer(k));
  if (!keys.length) return null;
  const name =
    keys.length === 1
      ? keys[0]
          .slice(keys[0].lastIndexOf('/') + 1)
          .split('\n')
          .pop()
      : `${keys.length} files`;
  return {
    title: `Save the changes to ${name}?`,
    detail: 'Your changes are lost if you do not save them.',
    action: 'Save',
    icon: 'save',
    neutral: true,
    extra: {
      label: "Don't Save",
      run: async () => {
        for (const k of keys) setBuffer(k, null);
        close();
      },
    },
    run: async () => {
      const saved = await Promise.all(keys.map((k) => saveBuffer(k)));
      if (saved.every(Boolean)) close();
      else toast('Not saved: the file changed on disk or could not be written');
    },
  };
}

// guard(paths, close) closes at once, or after the Save / Don't Save / Cancel dialog it renders.
export function useCloseGuard() {
  const chat = useStore((s) => s.session.id);
  const [ask, setAsk] = useState<ConfirmRequest | null>(null);
  const guard = (paths: string[], close: () => void) => {
    const req = closeRequest(chat, paths, close);
    if (req) setAsk(req);
    else close();
  };
  return { guard, dialog: ask && <Confirm {...ask} onClose={() => setAsk(null)} /> };
}
