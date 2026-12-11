import { isolateHistory } from '@codemirror/commands';
import { toast } from '../../ui';
import { createStore } from '../../ui/hooks/createStore';
import { FILES_CHANGED, fileRequest } from '../fileApi';
import { bufferKeys, editorsDirty, getBuffer, onBuffersChange, setBuffer } from './buffers';
import { addEditorCommands } from './commands';
import { formatEdits, requestFormat } from './format';
import { autoSave, fixAllOnSave, formatOnSave, organizeOnSave } from './settings';
import { viewOf } from './sharedDoc';
import { isUntitled } from './tabs/tabs';
import { applyFileEdits, type FileTarget, isTsFile, requestLintText, requestTsText } from './ts/tsApi';

// One save participant: turns the text into the text to write, or throws to be skipped.
export type SaveStep = { label: string; run: (text: string) => Promise<string> };

// The steps a save runs, in VS Code's order: code actions on save, then Format on save.
export function saveSteps(target: FileTarget, on: { organize: boolean; fixAll: boolean; format: boolean }) {
  const steps: SaveStep[] = [];
  if (on.organize && isTsFile(target.path))
    steps.push({
      label: 'Organize Imports',
      run: async (text) => {
        const r = await requestTsText(target, 'organizeImports', text);
        if (!r) throw new Error('TypeScript could not be reached');
        if ('error' in r) throw new Error(r.error);
        const mine = 'edits' in r ? r.edits.find((f) => f.path === target.path) : undefined;
        return mine?.edits.length ? applyFileEdits(text, mine) : text;
      },
    });
  if (on.fixAll)
    steps.push({
      label: 'Fix all',
      run: async (text) => {
        const r = await requestLintText(target, text);
        if (!r) throw new Error('the linter could not be reached');
        if ('error' in r) throw new Error(r.error);
        return r.fixed ?? text;
      },
    });
  if (on.format)
    steps.push({
      label: 'Format',
      run: async (text) => {
        const r = await requestFormat(target.path, text, target.chat);
        if ('error' in r && !r.none) throw new Error(r.error);
        return 'text' in r ? r.text : text;
      },
    });
  return steps;
}

export const settingsSteps = (target: FileTarget) =>
  saveSteps(target, { organize: organizeOnSave.get(), fixAll: fixAllOnSave.get(), format: formatOnSave.get() });

// Runs the steps in order, then writes; a failed step is reported and skipped, so the save still happens.
export async function savePipeline(
  text: string,
  steps: SaveStep[],
  write: (text: string) => Promise<boolean>,
  report: (msg: string) => void = (msg) => toast(msg),
) {
  let out = text;
  for (const step of steps) {
    try {
      out = await step.run(out);
    } catch (e) {
      report(`${step.label} failed: ${(e as Error).message}`);
    }
  }
  return write(out);
}

// Shows what the save steps changed in the buffer's mounted view as one undo step, if it still shows the old text.
export function applyToView(key: string, from: string, to: string) {
  const view = viewOf(key);
  if (from === to || !view || view.state.doc.toString() !== from) return;
  view.dispatch({ changes: formatEdits(from, to), userEvent: 'input.format', annotations: isolateHistory.of('full') });
}

// The last text written per buffer key: the shown file takes it as its disk text without reading it again.
export const savedFiles = createStore<{ key: string; text: string; mtime?: number } | null>(null);

// After a write: the buffer is dropped, or keeps text typed meanwhile with the new disk version.
export function afterWrite(key: string, text: string, mtime?: number) {
  savedFiles.set({ key, text, mtime });
  const now = getBuffer(key);
  setBuffer(key, !now || now.text === text ? null : { ...now, mtime });
}

export async function saveBuffer(key: string, steps = true) {
  const b = getBuffer(key);
  if (!b) return true;
  const path = key.slice(key.indexOf('\n') + 1);
  return savePipeline(b.text, steps ? settingsSteps({ path, chat: b.from }) : [], async (text) => {
    applyToView(key, b.text, text);
    const r = await fileRequest(path, { method: 'PUT', body: text }, b.from, { mtime: b.mtime }).catch(() => null);
    if (!r?.ok) return false;
    const mtime = ((await r.json().catch(() => null)) as { mtime?: number } | null)?.mtime;
    afterWrite(key, text, mtime);
    return true;
  });
}

// Save All (Alt+Cmd+S): writes every file with unsaved text through the save steps; Auto Save after delay skips them.
// Untitled files wait for Save As.
export async function saveAll(steps = true) {
  const keys = bufferKeys().filter((k) => !isUntitled(k.slice(k.indexOf('\n') + 1)));
  const saved = await Promise.all(keys.map((k) => saveBuffer(k, steps)));
  const failed = saved.filter((ok) => !ok).length;
  if (failed) toast(`Not saved: ${failed} of ${keys.length} files changed on disk or could not be written`);
  if (keys.length) window.dispatchEvent(new Event(FILES_CHANGED));
}

const AUTO_SAVE_DELAY = 1000;

// Auto Save: after a second without edits, or when an editor loses focus (window switches included).
export function startAutoSave() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  onBuffersChange(() => {
    clearTimeout(timer);
    if (autoSave.get() === 'afterDelay' && editorsDirty())
      timer = setTimeout(() => void saveAll(false), AUTO_SAVE_DELAY);
  });
  document.addEventListener('focusout', (e) => {
    if (autoSave.get() !== 'onFocusChange' || !editorsDirty()) return;
    const editor = (e.target as Element | null)?.closest?.('.cm-editor');
    if (editor && !editor.contains(e.relatedTarget as Node | null)) void saveAll();
  });
}

// Revert File, Compare with Saved and Save As act on the focused group's file (CodePane listens).
export type FileAction = 'revert' | 'compare' | 'saveAs';
const actionListeners = new Set<(a: FileAction) => void>();
export function onFileAction(l: (a: FileAction) => void) {
  actionListeners.add(l);
  return () => void actionListeners.delete(l);
}
export const fileAction = (a: FileAction) => () => {
  for (const l of actionListeners) l(a);
  return true;
};

addEditorCommands([
  { id: 'editor:file.revert', label: 'File: Revert File', key: '', run: fileAction('revert') },
  { id: 'editor:file.compareSaved', label: 'File: Compare with Saved', key: '', run: fileAction('compare') },
  { id: 'editor:file.saveAs', label: 'File: Save As...', key: 'Mod-Shift-s', run: fileAction('saveAs') },
]);
