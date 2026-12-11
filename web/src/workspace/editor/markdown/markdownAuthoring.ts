import {
  acceptCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  pickedCompletion,
  startCompletion,
} from '@codemirror/autocomplete';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { isDocPath, listFiles, readText } from '../../fileApi';
import { resolve } from '../../docs/markdownRender';
import { PATH_DRAG } from '../../files/useTreeDrag';
import { encodeLink, headingSlugs, linkProblems, localLinks, pathEntries, relativePath } from './mdLinks';

let files: Promise<string[]> | null = null;
let filesAt = 0;
const repoFiles = () => {
  if (!files || Date.now() - filesAt > 30_000) {
    filesAt = Date.now();
    files = listFiles().catch(() => []) as Promise<string[]>;
  }
  return files;
};

const textOf = (path: string) => readText(path).catch(() => undefined);

// Picking a folder opens the list of its entries. Moving the caret away and back makes WebKit type after the
// inserted folder (it otherwise types where `()` was empty).
const stepInto = EditorView.updateListener.of((u) => {
  if (u.transactions.some((t) => t.annotation(pickedCompletion)?.type === 'folder'))
    setTimeout(() => {
      const head = u.view.state.selection.main.head;
      u.view.dispatch({ selection: { anchor: head - 1 } });
      u.view.dispatch({ selection: { anchor: head } });
      startCompletion(u.view);
    });
});

async function linkSource(path: string, context: CompletionContext): Promise<CompletionResult | null> {
  const typed = context.matchBefore(/\]\([^)\s]*$/);
  if (!typed) return null;
  const href = typed.text.slice(2);
  const hash = href.indexOf('#');
  if (hash >= 0) {
    const file = href.slice(0, hash);
    const text = file ? await textOf(resolve(path, decodeURI(file))) : context.state.doc.toString();
    if (text === undefined) return null;
    return {
      from: typed.from + 2 + hash + 1,
      options: headingSlugs(text).map((label) => ({ label, type: 'constant' })),
      validFor: /^[^)\s#]*$/,
    };
  }
  const entries = pathEntries(path, href, await repoFiles());
  const name = href.slice(href.lastIndexOf('/') + 1);
  return {
    from: context.pos - name.length,
    options: entries.map(
      (e): Completion => ({ label: e, type: e.endsWith('/') ? 'folder' : 'file', apply: encodeLink(e) }),
    ),
    validFor: /^[^)\s/#]*$/,
  };
}

const URL_ONLY = /^https?:\/\/\S+$/;

const pasteAndDrop = (path: string) =>
  EditorView.domEventHandlers({
    paste: (e, view) => {
      const url = e.clipboardData?.getData('text/plain').trim() ?? '';
      const sel = view.state.selection.main;
      if (sel.empty || !URL_ONLY.test(url) || view.state.selection.ranges.length > 1) return false;
      const text = view.state.sliceDoc(sel.from, sel.to);
      if (URL_ONLY.test(text) || text.includes('\n')) return false;
      e.preventDefault();
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: `[${text}](${url})` },
        selection: { anchor: sel.from + text.length + url.length + 4 },
        userEvent: 'input.paste',
      });
      return true;
    },
    drop: (e, view) => {
      const target = e.dataTransfer?.getData(PATH_DRAG);
      if (!target) return false;
      e.preventDefault();
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
      const rel = encodeLink(relativePath(path, target));
      const name = target.split('/').pop() ?? target;
      const link = /\.(png|jpe?g|gif|svg|webp|avif)$/i.test(target) ? `![](${rel})` : `[${name}](${rel})`;
      view.dispatch({
        changes: { from: pos, insert: link },
        selection: { anchor: pos + link.length },
        userEvent: 'input.drop',
      });
      view.focus();
      return true;
    },
  });

// The link warnings of a Markdown buffer, with the texts of the Markdown files it links into.
export async function markdownProblems(path: string, text: string) {
  if (!isDocPath(path)) return [];
  const others = [
    ...new Set(localLinks(path, text).flatMap((l) => (l.fragment && l.file && isDocPath(l.file) ? [l.file] : []))),
  ];
  const texts = new Map<string, string>();
  await Promise.all(
    others.map(async (f) => {
      const t = await textOf(f);
      if (t !== undefined) texts.set(f, t);
    }),
  );
  return linkProblems(path, text, await repoFiles(), texts);
}

// Markdown buffers: link path and heading completions, URL paste over a selection, Explorer drops as links.
export function markdownAuthoring(path: string) {
  if (!isDocPath(path)) return [];
  const autocomplete = (c: CompletionContext) => linkSource(path, c);
  return [
    EditorState.languageData.of(() => [{ autocomplete }]),
    // lang-markdown's Enter continues lists at Prec.high; an open completion takes Enter first.
    Prec.highest(keymap.of([{ key: 'Enter', run: acceptCompletion }])),
    stepInto,
    pasteAndDrop(path),
  ];
}
