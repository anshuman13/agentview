import { isolateHistory } from '@codemirror/commands';
import { toast } from '../../../ui';
import { createStore } from '../../../ui/hooks/createStore';
import { FILES_CHANGED, fileRequest } from '../../fileApi';
import { bufferKeys, editorsDirty, getBuffer, onBuffersChange, setBuffer } from '../buffers';
import { addEditorCommands } from '../commands';
import { diskText, eolKnown, readEol } from './eol';
import { projectConfig } from '../config/projectConfig';
import { noteEncoding, writeEncoding } from './encoding';
import { formatEdits, requestFormat } from './format';
import {
  autoSave,
  fixAllOnSave,
  formatOnSave,
  addImportsOnSave,
  insertFinalNewline,
  organizeOnSave,
  trimFinalNewlines,
  trimTrailingWhitespace,
} from '../settings';
import { viewOf } from '../sharedDoc';
import { isUntitled } from '../tabs/tabs';
import {
  applyFileEdits,
  type FileTarget,
  hasLanguageServer,
  isPyFile,
  isTsFile,
  requestLintText,
  requestTsText,
} from '../ts/tsApi';

// One save participant: turns the text into the text to write, or throws to be skipped.
export type SaveStep = { label: string; run: (text: string) => Promise<string> };

const isMarkdown = (path: string) => /\.(md|mdx|markdown)$/i.test(path);

// Trailing spaces and tabs off every line except the given 1-based lines (the cursor lines on Auto Save).
export const trimWhitespace = (text: string, keep: ReadonlySet<number> = new Set()) =>
  text
    .split('\n')
    .map((line, i) => (keep.has(i + 1) ? line : line.replace(/[ \t]+(\r?)$/, '$1')))
    .join('\n');

export const trimNewlines = (text: string) => text.replace(/(\r?\n)(?:\r?\n)+$/, '$1');

export const finalNewline = (text: string) =>
  !text || text.endsWith('\n') ? text : `${text}${text.includes('\r\n') ? '\r\n' : '\n'}`;

export type FileSteps = { trimWhitespace?: boolean; trimNewlines?: boolean; finalNewline?: boolean };

// The file settings steps; Markdown keeps trailing whitespace, since two spaces there end a line.
export function fileSteps(path: string, on: FileSteps, keepLines?: ReadonlySet<number>) {
  const steps: SaveStep[] = [];
  if (on.trimWhitespace && !isMarkdown(path))
    steps.push({ label: 'Trim Trailing Whitespace', run: async (text) => trimWhitespace(text, keepLines) });
  if (on.trimNewlines) steps.push({ label: 'Trim Final Newlines', run: async (text) => trimNewlines(text) });
  if (on.finalNewline) steps.push({ label: 'Insert Final Newline', run: async (text) => finalNewline(text) });
  return steps;
}

async function organizeImports(target: FileTarget, text: string) {
  const r = await requestTsText(target, 'organizeImports', text);
  if (!r) throw new Error('the language server could not be reached');
  // A Python project without ruff has no import sorter; its save goes on quietly.
  if ('error' in r && isPyFile(target.path)) return text;
  if ('error' in r) throw new Error(r.error);
  const mine = 'edits' in r ? r.edits.find((f) => f.path === target.path) : undefined;
  return mine?.edits.length ? applyFileEdits(text, mine) : text;
}

async function addMissingImports(target: FileTarget, text: string) {
  const r = await requestTsText(target, 'fixAll', text, { name: 'fixMissingImport' });
  if (!r) throw new Error('the language server could not be reached');
  if ('error' in r) throw new Error(r.error);
  const mine = 'edits' in r ? r.edits.find((f) => f.path === target.path) : undefined;
  return mine?.edits.length ? applyFileEdits(text, mine) : text;
}

type SaveOn = { addImports?: boolean; organize: boolean; fixAll: boolean; format: boolean } & FileSteps;

