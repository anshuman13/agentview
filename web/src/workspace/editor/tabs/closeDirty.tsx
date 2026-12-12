import { useState } from 'react';
import { useStore } from '../../../app/store';
import { Confirm, toast, type ConfirmRequest } from '../../../ui';
import { bufferKey, getBuffer, setBuffer } from '../buffers';
import { saveBuffer } from '../save/saveActions';
import { saveAs } from './saveAs';
import { isUntitled, tabName } from './tabs';

// An untitled file asks for its path first; its tab closes after, so it does not reopen at the new path.
function saveKey(chat: string, key: string) {
  const path = key.slice(chat.length + 1);
  const b = getBuffer(key);
  return isUntitled(path) && b ? saveAs(chat, path, b.text, b.from, false) : saveBuffer(key);
}

// Closing files with unsaved text asks Save, Don't Save or Cancel; close runs once the files are saved or dropped.
// Null when nothing is dirty: close at once.
function closeRequest(chat: string, paths: string[], close: () => void): ConfirmRequest | null {
  const keys = paths.map((p) => bufferKey(chat, p)).filter((k) => getBuffer(k));
  if (!keys.length) return null;
  const name = keys.length === 1 ? tabName(keys[0].slice(chat.length + 1)) : `${keys.length} files`;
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
      const saved = [];
      for (const k of keys) saved.push(await saveKey(chat, k));
      if (saved.every(Boolean)) close();
      else if (saved.includes(false)) toast('Not saved: the file changed on disk or could not be written');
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
