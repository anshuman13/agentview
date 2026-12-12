import { indentRange } from '@codemirror/language';
import { Annotation, EditorState, Transaction, type TransactionSpec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { formatEdits, formatTarget, requestFormat } from './format';
import { formatOnPaste, formatOnType } from '../settings';

const MAX_PASTE_LINES = 2000;

// Marks the formatting of a paste; history joins it to the paste's undo step (`history({ joinToEvent })`).
const pasteFormat = Annotation.define<boolean>();
export const joinPasteFormat = (tr: Transaction, adjacent: boolean) => adjacent || tr.annotation(pasteFormat) === true;

// The lines (1-based, in the new document) a transaction inserted into, or null when it changed nothing.
export function pastedLines(tr: Transaction): [number, number] | null {
  let first = Infinity;
  let last = 0;
  tr.changes.iterChangedRanges((_fa, _ta, from, to) => {
    first = Math.min(first, tr.state.doc.lineAt(from).number);
    last = Math.max(last, tr.state.doc.lineAt(to).number);
  });
  return last ? [first, last] : null;
}

// Applies the formatter's text to the pasted lines only. The paste's time puts it in the paste's undo step.
export function pasteFormatSpec(state: EditorState, formatted: string, lines: [number, number], time: number) {
  const changes = formatEdits(state.doc.toString(), formatted, lines);
  if (!changes.length) return null;
  return { changes, annotations: [pasteFormat.of(true), Transaction.time.of(time)] } satisfies TransactionSpec;
}

// Format on Paste: the pasted lines go through the project's formatter. Skipped quietly without a formatter, on an
// error, for a paste over 2000 lines, or when the text changed before the reply.
const pasteFormatter = EditorView.updateListener.of((u) => {
  if (!formatOnPaste.get()) return;
  const tr = u.transactions.find((t) => t.isUserEvent('input.paste'));
  const target = u.state.facet(formatTarget);
  if (!tr || !target || u.state.readOnly) return;
  const lines = pastedLines(tr);
  if (!lines || lines[1] - lines[0] >= MAX_PASTE_LINES) return;
  const { view } = u;
  const text = u.state.doc.toString();
  const time = tr.annotation(Transaction.time) ?? Date.now();
  void requestFormat(target.path, text, target.chat).then((reply) => {
    if ('error' in reply || view.state.doc.toString() !== text) return;
    const spec = pasteFormatSpec(view.state, reply.text, lines, time);
    if (spec) view.dispatch(spec);
  });
});

// The line Format on Type re-indents: the line where `}` or `;` was typed, or the line Enter left.
export function typedLine(tr: Transaction): number | null {
  if (!tr.docChanged || !(tr.isUserEvent('input.type') || tr.annotation(Transaction.userEvent) === 'input'))
    return null;
  let line: number | null = null;
  let count = 0;
  tr.changes.iterChanges((fromA, _toA, fromB, _toB, inserted) => {
    count++;
    const text = inserted.toString();
    if (text === '}' || text === ';') line = tr.state.doc.lineAt(fromB).number;
    else if (text.startsWith('\n') && !text.trim()) line = tr.startState.doc.lineAt(fromA).number;
  });
  return count === 1 ? line : null;
}

// Format on Type: re-indents that line with the language's indent service, in the typing's own transaction.
const typeFormatter = EditorState.transactionFilter.of((tr) => {
  if (!formatOnType.get()) return tr;
  const n = typedLine(tr);
  if (n === null) return tr;
  const line = tr.state.doc.line(n);
  const changes = indentRange(tr.state, line.from, line.from);
  return changes.empty ? tr : [tr, { changes, sequential: true }];
});

export const formatOnInput = [pasteFormatter, typeFormatter];
