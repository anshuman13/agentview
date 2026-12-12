import { ChangeSet, EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { TsSpan } from '../../../../../shared/protocol';
import { formatTarget } from '../save/format';
import { updateImportsOnPaste } from '../settings';
import { isTsFile, requestTsText } from './tsApi';

const WAIT_MS = 3000;

// The last selection copied or cut from a TS/JS buffer, and whether tsserver can add imports when it is pasted.
let copied: { text: string; chat?: string; from: TsSpan; prepared: Promise<boolean> } | null = null;

function remember(view: EditorView) {
  const target = view.state.facet(formatTarget);
  const sel = view.state.selection;
  copied = null;
  if (!updateImportsOnPaste.get() || !target || !isTsFile(target.path) || sel.ranges.length > 1 || sel.main.empty)
    return;
  const { from, to } = sel.main;
  const doc = view.state.doc;
  const a = doc.lineAt(from);
  const b = doc.lineAt(to);
  const text = doc.toString();
  copied = {
    text: doc.sliceString(from, to),
    chat: target.chat,
    from: { path: target.path, line: a.number, col: from - a.from + 1, endLine: b.number, endCol: to - b.from + 1 },
    prepared: requestTsText(target, 'preparePasteEdits', text, { pos: from, end: to }).then(
      (r) => !!r && 'prepared' in r && r.prepared,
    ),
  };
}

const plainPaste = (view: EditorView, text: string) =>
  view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true });

async function pasteWithImports(view: EditorView, text: string) {
  const target = view.state.facet(formatTarget);
  const source = copied;
  const before = view.state.doc;
  const { from, to } = view.state.selection.main;
  if (!target || !source) return plainPaste(view, text);
  const ask = source.prepared.then((prepared) =>
    prepared
      ? requestTsText(target, 'pasteEdits', before.toString(), {
          pos: from,
          end: to,
          paste: { text, from: source.chat === target.chat ? source.from : undefined },
        })
      : null,
  );
  const r = await Promise.race([ask, new Promise<null>((done) => setTimeout(() => done(null), WAIT_MS))]);
  const edits = r && 'pasteEdits' in r ? r.pasteEdits : [];
  if (view.state.doc !== before || !edits.some((e) => e.insert.includes(text))) return plainPaste(view, text);
  const changes = ChangeSet.of(
    [...edits].sort((x, y) => x.from - y.from),
    before.length,
  );
  view.dispatch({
    changes,
    selection: EditorSelection.cursor(changes.mapPos(to, 1)),
    userEvent: 'input.paste',
    scrollIntoView: true,
  });
}

// VS Code's Update imports on paste for TS/JS buffers: text copied from a TS/JS buffer and pasted into one is pasted
// with the imports tsserver says its names need, in one undo step; anything else is a plain paste.
export const pasteImports = EditorView.domEventHandlers({
  copy: (_e, view) => {
    remember(view);
    return false;
  },
  cut: (_e, view) => {
    remember(view);
    return false;
  },
  paste: (e, view) => {
    const text = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n') ?? '';
    if (
      !updateImportsOnPaste.get() ||
      !copied ||
      text !== copied.text ||
      view.state.readOnly ||
      view.state.selection.ranges.length > 1
    )
      return false;
    e.preventDefault();
    void pasteWithImports(view, text);
    return true;
  },
});
