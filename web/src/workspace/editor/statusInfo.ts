import { Compartment, EditorState, type Extension, countColumn } from '@codemirror/state';
import { type EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { getIndentUnit, indentUnit, syntaxTree } from '@codemirror/language';
import { scopeChain } from './nav/scopes';
import { type Eol, type Indent, editorStatus } from './commands';

const FALLBACK: Indent = { spaces: true, size: 2 };

// How many lines start with a tab or with spaces, and how often each step (1 to 8) between neighbouring indents occurs.
function indentCounts(text: string) {
  let tabs = 0;
  let spaced = 0;
  let prev = 0;
  const steps = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    const rest = line.trimStart();
    // A block comment's ' * ' lines would read as one-space steps.
    if (!rest || rest.startsWith('*')) continue;
    if (line[0] === '\t') {
      tabs++;
      continue;
    }
    const width = line.length - rest.length;
    if (width > 0) spaced++;
    const step = Math.abs(width - prev);
    if (step >= 1 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    prev = width;
  }
  return { tabs, spaced, steps };
}

// VS Code's guess from the content: tabs when more lines start with a tab than with spaces, else the most common
// step between the indents of neighbouring lines; the fallback when no line is indented.
export function detectIndent(text: string, fallback: Indent = FALLBACK): Indent {
  const { tabs, spaced, steps } = indentCounts(text);
  if (tabs > spaced) return { spaces: false, size: fallback.size };
  if (!spaced) return fallback;
  let size = fallback.size;
  let best = 0;
  for (const [step, n] of steps) if (n > best || (n === best && step < size)) [size, best] = [step, n];
  return { spaces: true, size };
}

// CRLF when more lines end with \r\n than with a bare \n; an empty or one-line file is LF.
export function detectEol(text: string): Eol {
  const crlf = text.split('\r\n').length - 1;
  const lf = text.split('\n').length - 1 - crlf;
  return crlf > lf ? 'CRLF' : 'LF';
}

// The edits that rewrite each line's leading whitespace to `to` (tabs expanded at size).
export function convertIndent(state: EditorState, to: Indent) {
  const changes: { from: number; to: number; insert: string }[] = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    const lead = /^[ \t]*/.exec(line.text)?.[0] ?? '';
    if (!lead) continue;
    const width = countColumn(lead, to.size);
    const insert = to.spaces
      ? ' '.repeat(width)
      : '\t'.repeat(Math.floor(width / to.size)) + ' '.repeat(width % to.size);
    if (insert !== lead) changes.push({ from: line.from, to: line.from + lead.length, insert });
  }
  return changes;
}

// Ln and Col (tabs count as tab size columns), the characters selected over all ranges and the range count.
export function caretInfo(state: EditorState) {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  let selected = 0;
  for (const r of state.selection.ranges) selected += r.to - r.from;
  return {
    line: line.number,
    col: countColumn(line.text.slice(0, head - line.from), state.tabSize) + 1,
    selected,
    selections: state.selection.ranges.length,
  };
}

export const indentOf = (state: EditorState): Indent => {
  const unit = getIndentUnit(state);
  const tabs = state.facet(indentUnit).includes('\t');
  return { spaces: !tabs, size: tabs ? state.tabSize : unit };
};

const indentConf = new Compartment();
const indentExtension = (i: Indent) => [
  indentUnit.of(i.spaces ? ' '.repeat(i.size) : '\t'),
  EditorState.tabSize.of(i.size),
];
// An indent picked in the status bar, kept per file while the page lives.
const picked = new Map<string, Indent>();

export function setIndent(view: EditorView, path: string, indent: Indent, convert = false) {
  picked.set(path, indent);
  view.dispatch({
    effects: indentConf.reconfigure(indentExtension(indent)),
    changes: convert ? convertIndent(view.state, indent) : undefined,
  });
}

// The file's indent as tab size and indent unit, and a plugin that publishes the status on the next frame after a
// selection, doc or indent change.
export function statusInfo(path: string, text: string, language: string, fallback = FALLBACK): Extension {
  const eol = detectEol(text);
  const plugin = ViewPlugin.define((view) => {
    let frame = 0;
    const publish = () => {
      frame = 0;
      editorStatus.set({
        view,
        path,
        ...caretInfo(view.state),
        indent: indentOf(view.state),
        eol,
        language,
        scopes: scopeChain(view.state, view.state.selection.main.head),
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(publish);
    };
    schedule();
    return {
      update: (u: ViewUpdate) => {
        if (
          u.docChanged ||
          u.selectionSet ||
          syntaxTree(u.startState) !== syntaxTree(u.state) ||
          u.transactions.some((t) => t.reconfigured)
        )
          schedule();
      },
      destroy: () => {
        if (frame) cancelAnimationFrame(frame);
        if (editorStatus.get()?.view === view) editorStatus.set(null);
      },
    };
  });
  return [indentConf.of(indentExtension(picked.get(path) ?? detectIndent(text, fallback))), plugin];
}
