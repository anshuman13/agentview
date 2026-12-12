import type { EditorView } from '@codemirror/view';
import type { TsRefactor } from '../../../../../shared/protocol';
import { getState, setUi } from '../../../app/store';
import { toast } from '../../../ui';
import { postFs } from '../../fileApi';
import { bufferKey, setBuffer } from '../buffers';
import { formatTarget } from '../save/format';
import { applyFileEdits, offsetOf, requestTsText } from './tsApi';
import { tsRename, tsViews } from './tsClient';
import { applyTsEdits, pathOf, unopenedOf } from './tsEdits';

// Runs a tsserver refactor on the selection from-to: its edits go to open buffers and unopened files like Rename, each
// new file is created empty and opened with its text unsaved, and the rename input opens where tsserver asks.
export async function runRefactor(view: EditorView, pick: TsRefactor, from: number, to: number) {
  const target = view.state.facet(formatTarget);
  if (!target) return;
  const doc = view.state.doc;
  const refactor = { refactor: pick.refactor, action: pick.action };
  const r = await requestTsText(target, 'refactorEdits', doc.toString(), { pos: from, end: to, refactor });
  if (!r || !('refactorEdits' in r)) return toast(r && 'error' in r ? r.error : 'Refactor failed', { tone: 'err' });
  if (view.state.doc !== doc) return toast('The file changed while the refactor was asked', { tone: 'err' });
  const { files, created, renameAt } = r.refactorEdits;
  const fresh = new Set(created);
  const rest = files.filter((f) => !fresh.has(f.path));
  const failed = await applyTsEdits(rest, unopenedOf(rest), target.chat, 'input.refactor');
  for (const f of files.filter((f) => fresh.has(f.path))) {
    try {
      await postFs('/api/fs/create', { path: f.path, dir: false });
      setBuffer(bufferKey(getState().session.id, f.path), { text: applyFileEdits('', f), from: target.chat });
      setUi({ openFile: f.path, follow: false });
    } catch {
      failed.push(f.path);
    }
  }
  if (failed.length) toast(`${pick.description} failed in ${failed.join(', ')}`, { tone: 'err' });
  const at = renameAt && [...tsViews].find((v) => pathOf(v) === renameAt.path);
  if (!at || !renameAt) return;
  const w = at.state.wordAt(offsetOf(at.state.doc, renameAt.line, renameAt.col));
  if (w) tsRename.set({ view: at, from: w.from, name: at.state.sliceDoc(w.from, w.to) });
}