// The steps a save runs, in VS Code's order: file settings, code actions on save, then Format on save.
export function saveSteps(target: FileTarget, on: SaveOn) {
  const steps = fileSteps(target.path, on);
  if (on.addImports && isTsFile(target.path))
    steps.push({ label: 'Add Missing Imports', run: (text) => addMissingImports(target, text) });
  if (on.organize && hasLanguageServer(target.path))
    steps.push({ label: 'Organize Imports', run: (text) => organizeImports(target, text) });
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

// The project's .editorconfig and .vscode/settings.json values over the browser's.
const fileSettings = (path: string): FileSteps => {
  const p = projectConfig(path);
  return {
    trimWhitespace: p.trimTrailingWhitespace ?? trimTrailingWhitespace.get(),
    trimNewlines: trimFinalNewlines.get(),
    finalNewline: p.insertFinalNewline ?? insertFinalNewline.get(),
  };
};

export const settingsSteps = (target: FileTarget) =>
  saveSteps(target, {
    addImports: addImportsOnSave.get(),
    organize: organizeOnSave.get(),
    fixAll: fixAllOnSave.get(),
    format: projectConfig(target.path).formatOnSave ?? formatOnSave.get(),
    ...fileSettings(target.path),
  });

// Auto Save after delay runs only the file settings, and keeps the whitespace on the lines being typed.
function autoSaveSteps(key: string, path: string, text: string) {
  const state = viewOf(key)?.state;
  const keep =
    state && state.doc.toString() === text
      ? new Set(state.selection.ranges.map((r) => state.doc.lineAt(r.head).number))
      : undefined;
  return fileSteps(path, fileSettings(path), keep);
}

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

export type SaveKind = 'save' | 'auto';

export async function saveBuffer(key: string, kind: SaveKind = 'save') {
  const b = getBuffer(key);
  if (!b) return true;
  const path = key.slice(key.indexOf('\n') + 1);
  // A buffer restored after a reload whose file was not read since: its line endings come from the disk.
  if (!eolKnown(path)) {
    const d = await fileRequest(path, undefined, b.from)
      .then((r) => r.json() as Promise<{ content?: string; encoding?: string }>)
      .catch(() => null);
    if (d?.content !== undefined) readEol(path, d.content);
    noteEncoding(path, d?.encoding, d?.content);
  }
  const steps = kind === 'auto' ? autoSaveSteps(key, path, b.text) : settingsSteps({ path, chat: b.from });
  return savePipeline(b.text, steps, async (text) => {
    applyToView(key, b.text, text);
    const body = diskText(path, text);
    const r = await fileRequest(path, { method: 'PUT', body }, b.from, {
      mtime: b.mtime,
      encoding: writeEncoding(path),
    }).catch(() => null);
    if (!r?.ok) return false;
    const mtime = ((await r.json().catch(() => null)) as { mtime?: number } | null)?.mtime;
    afterWrite(key, text, mtime);
    return true;
  });
}

// Save All (Alt+Cmd+S): writes every file with unsaved text through the save steps; Auto Save after delay runs
// only the file settings. Untitled files wait for Save As.
export async function saveAll(kind: SaveKind = 'save') {
  const keys = bufferKeys().filter((k) => !isUntitled(k.slice(k.indexOf('\n') + 1)));
  const saved = await Promise.all(keys.map((k) => saveBuffer(k, kind)));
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
      timer = setTimeout(() => void saveAll('auto'), AUTO_SAVE_DELAY);
  });
  document.addEventListener('focusout', (e) => {
    if (autoSave.get() !== 'onFocusChange' || !editorsDirty()) return;
    const editor = (e.target as Element | null)?.closest?.('.cm-editor');
    if (editor && !editor.contains(e.relatedTarget as Node | null)) void saveAll();
  });
}

// Revert File, Compare with Saved, Save As, Git: Open Changes and Revert Selected Ranges act on the focused group's
// file (CodePane listens); `run` is the change CodePane asks about first.
export type FileAction = 'revert' | 'compare' | 'saveAs' | 'openChanges' | 'revertRanges';
type FileActionListener = (a: FileAction, run?: () => void) => void;
const actionListeners = new Set<FileActionListener>();
export function onFileAction(l: FileActionListener) {
  actionListeners.add(l);
  return () => void actionListeners.delete(l);
}
export const fileAction = (a: FileAction, run?: () => void) => () => {
  for (const l of actionListeners) l(a, run);
  return true;
};

addEditorCommands([
  { id: 'editor:file.revert', label: 'File: Revert File', key: '', run: fileAction('revert') },
  { id: 'editor:file.compareSaved', label: 'File: Compare with Saved', key: '', run: fileAction('compare') },
  { id: 'editor:file.saveAs', label: 'File: Save As...', key: 'Mod-Shift-s', run: fileAction('saveAs') },
]);
