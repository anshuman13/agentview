import { autocompletion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { type EditorView, ViewPlugin } from '@codemirror/view';

const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
const WORD_BEFORE = /[\p{L}_$][\p{L}\p{N}_$]*$/u;
const MAX_WORDS = 5000;

// The words of each text in order, first occurrence only; skip is the range of the word being typed in the first text.
export function bufferWords(texts: string[], skip?: { from: number; to: number }): string[] {
  const words = new Set<string>();
  texts.forEach((text, i) => {
    for (const m of text.matchAll(WORD)) {
      if (words.size >= MAX_WORDS) return;
      if (i === 0 && skip && m.index === skip.from && m.index + m[0].length === skip.to) continue;
      if (m[0].length > 1) words.add(m[0]);
    }
  });
  return [...words];
}

const openViews = new Set<EditorView>();
const track = ViewPlugin.define((view) => {
  openViews.add(view);
  return { destroy: () => openViews.delete(view) };
});

// VS Code's wordBasedSuggestions: the words of this buffer, then of the other open editors.
export function wordSource(context: CompletionContext, others: () => string[] = otherTexts): CompletionResult | null {
  const typed = context.matchBefore(WORD_BEFORE);
  if (!context.explicit && (!typed || typed.text.length < 2)) return null;
  const from = typed?.from ?? context.pos;
  const line = context.state.doc.lineAt(context.pos);
  const rest = /^[\p{L}\p{N}_$]*/u.exec(line.text.slice(context.pos - line.from))?.[0] ?? '';
  const own = bufferWords([context.state.doc.toString()], { from, to: context.pos + rest.length });
  const mine = new Set(own);
  const theirs = bufferWords(others()).filter((w) => !mine.has(w));
  return {
    from,
    options: [
      ...own.map((label) => ({ label, type: 'text', boost: 1 })),
      ...theirs.map((label) => ({ label, type: 'text' })),
    ],
    validFor: /^[\p{L}\p{N}_$]*$/u,
  };
}

function otherTexts() {
  return [...openViews].map((v) => v.state.doc.toString());
}

// Added for files without a language server; the language's own completions (CSS properties) still show.
export const wordCompletions = [
  track,
  EditorState.languageData.of(() => [{ autocomplete: (c: CompletionContext) => wordSource(c) }]),
  autocompletion(),
];
